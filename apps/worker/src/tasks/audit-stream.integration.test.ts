// SPDX-License-Identifier: AGPL-3.0-only
// `audit:stream` (S.1 part C) against PostgreSQL: every audit event reaches
// the stream once its transaction is over, in order and with IDs only; a
// failed upload is repeated; the comparison with a database finds deleted
// and changed events and explains those lost in a recorded restore.

import { auditStream } from "@clubadmin/db";
import {
  auditStreamDatabase,
  type AuditStreamEvent,
  compareAuditStream,
  recordRestore,
} from "@clubadmin/db/admin";
import { createTestDatabase, type TestDatabase } from "@clubadmin/db/testing";
import { AUDIT_STREAM_PREFIX, unpackAuditStream } from "@clubadmin/server-kit/audit-stream";
import { uuidv7 } from "@clubadmin/shared";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { streamAuditEvents } from "./audit-stream.ts";

let t: TestDatabase;
let objects: Map<string, Buffer>;
const storage = {
  putObject: (key: string, body: Buffer) => {
    objects.set(key, body);
    return Promise.resolve();
  },
};
const databases: TestDatabase[] = [];

beforeEach(async () => {
  t = await createTestDatabase();
  databases.push(t);
  objects = new Map();
});
afterAll(async () => {
  for (const database of databases) await database.drop();
});

const INSERT = `INSERT INTO audit.events (id, club_id, actor_person_id, actor_kind, action, resource_type,
    resource_id, changed_fields, ip_hash, request_id)
  VALUES ($1, $2, $3, 'person', 'person.updated', 'person', $3, '{given_name}', 'hash-of-ip', 'req-1')`;

async function write(n = 1): Promise<string[]> {
  const ids = Array.from({ length: n }, () => uuidv7());
  for (const id of ids) await t.query("admin", INSERT, [id, uuidv7(), uuidv7()]);
  return ids;
}
const streamed = async (): Promise<AuditStreamEvent[]> =>
  (
    await Promise.all([...objects.values()].map((o) => unpackAuditStream<AuditStreamEvent>(o)))
  ).flat();
/**
 * Waits until every transaction older than the written events has ended. The
 * snapshot covers the whole cluster: Zitadel's writes hold the stream back for
 * a moment. Other tests would for minutes, so this file runs after them
 * (vitest.integration.config.ts).
 */
const settled = () =>
  vi.waitFor(
    async () => {
      const { rows } = await t.query<{ done: boolean }>(
        "admin",
        "SELECT coalesce(max(tx), '0') < pg_snapshot_xmin(pg_current_snapshot()) AS done FROM audit.events",
      );
      expect(rows[0]!.done).toBe(true);
    },
    { timeout: 20_000, interval: 50 },
  );
const lag = () => t.db.withSystem("test", {}, (tx) => auditStream.lag(tx));

const compare = async () => {
  const now = new Date();
  const period = { from: new Date(now.getTime() - 86_400_000), to: now };
  const database = await auditStreamDatabase(t.url("owner"), period);
  return compareAuditStream(await streamed(), database!, { ...period, now, maxLagMs: 60_000 });
};

