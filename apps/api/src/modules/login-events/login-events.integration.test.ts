// SPDX-License-Identifier: AGPL-3.0-only
// Zitadel's login events are counted for the alerts (S.3), without names,
// addresses or anything else from the event.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { LOGIN_EVENTS_PATH } from "@laganda/shared";
import { metrics } from "@opentelemetry/api";
import {
  AggregationTemporality,
  InMemoryMetricExporter,
  MeterProvider,
  PeriodicExportingMetricReader,
} from "@opentelemetry/sdk-metrics";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildClub, buildPerson } from "../../testing/builders.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, type TestApp } from "../../testing/test-app.ts";
import { zitadelSignature } from "../../testing/zitadel.ts";

const KEY = "signing-key-of-the-events";
let t: TestDatabase;
let s: CoreServices;
let app: TestApp;
const exporter = new InMemoryMetricExporter(AggregationTemporality.CUMULATIVE);
const reader = new PeriodicExportingMetricReader({ exporter, exportIntervalMillis: 3_600_000 });

beforeAll(async () => {
  metrics.setGlobalMeterProvider(new MeterProvider({ readers: [reader] }));
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  app = await createTestApp({ DATABASE_URL: t.url("app"), ZITADEL_LOGIN_EVENTS_KEY: KEY });
});
afterAll(async () => {
  await app?.close();
  metrics.disable();
  await t?.drop();
});

const send = async (type: string, subject: string, key = KEY) => {
  const body = JSON.stringify({
    aggregateID: subject,
    aggregateType: "user",
    event_type: type,
    userID: "login-client",
    event_payload: { userAgent: { ip: "192.0.2.7" }, email: "someone@example.test" },
  });
  const response = await app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method: "POST",
      url: LOGIN_EVENTS_PATH,
      headers: {
        "content-type": "application/json",
        "zitadel-signature": zitadelSignature(body, key),
      },
      payload: body,
    });
  expect(response.statusCode).toBe(200);
  expect(response.json()).toEqual({});
};

/** The counters now: "kind" or "kind:elevated" → value. */
async function counted(): Promise<Record<string, number>> {
  await reader.forceFlush();
  const points = (exporter.getMetrics().at(-1)?.scopeMetrics ?? [])
    .flatMap((scope) => scope.metrics)
    .filter((m) => m.descriptor.name === "laganda.login.events")
    .flatMap((m) => m.dataPoints as { attributes: Record<string, string>; value: number }[]);
  return Object.fromEntries(
    points.map((p) => [Object.values(p.attributes).join(":"), p.value] as const),
  );
}

/** A person whose account is the Zitadel user `subject`. */
async function personWithSubject(subject: string) {
  const person = await buildPerson(s);
  await t.query("owner", "UPDATE public.accounts SET idp_subject = $1 WHERE person_id = $2", [
    subject,
    person.id,
  ]);
  return person;
}

describe("Zitadel's login events", () => {
  it("counts failures and lockouts; ignores other events and other signatures", async () => {
    await send("user.human.password.check.failed", "100");
    await send("user.human.password.check.failed", "101");
    await send("user.human.mfa.otp.check.failed", "100");
    await send("user.locked", "100");
    await send("user.human.password.check.succeeded", "100");
    await send("user.locked", "100", "another key");
    expect(await counted()).toEqual({ password_failed: 2, second_factor_failed: 1, locked: 1 });
  });

  it("tells whether a removed second factor was on an account with an elevated role", async () => {
    const club = await buildClub(s);
    const registrar = await personWithSubject("200");
    await s.memberships.addMember(club.ctx, registrar.id);
    await s.roles.assignRole(club.ctx, registrar.id, "registrar");
    const operator = await personWithSubject("201");
    await t.query(
      "owner",
      "INSERT INTO public.platform_operators (id, person_id) VALUES ($1, $1)",
      [operator.id],
    );
    const member = await personWithSubject("202");
    await s.memberships.addMember(club.ctx, member.id);

    await send("user.human.mfa.otp.removed", "200");
    await send("user.human.mfa.u2f.token.removed", "201");
    await send("user.human.passwordless.token.removed", "202");
    await send("user.human.mfa.otp.removed", "299");
    expect(await counted()).toMatchObject({
      "second_factor_removed:yes": 2,
      "second_factor_removed:no": 1,
      "second_factor_removed:unknown": 1,
    });
  });

  it("logs the Zitadel user's ID, never an address", () => {
    const logs = app.rawLogs();
    expect(logs).toContain("account locked after failed logins");
    expect(logs).toContain("second factor removed");
    expect(logs).not.toContain("192.0.2.7");
    expect(logs).not.toContain("someone@example.test");
  });
});
