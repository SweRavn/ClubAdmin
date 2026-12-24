// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes } from "node:crypto";

import { PASSWORD_BREACHED, PASSWORD_CHECK_PATH } from "@laganda/shared";
import { metrics } from "@opentelemetry/api";
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from "@opentelemetry/sdk-metrics";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { verifyZitadelSignature } from "../../platform/zitadel/signature.ts";
import { createTestApp, type TestApp } from "../../testing/test-app.ts";
import { zitadelSignature } from "../../testing/zitadel.ts";
import { breachedSuffixes } from "./password-check.service.ts";
import { type RangeStub, sha1, startRangeStub } from "./testing.ts";
import { newPasswords } from "./zitadel-target.ts";

const KEY = "signing-key-of-the-target";
const secret = (label: string) => `${label}-${randomBytes(8).toString("hex")}`;
const BREACHED = secret("Breached1");
const PADDED = secret("Padded1");
const STRONG = secret("Strong1");

const setPassword = (password: string) =>
  JSON.stringify({
    fullMethod: "/zitadel.user.v2.UserService/SetPassword",
    userID: "login-client",
    request: { userId: "298765432109876543", newPassword: { password }, currentPassword: BREACHED },
  });

let stub: RangeStub;
let t: TestApp;
const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
const reader = new PeriodicExportingMetricReader({ exporter, exportIntervalMillis: 3_600_000 });

const send = (app: TestApp, body: string, signature = zitadelSignature(body, KEY)) =>
  app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method: "POST",
      url: PASSWORD_CHECK_PATH,
      headers: { "content-type": "application/json", "zitadel-signature": signature },
      payload: body,
    });

/** The counter's value for an outcome (and reason). */
async function counted(outcome: string, reason?: string): Promise<number> {
  await reader.forceFlush();
  const latest = exporter.getMetrics().at(-1);
  return (latest?.scopeMetrics ?? [])
    .flatMap((scope) => scope.metrics)
    .filter((m) => m.descriptor.name === "laganda.password_breach.checks")
    .flatMap((m) => m.dataPoints as { attributes: Record<string, unknown>; value: number }[])
    .filter((p) => p.attributes.outcome === outcome && p.attributes.reason === reason)
    .reduce((sum, p) => sum + p.value, 0);
}

const expectNoSecretsInLogs = (app: TestApp) => {
  const logs = app.rawLogs().toUpperCase();
  for (const password of [BREACHED, PADDED, STRONG]) {
    const hash = sha1(password);
    expect(logs).not.toContain(password.toUpperCase());
    expect(logs).not.toContain(hash);
    expect(logs).not.toContain(hash.slice(5));
    expect(logs).not.toMatch(new RegExp(`(RANGE/|\\b)${hash.slice(0, 5)}\\b`));
  }
};

beforeAll(async () => {
  metrics.setGlobalMeterProvider(new MeterProvider({ readers: [reader] }));
  stub = await startRangeStub([BREACHED], [PADDED]);
  t = await createTestApp({
    PASSWORD_BREACH_RANGE_URL: stub.url,
    ZITADEL_PASSWORD_CHECK_KEY: KEY,
  });
});
beforeEach(() => {
  stub.mode = "answer";
  stub.requests.length = 0;
});
afterAll(async () => {
  await t.close();
  await stub.close();
  metrics.disable();
});

