// SPDX-License-Identifier: AGPL-3.0-only
// The deny list of revoked mobile app sessions (ADR 0028). The table
// revoked_app_sessions is the truth; Valkey, which keeps nothing over a
// restart, holds a copy so that the check on each request is one round trip.
//
// The copy is one hash: a field per handle, and LOADED, which says that the
// hash holds every unexpired row. Being one key, it is lost as a whole
// (restart, eviction, expiry), never a handle without LOADED. Without LOADED,
// or without Valkey, the database answers; the first such check also starts
// loading the copy.
//
// Nothing revoked goes missing from a hash marked LOADED:
// - A revocation commits its row, then adds its handle to the hash. If it
//   commits before the load reads the table, the load has it; if after, it
//   adds the handle itself. Loading only adds, so either order works, also
//   with several instances loading at once.
// - Valkey may be emptied during a load and take such a handle with it. The
//   load therefore puts its own field in the hash before it reads the table,
//   and sets LOADED only if that field is still there.
// - A revocation may commit and then fail to reach Valkey (its caller gets
//   the error). The hash expires after RELOAD_SECONDS, which bounds this.

import { randomUUID } from "node:crypto";

import { type Database, sql, type Tx } from "@laganda/db";
import type { ChainableCommander } from "ioredis";

import type { ValkeyClient } from "../../platform/infra/valkey.ts";

const JOB = "sessions:revoked";
/** As long as the session's refresh tokens can live (Zitadel: 90 days at most). */
const REVOKED_DAYS = 90;
/** How long the copy in Valkey is used before it is loaded again. */
const RELOAD_SECONDS = 600;
const LOADED = "loaded";
const BATCH = 1000;

/** KEYS[1] the hash; ARGV: the load's own field, LOADED, seconds to live. */
const FINISH_LOAD = `
if redis.call('hdel', KEYS[1], ARGV[1]) == 0 then return 0 end
redis.call('hset', KEYS[1], ARGV[2], '1')
redis.call('expire', KEYS[1], ARGV[3])
return 1`;

/** The database's name: the copy belongs to one database, also where several share a Valkey (tests). */
export function databaseName(url: string | undefined): string {
  return (url && URL.canParse(url) && new URL(url).pathname.slice(1)) || "default";
}

/** Writes the revocation, in the transaction of its audit event where there is one. */
export async function insertRevokedSessions(tx: Tx, handles: readonly string[]): Promise<void> {
  if (handles.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.revoked_app_sessions (handle, expires_at)
    SELECT handle, now() + make_interval(days => ${REVOKED_DAYS})
    FROM unnest(${`{${handles.join(",")}}`}::text[]) AS handle
    ON CONFLICT DO NOTHING`);
}

export class RevokedSessions {
  private readonly db: Database;
  private readonly valkey: ValkeyClient;
  private readonly key: string;
  private loading: Promise<void> | undefined;

  constructor(db: Database, valkey: ValkeyClient, namespace: string) {
    this.db = db;
    this.valkey = valkey;
    this.key = `api:revoked-sessions:${namespace}`;
  }

  /** Writes revocations made by the system to the database. */
  async store(handles: readonly string[]): Promise<void> {
    if (handles.length === 0) return;
    await this.db.withSystem(JOB, {}, (tx) => insertRevokedSessions(tx, handles));
  }

  /** Adds handles to the copy in Valkey; only after their rows are committed. */
  addTo(multi: ChainableCommander, handles: readonly string[]): void {
    if (handles.length > 0) multi.hset(this.key, ...handles.flatMap((h) => [h, "1"]));
  }

  async add(handles: readonly string[]): Promise<void> {
    if (!this.valkey || handles.length === 0) return;
    const multi = this.valkey.multi();
    this.addTo(multi, handles);
    await multi.exec();
  }

  /** Only what Valkey says (the sessions list, which is informational). */
  async inValkey(valkey: NonNullable<ValkeyClient>, handle: string): Promise<boolean> {
    return (await valkey.hexists(this.key, handle)) === 1;
  }

  async has(handle: string): Promise<boolean> {
    if (this.valkey) {
      try {
        const [loaded, revoked] = await this.valkey.hmget(this.key, LOADED, handle);
        if (revoked) return true;
        if (loaded) return false;
        // Not awaited: the database answers this request.
        void this.load().catch(() => undefined);
      } catch {
        // Unreachable: the database answers.
      }
    }
    const { rows } = await this.db.withSystem(JOB, {}, (tx) =>
      tx.execute(sql`
        SELECT 1 FROM public.revoked_app_sessions
        WHERE handle = ${handle} AND expires_at > now()`),
    );
    return rows.length > 0;
  }

  /** Copies the unexpired rows to Valkey; one load at a time per instance. */
  load(): Promise<void> {
    this.loading ??= this.copy().finally(() => {
      this.loading = undefined;
    });
    return this.loading;
  }

  private async copy(): Promise<void> {
    const valkey = this.valkey;
    if (!valkey) return;
    const own = `loading:${randomUUID()}`;
    await valkey.multi().hset(this.key, own, "1").expire(this.key, RELOAD_SECONDS).exec();
    const { rows } = await this.db.withSystem(JOB, {}, (tx) =>
      tx.execute<{ handle: string }>(sql`
        SELECT handle FROM public.revoked_app_sessions WHERE expires_at > now()`),
    );
    for (let i = 0; i < rows.length; i += BATCH) {
      const fields = rows.slice(i, i + BATCH).flatMap((r) => [r.handle, "1"]);
      await valkey.hset(this.key, ...fields);
    }
    // 0: Valkey was emptied meanwhile; the next check loads again.
    await valkey.eval(FINISH_LOAD, 1, this.key, own, LOADED, RELOAD_SECONDS);
  }
}
