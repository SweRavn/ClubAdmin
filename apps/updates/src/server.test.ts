// SPDX-License-Identifier: AGPL-3.0-only
// The protocol, end to end without services: an export is signed as the
// publishing script does it, served, and read as the app reads it.

import { rmSync } from "node:fs";

import { packUpdate, Signer, signRollback } from "@laganda/ops/app-updates";
import { createLogger } from "@laganda/server-kit";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import type { ServedRelease } from "./protocol.ts";
import { createUpdatesServer } from "./server.ts";
import { checkHeaders, fileHash, receive, type TestApp, testKey } from "./testing/client.ts";
import { testAppConfig, testExport } from "./testing/export.ts";

const key = testKey();
const signer = new Signer(key);
const exportDir = testExport("one");
const { publication } = packUpdate({
  exportDir,
  builds: [
    {
      channel: "preview",
      config: testAppConfig,
      runtimeVersions: { android: "abc", ios: "def" },
      signer,
    },
  ],
  state: { critical: [], builds: [] },
  activate: "preview",
  commit: "a".repeat(40),
  message: "åäö",
  needsServer: null,
  critical: false,
});
const release = publication.releases.find((r) => r.platform === "android")!;

const log: string[] = [];
let served: ServedRelease | null;
const server = createUpdatesServer({
  logger: createLogger({
    service: "test",
    level: "trace",
    destination: { write: (line: string) => void log.push(line) },
  }),
  find: (check) =>
    Promise.resolve(
      check["expo-runtime-version"] === "abc" && check["expo-channel-name"] === "preview"
        ? served
        : null,
    ),
  open: (path) => {
    const file = publication.files[path.replace("assets/", "")];
    if (!file) return Promise.resolve(null);
    const data = Buffer.from(file.data, "base64");
    return Promise.resolve({
      body: new Blob([data]).stream() as never,
      size: data.length,
      contentType: file.contentType,
    });
  },
  ping: () => Promise.resolve(),
});

const app: TestApp = {
  platform: "android",
  channel: "preview",
  runtimeVersion: "abc",
  current: { id: "019b0000-0000-7000-8000-000000000000", createdAt: "2026-01-01T00:00:00.000Z" },
  certificatePem: key.certificatePem,
};

async function check(headers = checkHeaders(app)) {
  const response = await server.inject({ url: "/manifest", headers });
  return {
    status: response.statusCode,
    headers: response.headers as Record<string, string | undefined>,
    body: response.body,
  };
}

beforeEach(() => {
  served = release;
});
afterAll(async () => {
  await server.close();
  rmSync(exportDir, { recursive: true });
});

describe("the update server", () => {
  it("serves a signed manifest whose files the app can verify", async () => {
    const received = receive(app, await check());
    if (received.kind !== "update") throw new Error(received.kind);
    const { manifest } = received;
    expect(manifest).toMatchObject({
      id: release.id,
      extra: { expoClient: { name: "Test" }, update: { commit: "a".repeat(40) } },
    });
    expect(manifest.assets).toHaveLength(1);
    for (const file of [manifest.launchAsset, ...manifest.assets]) {
      const url = new URL(file.url);
      expect(url.origin).toBe("https://updates.example.org");
      const response = await server.inject({ url: url.pathname });
      expect(response.statusCode).toBe(200);
      expect(fileHash(response.rawPayload)).toBe(file.hash);
      expect(response.headers["cache-control"]).toContain("immutable");
    }
  });

  it("has nothing for an app that runs the newest, or that no update fits", async () => {
    const current = { ...app, current: { id: release.id, createdAt: release.publishedAt } };
    expect(await check(checkHeaders(current))).toMatchObject({ status: 204, body: "" });
    expect(receive(app, await check(checkHeaders(current)))).toEqual({ kind: "none" });
    for (const other of [{ runtimeVersion: "xyz" }, { channel: "production" }]) {
      expect(receive(app, await check(checkHeaders({ ...app, ...other })))).toEqual({
        kind: "none",
      });
    }
  });

  it("sends apps back to their own bundle", async () => {
    const { rows } = signRollback(
      {
        channel: "preview",
        groupId: publication.groupId,
        rows: [{ ...release, previous: null }],
      },
      {
        signer,
        embedded: false,
        critical: false,
        now: new Date(new Date(release.publishedAt).getTime() + 1000),
      },
    );
    served = rows[0]!.release;
    const running = { ...app, current: { id: release.id, createdAt: release.publishedAt } };
    expect(receive(running, await check(checkHeaders(running)))).toEqual({
      kind: "embedded",
      commitTime: rows[0]!.release.publishedAt,
    });
  });

  it.each([
    ["a changed manifest", { body: release.body.replace("api.example.org", "api.attacker.org") }],
    ["another update's signature", { signature: publication.releases[1]!.signature }],
    ["an unknown key", { signature: release.signature.replace('"main"', '"other"') }],
    ["another key's signature", { signature: new Signer(testKey()).sign(release.body) }],
    [
      "a directive nobody signed",
      { kind: "embedded" as const, body: '{"type":"rollBackToEmbedded"}' },
    ],
  ])("cannot make the app accept %s", async (_name, change) => {
    served = { ...release, ...change };
    expect(served).not.toEqual(release);
    const answer = await check();
    expect(answer.status).toBe(200);
    expect(() => receive(app, answer)).toThrow(/signature/);
  });

  it("cannot make the app accept a manifest without a signature", async () => {
    const answer = await check();
    const unsigned = { ...answer, body: answer.body.replace(/expo-signature: .*\r\n/, "") };
    expect(unsigned.body).not.toBe(answer.body);
    expect(() => receive(app, unsigned)).toThrow("No expo-signature header specified");
  });

  it("answers nothing else", async () => {
    expect((await check({})).status).toBe(400);
    expect((await check({ ...checkHeaders(app), "expo-protocol-version": "0" })).status).toBe(400);
    for (const url of ["/", "/assets/..%2Fsecret", `/assets/${"0".repeat(64)}`, "/assets/"]) {
      expect((await server.inject({ url })).statusCode).toBe(404);
    }
    expect((await server.inject({ method: "POST", url: "/manifest" })).statusCode).toBe(404);
    expect((await server.inject({ url: "/health/ready" })).statusCode).toBe(200);
  });

  it("logs counts, never an address", async () => {
    await check();
    await server.close();
    const lines = log.join("");
    expect(lines).toContain(release.id);
    expect(lines).not.toMatch(/127\.0\.0\.1|remoteAddress|x-forwarded-for/);
  });
});
