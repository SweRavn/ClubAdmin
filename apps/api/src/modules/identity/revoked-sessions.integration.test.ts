// SPDX-License-Identifier: AGPL-3.0-only
// The deny list of revoked app sessions: PostgreSQL is the truth, Valkey a
// copy that may be lost, reloaded or unreachable at any moment. Through the
// HTTP API: identity.integration.test.ts.

import { type Database, sql } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { personSessionsKey, uuidv7 } from "@laganda/shared";
import { Redis } from "ioredis";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { mobileSessionHandle } from "../../platform/http/session-handle.ts";
import { databaseName, RevokedSessions } from "./revoked-sessions.ts";
import { SessionsService } from "./sessions.service.ts";

let t: TestDatabase;
let valkey: Redis;
let namespace: string;
let key: string;
/** Transactions the lists under test have opened. */
let transactions = 0;
let counted: Database;

beforeAll(async () => {
  t = await createTestDatabase();
  valkey = new Redis(process.env.VALKEY_URL ?? "redis://127.0.0.1:6379", { lazyConnect: true });
  await valkey.connect();
  counted = {
    ...t.db,
    withSystem: (job, options, fn) => {
      transactions++;
      return t.db.withSystem(job, options, fn);
    },
  };
});
beforeEach(() => {
  namespace = `test-${uuidv7()}`;
  key = `api:revoked-sessions:${namespace}`;
  transactions = 0;
});
afterAll(async () => {
  valkey?.disconnect();
  await t?.drop();
});

const newHandle = () => mobileSessionHandle(uuidv7());
const list = (db: Database = counted) => new RevokedSessions(db, valkey, namespace);
async function revoke(revoked: RevokedSessions, handle: string) {
  await revoked.store([handle]);
  await revoked.add([handle]);
}

describe("the copy in Valkey", () => {
  it("answers without the database once loaded, and again after Valkey was emptied", async () => {
    const revoked = list();
    const [handle, other] = [newHandle(), newHandle()];
    await revoke(revoked, handle);
    await revoked.load();
    transactions = 0;
    expect(await revoked.has(handle)).toBe(true);
    expect(await revoked.has(other)).toBe(false);
    expect(transactions).toBe(0);

    await valkey.del(key);
    expect(await revoked.has(other)).toBe(false);
    expect(transactions).toBeGreaterThan(0);
    await revoked.load();
    transactions = 0;
    expect(await revoked.has(handle)).toBe(true);
    expect(await revoked.has(other)).toBe(false);
    expect(transactions).toBe(0);
    // It ends by itself, so that a revocation Valkey missed is loaded.
    expect(await valkey.ttl(key)).toBeGreaterThan(0);
    await valkey.del(key);
  });

  it("does not load expired rows", async () => {
    const handle = newHandle();
    await t.query(
      "admin",
      `INSERT INTO revoked_app_sessions (handle, created_at, expires_at)
       VALUES ($1, now() - interval '91 days', now() - interval '1 day')`,
      [handle],
    );
    const revoked = list();
    expect(await revoked.has(handle)).toBe(false);
    await revoked.load();
    expect(await valkey.hexists(key, handle)).toBe(0);
    await valkey.del(key);
  });
});

describe("a revocation while another instance loads the copy", () => {
  /** A list whose load has read the table and then waits for `then`. */
  const slow = (then: () => Promise<unknown>) =>
    list({
      ...t.db,
      withSystem: async (job, options, fn) => {
        const result = await t.db.withSystem(job, options, fn);
        await then();
        return result;
      },
    });

  it("is in the copy, although the load did not read it", async () => {
    const handle = newHandle();
    await slow(() => revoke(list(), handle)).load();
    expect(await valkey.hmget(key, "loaded", handle)).toEqual(["1", "1"]);
    await valkey.del(key);
  });

  it("is not forgotten when Valkey is emptied right after it", async () => {
    const handle = newHandle();
    await slow(async () => {
      await revoke(list(), handle);
      await valkey.del(key);
    }).load();
    // The load does not vouch for the copy it wrote.
    expect(await valkey.hget(key, "loaded")).toBeNull();
    const revoked = list();
    expect(await revoked.has(handle)).toBe(true);
    await revoked.load();
    expect(await valkey.hmget(key, "loaded", handle)).toEqual(["1", "1"]);
    await valkey.del(key);
  });
});

describe("revoking every session of a person", () => {
  it("covers listed app sessions and those only the identity provider knows", async () => {
    const [listed, unlisted] = [uuidv7(), uuidv7()];
    const personId = uuidv7();
    const ended: string[] = [];
    const sessions = new SessionsService(
      t.db,
      valkey,
      {
        end: (id) => {
          ended.push(id);
          return Promise.resolve();
        },
        endAllOf: async (_user, beforeEnding) => {
          await beforeEnding([unlisted]);
          return 1;
        },
      },
      undefined,
      namespace,
    );
    const at = new Date().toISOString();
    await valkey.hset(
      personSessionsKey(personId),
      mobileSessionHandle(listed),
      JSON.stringify({
        id: mobileSessionHandle(listed),
        storageId: null,
        createdAt: at,
        lastSeenAt: at,
        device: "Pixel 8",
        idpSessionId: listed,
        devAuth: false,
        client: "mobile",
      }),
    );
    await sessions.revokeEverywhere(personId, "idp-user");
    expect(ended).toEqual([listed]);
    await valkey.del(key);
    expect(await sessions.isRevoked(listed)).toBe(true);
    expect(await sessions.isRevoked(unlisted)).toBe(true);
    expect(await sessions.isRevoked(uuidv7())).toBe(false);
    await valkey.del(key);
  });
});

describe("the table", () => {
  it("gives a person's transaction neither its rows nor a way to take a revocation back", async () => {
    const handle = newHandle();
    await list().store([handle]);
    const person = { actorKind: "person", personId: uuidv7() } as const;
    const read = await t.db.withActor(person, (tx) =>
      tx.execute(sql`SELECT 1 FROM public.revoked_app_sessions`),
    );
    expect(read.rows).toEqual([]);
    const removed = await t.db.withSystem("test", {}, (tx) =>
      tx.execute(sql`DELETE FROM public.revoked_app_sessions WHERE handle = ${handle}`),
    );
    expect(removed.rowCount).toBe(0);
    await expect(
      t.db.withSystem("test", {}, (tx) =>
        tx.execute(sql`UPDATE public.revoked_app_sessions SET expires_at = now()`),
      ),
    ).rejects.toThrow(/permission denied/);
  });
});

it("names the copy after the database", () => {
  expect(databaseName("postgres://app:secret@db:5432/laganda?sslmode=require")).toBe("laganda");
  expect(databaseName(undefined)).toBe("default");
});
