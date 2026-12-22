// SPDX-License-Identifier: AGPL-3.0-only
// The audit stream (S.1 part C, docs/operations/backup-restore.md, "Audit
// stream"): how an audit event is written outside the database (IDs only),
// the worker's position in the audit table, and the comparison of the
// stream with a restored database.

import { createHash } from "node:crypto";

import { sql } from "drizzle-orm";

import type { Tx } from "./database.ts";

/** An audit event as the stream has it: IDs, the type and the time, no field names or IP hashes. */
export interface AuditStreamEvent {
  id: string;
  /** Number of the transaction that wrote it (a decimal string). */
  tx: string;
  /** UTC, microseconds. */
  at: string;
  action: string;
  clubId: string | null;
  actorKind: string;
  actorPersonId: string | null;
  onBehalfOfPersonId: string | null;
  resourceType: string;
  resourceId: string | null;
}

export interface AuditStreamPosition {
  tx: string;
  eventId: string;
}

// A type alias: rows need an index signature.

export type AuditStreamRow = {
  id: string;
  tx: string;
  at: string;
  action: string;
  club_id: string | null;
  actor_kind: string;
  actor_person_id: string | null;
  on_behalf_of_person_id: string | null;
  resource_type: string;
  resource_id: string | null;
};

export const auditStreamEvent = (row: AuditStreamRow): AuditStreamEvent => ({
  id: row.id,
  tx: row.tx,
  at: row.at,
  action: row.action,
  clubId: row.club_id,
  actorKind: row.actor_kind,
  actorPersonId: row.actor_person_id,
  onBehalfOfPersonId: row.on_behalf_of_person_id,
  resourceType: row.resource_type,
  resourceId: row.resource_id,
});

/** The worker's side; each call in a system transaction (`withSystem`). */
export const auditStream = {
  async position(tx: Tx): Promise<AuditStreamPosition> {
    const { rows } = await tx.execute<{ tx: string; event_id: string }>(
      sql`SELECT * FROM ops.audit_stream_cursor()`,
    );
    const row = rows[0];
    if (!row) throw new Error("ops.audit_stream has no row");
    return { tx: row.tx, eventId: row.event_id };
  },

  async batch(tx: Tx, after: AuditStreamPosition, limit: number): Promise<AuditStreamEvent[]> {
    const { rows } = await tx.execute<AuditStreamRow>(
      sql`SELECT * FROM ops.audit_stream_batch(${after.tx}, ${after.eventId}, ${limit})`,
    );
    return rows.map(auditStreamEvent);
  },

  /** False when another run moved the position meanwhile. */
  async advance(
    tx: Tx,
    from: AuditStreamPosition,
    to: AuditStreamPosition,
    events: number,
  ): Promise<boolean> {
    const { rows } = await tx.execute<{ moved: boolean }>(
      sql`SELECT ops.audit_stream_advance(${from.tx}, ${from.eventId}, ${to.tx}, ${to.eventId}, ${events}) AS moved`,
    );
    return rows[0]?.moved ?? false;
  },

  /** Age in seconds of the first event not in the stream yet. */
  async lag(tx: Tx): Promise<number> {
    const { rows } = await tx.execute<{ lag: number }>(sql`SELECT ops.audit_stream_lag() AS lag`);
    return rows[0]?.lag ?? 0;
  },
};

/** An in-place restore: events after the position, written before `restoredAt`, were lost with it. */
export interface RecordedRestore extends AuditStreamPosition {
  restoredAt: Date;
}

export interface AuditStreamDatabase {
  /** The restored database's events in the period. */
  events: AsyncIterable<AuditStreamEvent> | Iterable<AuditStreamEvent>;
  /** How far the stream had come when the backup was taken. */
  position: AuditStreamPosition;
  restores: readonly RecordedRestore[];
}

export interface AuditStreamComparison {
  /** Events in both. */
  matched: number;
  /** In the database but not in the stream though they should be. */
  missingFromStream: string[];
  /** In the stream but not in the database though they should be. */
  missingFromDatabase: string[];
  /** In both, with different contents. */
  changed: string[];
  /** In the stream only because a recorded restore rolled the database back. */
  lostInRestores: number;
  /** In the database, too new to be in the stream yet. */
  pending: number;
}

const comparePositions = (a: AuditStreamPosition, b: AuditStreamPosition): number => {
  const [x, y] = [BigInt(a.tx), BigInt(b.tx)];
  if (x !== y) return x < y ? -1 : 1;
  return a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0;
};

const digest = (event: AuditStreamEvent) =>
  createHash("sha256")
    .update(
      JSON.stringify([
        event.at,
        event.action,
        event.clubId,
        event.actorKind,
        event.actorPersonId,
        event.onBehalfOfPersonId,
        event.resourceType,
        event.resourceId,
      ]),
    )
    .digest("base64")
    .slice(0, 16);

/**
 * Compares the stream with a (restored) database for the events created from
 * `from` to `to`. An event is expected in the database when the stream had
 * passed it at the time of the backup, or when it is older than the
 * database's newest event by more than `maxLagMs`; and in the stream when
 * the position had passed it or it is older than `now - maxLagMs`.
 */
export async function compareAuditStream(
  stream: AsyncIterable<AuditStreamEvent> | Iterable<AuditStreamEvent>,
  database: AuditStreamDatabase,
  period: { from: Date; to: Date; now: Date; maxLagMs: number },
): Promise<AuditStreamComparison> {
  const inPeriod = (event: AuditStreamEvent) => {
    const at = Date.parse(event.at);
    return at >= period.from.getTime() && at <= period.to.getTime();
  };
  const position = (event: AuditStreamEvent): AuditStreamPosition => ({
    tx: event.tx,
    eventId: event.id,
  });
  const streamed = new Map<string, { digest: string; tx: string; at: string }>();
  const changed = new Set<string>();
  for await (const event of stream) {
    if (!inPeriod(event)) continue;
    const seen = streamed.get(event.id);
    const own = digest(event);
    // The same event twice is a repeated batch; with other contents someone wrote it anew.
    if (seen && seen.digest !== own) changed.add(event.id);
    if (!seen) streamed.set(event.id, { digest: own, tx: event.tx, at: event.at });
  }

  let matched = 0;
  let pending = 0;
  let newest = 0;
  const missingFromStream: string[] = [];
  for await (const event of database.events) {
    if (!inPeriod(event)) continue;
    const at = Date.parse(event.at);
    newest = Math.max(newest, at);
    const seen = streamed.get(event.id);
    if (seen) {
      if (seen.digest !== digest(event)) changed.add(event.id);
      matched += 1;
      streamed.delete(event.id);
    } else if (
      comparePositions(position(event), database.position) <= 0 ||
      at < period.now.getTime() - period.maxLagMs
    ) {
      missingFromStream.push(event.id);
    } else {
      pending += 1;
    }
  }

  let lostInRestores = 0;
  const missingFromDatabase: string[] = [];
  for (const [id, event] of streamed) {
    const at = Date.parse(event.at);
    const own = { tx: event.tx, eventId: id };
    if (
      database.restores.some((r) => at < r.restoredAt.getTime() && comparePositions(own, r) > 0)
    ) {
      lostInRestores += 1;
    } else if (comparePositions(own, database.position) <= 0 || at < newest - period.maxLagMs) {
      missingFromDatabase.push(id);
    }
  }
  return {
    matched,
    missingFromStream,
    missingFromDatabase,
    changed: [...changed],
    lostInRestores,
    pending,
  };
}