describe("audit:stream", () => {
  it("writes every event once, in batches, IDs only", async () => {
    const ids = await write(5);
    await settled();
    expect(await streamAuditEvents(t.db, storage, { batchSize: 2 })).toBeGreaterThanOrEqual(5);
    const events = await streamed();
    expect(events.map((e) => e.id).filter((id) => ids.includes(id))).toEqual(ids);
    expect(Object.keys(events.find((e) => e.id === ids[0])!).sort()).toEqual([
      "action",
      "actorKind",
      "actorPersonId",
      "at",
      "clubId",
      "id",
      "onBehalfOfPersonId",
      "resourceId",
      "resourceType",
      "tx",
    ]);
    expect(JSON.stringify(events)).not.toMatch(/hash-of-ip|given_name|req-1/);
    expect([...objects.keys()].every((k) => k.startsWith(AUDIT_STREAM_PREFIX))).toBe(true);
    expect(await lag()).toBe(0);
    await settled();
    expect(await streamAuditEvents(t.db, storage)).toBe(0);
  });

  it("does not pass over a transaction that commits late", async () => {
    const late = uuidv7();
    const open = await t.connect("admin");
    try {
      await open.query("BEGIN");
      await open.query(INSERT, [late, uuidv7(), uuidv7()]);
      const [after] = await write();
      await streamAuditEvents(t.db, storage);
      // The later one waits for the open transaction: order is kept.
      expect((await streamed()).map((e) => e.id)).not.toContain(after);
      expect(await lag()).toBeGreaterThan(0);
      await open.query("COMMIT");
      await settled();
      await streamAuditEvents(t.db, storage);
      const ids = (await streamed()).map((e) => e.id);
      expect(ids.indexOf(late)).toBeGreaterThanOrEqual(0);
      expect(ids.indexOf(after!)).toBeGreaterThan(ids.indexOf(late));
    } finally {
      await open.end();
    }
  });

  it("writes the same events again after a failed upload", async () => {
    const [id] = await write();
    const failing = { putObject: () => Promise.reject(new Error("no answer")) };
    await settled();
    await expect(streamAuditEvents(t.db, failing)).rejects.toThrow("no answer");
    expect(await lag()).toBeGreaterThan(0);
    await settled();
    await streamAuditEvents(t.db, storage);
    expect((await streamed()).map((e) => e.id)).toContain(id);
  });

  it("starts over when the database numbers its transactions from the start again", async () => {
    await t.query("admin", "UPDATE ops.audit_stream SET tx = '9000000000000'");
    const [id] = await write();
    await settled();
    await streamAuditEvents(t.db, storage);
    expect((await streamed()).map((e) => e.id)).toContain(id);
  });

  it("is reached by system jobs only", async () => {
    await expect(t.query("app", "SELECT * FROM ops.audit_stream_cursor()")).rejects.toThrow(
      "system jobs only",
    );
    await expect(
      t.query("app", "SELECT * FROM ops.audit_stream_batch('0', $1, 10)", [uuidv7()]),
    ).rejects.toThrow("system jobs only");
    await expect(t.query("app", "SELECT ops.audit_stream_lag()")).rejects.toThrow(
      "system jobs only",
    );
    await expect(t.query("app", "SELECT * FROM ops.audit_stream")).rejects.toThrow(
      "permission denied",
    );
  });
});

describe("comparison with the database", () => {
  it("finds events deleted, changed and never streamed", async () => {
    const [kept, deleted, changed] = await write(3);
    await settled();
    await streamAuditEvents(t.db, storage);
    expect(await compare()).toMatchObject({
      missingFromDatabase: [],
      missingFromStream: [],
      changed: [],
    });
    await t.query("admin", "DELETE FROM audit.events WHERE id = $1", [deleted]);
    await t.query("admin", "UPDATE audit.events SET actor_person_id = NULL WHERE id = $1", [
      changed,
    ]);
    const [pending] = await write();
    expect(await compare()).toMatchObject({
      missingFromDatabase: [deleted],
      missingFromStream: [],
      changed: [changed],
      pending: 1,
    });
    // Past the position (or too old) and not in the stream: a gap.
    objects.clear();
    expect((await compare()).missingFromStream).toContain(kept);
    expect((await compare()).missingFromStream).not.toContain(pending);
  });

  it("explains events lost in a recorded restore, and only those", async () => {
    const [before] = await write();
    await settled();
    await streamAuditEvents(t.db, storage);
    const { rows } = await t.query<{ tx: string; event_id: string }>(
      "admin",
      "SELECT tx::text AS tx, event_id FROM ops.audit_stream",
    );
    const [lost] = await write();
    await settled();
    await streamAuditEvents(t.db, storage);
    // The restore: the database is back where the first event was the last.
    await t.query("admin", "DELETE FROM audit.events WHERE id = $1", [lost]);
    await t.query("admin", "UPDATE ops.audit_stream SET tx = $1::xid8, event_id = $2", [
      rows[0]!.tx,
      rows[0]!.event_id,
    ]);
    await recordRestore(t.url("owner"), null);
    await write();
    await settled();
    await streamAuditEvents(t.db, storage);
    expect(await compare()).toMatchObject({ missingFromDatabase: [], lostInRestores: 1 });
    await t.query("admin", "DELETE FROM audit.events WHERE id = $1", [before]);
    expect(await compare()).toMatchObject({ missingFromDatabase: [before], lostInRestores: 1 });
  });
});
