// SPDX-License-Identifier: AGPL-3.0-only
// Publishing, promotion and rollback against PostgreSQL, checked by an app
// through the update server with the server's own database role.

import { rmSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { buffer } from "node:stream/consumers";

import { createDatabase, type Database } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { AppUpdateStore, packUpdate, Signer, signRollback } from "@laganda/ops/app-updates";
import { createLogger } from "@laganda/server-kit";
import { ObjectStorage } from "@laganda/server-kit/object-storage";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";

import { releaseFinder } from "./releases.ts";
import { createUpdatesServer } from "./server.ts";
import { checkHeaders, fileHash, receive, type TestApp, testKey } from "./testing/client.ts";
import { testAppConfig, testExport } from "./testing/export.ts";

const key = testKey();
const signer = new Signer(key);
type Channel = "preview" | "production";
const RUNTIME = { preview: "p1", production: "p2" };

let test: TestDatabase;
let owner: Database;
let reader: Database;
let bucket: Server;
let storage: ObjectStorage;
let server: FastifyInstance;
const exports: string[] = [];
const objects = new Map<string, { data: Buffer; type: string }>();

beforeAll(async () => {
  test = await createTestDatabase();
  owner = createDatabase({ url: test.url("owner"), max: 1, applicationName: "laganda-test" });
  reader = createDatabase({
    url: test.url("updates"),
    max: 2,
    applicationName: "laganda-test",
    readOnly: true,
  });
  // A bucket in memory; CI's production stack uses the real one.
  bucket = createServer((request, response) => {
    void (async () => {
      const name = request.url!;
      if (request.method === "PUT") {
        const type = request.headers["content-type"] ?? "";
        objects.set(name, { data: await buffer(request), type });
        response.end();
        return;
      }
      const object = objects.get(name);
      if (!object) response.writeHead(404).end();
      else response.writeHead(200, { "content-type": object.type }).end(object.data);
    })();
  });
  await new Promise<void>((resolve) => bucket.listen(0, "127.0.0.1", resolve));
  const endpoint = `http://127.0.0.1:${(bucket.address() as AddressInfo).port}`;
  storage = new ObjectStorage({
    endpoint,
    publicEndpoint: endpoint,
    region: "test",
    bucket: "app-updates",
    accessKeyId: "GK1",
    secretAccessKey: "x",
  });
  server = createUpdatesServer({
    logger: createLogger({ service: "test", level: "silent" }),
    find: releaseFinder(reader),
    open: (name) => storage.openObject(name),
    ping: () => reader.ping(),
  });
});

afterAll(async () => {
  await server?.close();
  await reader?.close();
  await owner?.close();
  await test?.drop();
  bucket?.close();
  for (const dir of exports) rmSync(dir, { recursive: true });
});

beforeEach(async () => {
  await test.pgPool("owner").query("DELETE FROM updates.releases; DELETE FROM updates.builds");
});

const store = (serverVersion: string | null = "v1.2.0") =>
  new AppUpdateStore({ db: owner, storage, serverVersion });

let clock = Date.now() - 3_600_000;
const tick = () => new Date((clock += 60_000));

async function pack(
  text: string,
  options: { critical?: boolean; needsServer?: string; activate?: Channel } = {},
) {
  const exportDir = testExport(text);
  exports.push(exportDir);
  return packUpdate({
    exportDir,
    builds: (["preview", "production"] as const).map((channel) => ({
      channel,
      config: testAppConfig,
      runtimeVersions: { android: RUNTIME[channel], ios: RUNTIME[channel] },
      signer,
    })),
    state: await store().state(),
    activate: options.activate ?? "preview",
    commit: "b".repeat(40),
    message: text,
    needsServer: options.needsServer ?? null,
    critical: options.critical ?? false,
    now: tick(),
  });
}

async function publish(...args: Parameters<typeof pack>) {
  const { publication } = await pack(...args);
  await store().publish(publication);
  return publication;
}

async function rollback(
  channel: Channel,
  options: { embedded?: boolean; critical?: boolean } = {},
) {
  const signed = signRollback(await store().rollbackPlan(channel), {
    signer,
    embedded: options.embedded ?? false,
    critical: options.critical ?? false,
    now: tick(),
  });
  await store().rollback(signed);
  return signed;
}

/** An app that takes what it is given, as an installed one does. */
function phone(channel: Channel, platform: "android" | "ios" = "android") {
  const app: TestApp = {
    platform,
    channel,
    runtimeVersion: RUNTIME[channel],
    certificatePem: key.certificatePem,
    current: { id: "019b0000-0000-7000-8000-000000000000", createdAt: "2026-01-01T00:00:00.000Z" },
  };
  return {
    async update() {
      const response = await server.inject({ url: "/manifest", headers: checkHeaders(app) });
      const received = receive(app, {
        status: response.statusCode,
        headers: response.headers as Record<string, string | undefined>,
        body: response.body,
      });
      if (received.kind === "none") return "nothing";
      if (received.kind === "embedded") {
        app.current = { ...app.current!, createdAt: received.commitTime };
        return "own bundle";
      }
      const { manifest } = received;
      app.current = { id: manifest.id, createdAt: manifest.createdAt };
      const { launchAsset } = manifest;
      const file = await server.inject({ url: new URL(launchAsset.url).pathname });
      expect(fileHash(file.rawPayload)).toBe(launchAsset.hash);
      return file.body;
    },
  };
}

it("publishes to preview, promotes the same files to production", async () => {
  const preview = phone("preview");
  const production = phone("production");
  expect(await preview.update()).toBe("nothing");
  await publish("one");
  expect(await preview.update()).toBe("android one");
  expect(await preview.update()).toBe("nothing");
  expect(await phone("preview", "ios").update()).toBe("ios one");
  expect(await production.update()).toBe("nothing");

  const before = objects.size;
  await store().promote("production");
  expect(objects.size).toBe(before);
  expect(await production.update()).toBe("android one");
  await expect(store().promote("production")).rejects.toThrow("no update waits for production");
});

it("rolls back to the update before, then to the app's own bundle", async () => {
  const preview = phone("preview");
  await publish("one");
  await publish("two");
  expect(await preview.update()).toBe("android two");

  await rollback("preview");
  expect(await preview.update()).toBe("android one");
  // What was withdrawn is never promoted; the one before it still can be.
  await store().promote("production");
  expect(await phone("production").update()).toBe("android one");

  await rollback("preview");
  expect(await preview.update()).toBe("own bundle");
  expect(await preview.update()).toBe("nothing");
  await expect(rollback("preview")).rejects.toThrow("already back");

  await publish("three");
  expect(await preview.update()).toBe("android three");
});

it("goes straight to the app's own bundle when asked", async () => {
  await publish("one");
  await publish("two");
  await rollback("preview", { embedded: true });
  expect(await phone("preview").update()).toBe("own bundle");
});

it("refuses a rollback of what is no longer served, and an older update", async () => {
  await publish("one");
  const signed = signRollback(await store().rollbackPlan("preview"), {
    signer,
    embedded: true,
    critical: false,
    now: tick(),
  });
  const { publication: late } = await pack("late");
  await publish("two");
  await expect(store().rollback(signed)).rejects.toThrow("run the rollback again");
  await expect(store().publish(late)).rejects.toThrow("publish again");
});

it("refuses a damaged file", async () => {
  const { publication } = await pack("one");
  Object.values(publication.files)[0]!.data = Buffer.from("x").toString("base64");
  await expect(store().publish(publication)).rejects.toThrow("damaged");
});

it("keeps an update back until its server version runs", async () => {
  const { publication } = await pack("one", { needsServer: "v1.3.0" });
  expect(await store("v1.2.9").publish(publication)).toEqual({ served: false });
  expect(await phone("preview").update()).toBe("nothing");
  await expect(store("v1.2.9").promote("preview")).rejects.toThrow("needs v1.3.0");
  expect(await store("v1.2.9").waiting()).toEqual([]);
  expect((await store("v1.3.0").waiting()).map((r) => r.channel)).toContain("preview");
  await store("v1.3.0").promote("preview");
  expect(await phone("preview").update()).toBe("android one");
});

it("keeps a critical update critical for apps that skipped it", async () => {
  await publish("one");
  const critical = await publish("two", { critical: true });
  const next = await publish("three");
  const since = (body: string) =>
    (JSON.parse(body) as { extra: { update: { criticalSince: string | null } } }).extra.update
      .criticalSince;
  const android = next.releases.find((r) => r.channel === "preview" && r.platform === "android")!;
  expect(since(android.body)).toBe(critical.releases[0]!.publishedAt);
  const back = await rollback("preview", { critical: true });
  expect(since(back.rows[0]!.release.body)).toBe(back.rows[0]!.release.publishedAt);
});

it("warns about a runtime version no build has", async () => {
  expect((await pack("one")).warnings).toHaveLength(4);
  await store().released({
    channel: "preview",
    platform: "android",
    runtimeVersion: "p1",
    commit: "c".repeat(40),
  });
  expect((await pack("one")).warnings).toHaveLength(3);
});

it("gives the update server's role the served updates and nothing else", async () => {
  await publish("one");
  const pool = test.pgPool("updates");
  const { rows } = await pool.query<{ status: string }>("SELECT status FROM updates.releases");
  expect(rows.map((r) => r.status)).toEqual(["active", "active"]);
  for (const statement of [
    "UPDATE updates.releases SET critical = true",
    "DELETE FROM updates.releases",
    "SELECT 1 FROM updates.builds",
    "SELECT 1 FROM people",
    "SELECT 1 FROM clubs",
    "SELECT 1 FROM history.record_history",
  ]) {
    await expect(pool.query(statement), statement).rejects.toThrow(/permission denied/);
  }
  await expect(test.pgPool("app").query("SELECT 1 FROM updates.releases")).rejects.toThrow(
    /permission denied/,
  );
});

it("answers a check from one indexed row, however many updates there are", async () => {
  await publish("one");
  const admin = test.pgPool("owner");
  await admin.query(`
    INSERT INTO updates.releases (id, group_id, channel, platform, runtime_version, kind, status,
      published_at, body, signature, critical, git_commit)
    SELECT uuidv7(), group_id, channel, platform, 'old' || n % 50, kind, 'active',
      published_at - n * interval '1 minute', body, signature, false, git_commit
    FROM updates.releases, generate_series(1, 1000) n`);
  await admin.query("ANALYZE updates.releases");
  const { rows } = await test.pgPool("updates").query<{ "QUERY PLAN": [{ Plan: object }] }>(`
    EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
    SELECT id, kind, body, signature FROM updates.releases
    WHERE status = 'active' AND channel = 'preview' AND platform = 'android'
      AND runtime_version = 'p1' ORDER BY published_at DESC LIMIT 1`);
  const plan = JSON.stringify(rows[0]!["QUERY PLAN"][0].Plan);
  expect(plan).toContain("releases_served_idx");
  expect(plan).not.toContain("Seq Scan");
  const top = rows[0]!["QUERY PLAN"][0].Plan as Record<string, number>;
  expect(top["Shared Hit Blocks"]! + top["Shared Read Blocks"]!).toBeLessThanOrEqual(6);
});