describe("the breached-password check", () => {
  it("refuses a breached password with a message Zitadel forwards", async () => {
    const res = await send(t, setPassword(BREACHED));
    expect(res.statusCode).toBe(200);
    const answer = res.json<{ forwardedStatusCode: number; forwardedErrorMessage: string }>();
    expect(answer.forwardedStatusCode).toBe(400);
    expect(answer.forwardedErrorMessage).toMatch(new RegExp(`^${PASSWORD_BREACHED}: `));
    expect(await counted("breached")).toBe(1);
    // Five characters of the hash leave the API, with padding asked for.
    expect(stub.requests).toEqual([
      { path: `/range/${sha1(BREACHED).slice(0, 5)}`, padding: "true" },
    ]);
  });

  it("accepts a password that is not breached; padding is not a match", async () => {
    for (const password of [STRONG, PADDED]) {
      const res = await send(t, setPassword(password));
      expect(res.json()).toEqual({});
    }
    expect(await counted("accepted")).toBe(2);
  });

  it("accepts within the timeout when the range API does not answer, logs and counts it", async () => {
    stub.mode = "hang";
    const started = performance.now();
    const res = await send(t, setPassword(BREACHED));
    expect(performance.now() - started).toBeLessThan(4_000);
    expect(res.json()).toEqual({});
    expect(t.logs).toContainEqual(
      expect.objectContaining({
        msg: "password breach check unavailable",
        reason: "timeout",
        subject: "298765432109876543",
      }),
    );
    expect(await counted("unavailable", "timeout")).toBe(1);
  });

  it("accepts and counts an error from the range API", async () => {
    stub.mode = "error";
    expect((await send(t, setPassword(BREACHED))).json()).toEqual({});
    expect(await counted("unavailable", "status")).toBe(1);
  });

  it("asks nothing for a request without a valid signature", async () => {
    const body = setPassword(BREACHED);
    for (const signature of [
      "",
      zitadelSignature(body, "another key"),
      zitadelSignature(`${body} `, KEY),
      zitadelSignature(body, KEY, Math.floor(Date.now() / 1000) - 301),
    ]) {
      expect((await send(t, body, signature)).json()).toEqual({});
    }
    expect(stub.requests).toEqual([]);
    expect(await counted("unavailable", "signature")).toBe(4);
  });

  it("asks nothing when a request sets no password", async () => {
    const body = JSON.stringify({
      request: { userId: "1", password: { hashedPassword: { hash: "$2a$…" } } },
    });
    expect((await send(t, body)).json()).toEqual({});
    expect(stub.requests).toEqual([]);
  });

  it("never logs a password, its hash or its prefix", async () => {
    const invalid = `{"request": {"password": "${BREACHED}"`;
    await send(t, invalid);
    expect(t.logs.length).toBeGreaterThan(5);
    expectNoSecretsInLogs(t);
  });

  it("does nothing when it is off", async () => {
    const off = await createTestApp({
      PASSWORD_BREACH_CHECK: "off",
      PASSWORD_BREACH_RANGE_URL: stub.url,
      ZITADEL_PASSWORD_CHECK_KEY: KEY,
    });
    try {
      expect((await send(off, setPassword(BREACHED))).json()).toEqual({});
      expect(stub.requests).toEqual([]);
    } finally {
      await off.close();
    }
  });
});

describe("newPasswords", () => {
  it.each([
    ["v2 AddHumanUser", { password: { password: "a" } }],
    ["v2 CreateUser", { human: { password: { password: "a" } } }],
    ["v2 SetPassword", { newPassword: { password: "a" }, currentPassword: "old" }],
    ["v2 UpdateHumanUser", { password: { password: { password: "a" }, currentPassword: "old" } }],
    ["v2 UpdateUser", { human: { password: { password: { password: "a" } } } }],
    ["v2 AddOrganization", { admins: [{ human: { password: { password: "a" } } }] }],
    ["auth UpdateMyPassword", { oldPassword: "old", newPassword: "a" }],
    ["management AddHumanUser", { initialPassword: "a" }],
    ["management SetHumanPassword", { userId: "1", password: "a" }],
  ])("%s", (_name, request) => {
    expect(newPasswords(request)).toEqual(["a"]);
  });
});

describe("verifyZitadelSignature", () => {
  const body = Buffer.from("{}");
  it("takes any of several signatures (a key being rotated)", () => {
    const [time, ours] = zitadelSignature("{}", KEY).split(",");
    const [, other] = zitadelSignature("{}", "old").split(",");
    expect(verifyZitadelSignature(`${time},${other},${ours}`, body, KEY)).toBe(true);
    expect(verifyZitadelSignature(`${time},${other}`, body, KEY)).toBe(false);
    expect(verifyZitadelSignature(undefined, body, KEY)).toBe(false);
  });
});

it("breachedSuffixes reads CRLF lines and leaves out padding and anything else", () => {
  const a = "A".repeat(35);
  const b = "B".repeat(35);
  expect(breachedSuffixes(`${a}:12\r\n${b}:0\r\n<html>\r\n`)).toEqual(new Set([a]));
});
