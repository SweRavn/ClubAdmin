// SPDX-License-Identifier: AGPL-3.0-only
// audit:stream (S.1 part C, docs/operations/backup-restore.md, "Audit
// stream"): copies new audit events, IDs only, to the object-locked bucket
// at the backup provider, in the order of their transactions. The position
// is kept in the database and moved only after the object is stored: a run
// that stops in between writes the same events again, which their IDs make
// harmless.

import { auditStream, type Database } from "@clubadmin/db";
import { auditStreamKey, packAuditStream } from "@clubadmin/server-kit/audit-stream";
import type { ObjectStorage } from "@clubadmin/server-kit/object-storage";
import { metrics } from "@opentelemetry/api";
import type { Task } from "graphile-worker";

const REQUEST_ID = "audit:stream";
export const AUDIT_STREAM_BATCH = 2_000;
/** Per run, so the first run on an old installation does not hold the job for hours. */
const MAX_BATCHES = 100;

let lagSeconds: number | null = null;
let registered = false;

function registerGauge(): void {
  if (registered) return;
  registered = true;
  metrics
    .getMeter("clubadmin-worker")
    .createObservableGauge("clubadmin.audit_stream.lag", {
      description: "Age of the oldest audit event not yet in the audit stream",
      unit: "s",
    })
    .addCallback((result) => {
      if (lagSeconds !== null) result.observe(lagSeconds);
    });
}

export interface AuditStreamOptions {
  batchSize?: number;
  now?: () => Date;
}

/** Writes everything new; returns how many events. */
export async function streamAuditEvents(
  db: Database,
  storage: Pick<ObjectStorage, "putObject">,
  options: AuditStreamOptions = {},
): Promise<number> {
  const batchSize = options.batchSize ?? AUDIT_STREAM_BATCH;
  let written = 0;
  let position = await db.withSystem(REQUEST_ID, {}, (tx) => auditStream.position(tx));
  for (let i = 0; i < MAX_BATCHES; i += 1) {
    const from = position;
    const events = await db.withSystem(REQUEST_ID, {}, (tx) =>
      auditStream.batch(tx, from, batchSize),
    );
    const last = events.at(-1);
    if (!last) break;
    // Outside any transaction: a slow provider holds no connection.
    await storage.putObject(
      auditStreamKey(options.now?.() ?? new Date(), last),
      await packAuditStream(events),
      "application/gzip",
    );
    const to = { tx: last.tx, eventId: last.id };
    const moved = await db.withSystem(REQUEST_ID, {}, (tx) =>
      auditStream.advance(tx, from, to, events.length),
    );
    // Another worker moved the position: it goes on from there.
    if (!moved) break;
    written += events.length;
    position = to;
    if (events.length < batchSize) break;
  }
  return written;
}

export function auditStreamTask(db: Database, storage: ObjectStorage | null): Task {
  if (storage) registerGauge();
  return async (_payload, helpers) => {
    if (!storage) return;
    try {
      const events = await streamAuditEvents(db, storage);
      if (events > 0) helpers.logger.debug("audit events streamed", { events });
    } finally {
      // Also when the storage does not answer: the alert is on this value.
      lagSeconds = await db.withSystem(REQUEST_ID, {}, (tx) => auditStream.lag(tx));
    }
  };
}
