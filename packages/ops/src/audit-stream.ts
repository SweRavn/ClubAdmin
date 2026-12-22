// SPDX-License-Identifier: AGPL-3.0-only
// The audit log of a restored database against the audit stream (S.1 part C,
// docs/operations/backup-restore.md, "Audit stream"): someone who deleted or
// changed audit events in the database cannot have done it in the
// object-locked stream.

import {
  type AuditStreamComparison,
  auditStreamDatabase,
  type AuditStreamEvent,
  compareAuditStream,
  type VerificationCheck,
} from "@clubadmin/db/admin";
import {
  AUDIT_STREAM_PREFIX,
  auditStreamConfig,
  auditStreamStartAfter,
  unpackAuditStream,
} from "@clubadmin/server-kit/audit-stream";
import { ObjectStorage } from "@clubadmin/server-kit/object-storage";

import type { OpsEnv } from "./env.ts";
import { auditRetentionMonths } from "./object-lock.ts";

const DAY_MS = 86_400_000;
const PARALLEL_READS = 16;
const MAX_OBJECT_BYTES = 64 * 1024 * 1024;

/** The stream's events from the objects written on or after the day of `from`. */
export async function* readAuditStream(
  storage: Pick<ObjectStorage, "listKeys" | "getObject">,
  from: Date,
): AsyncGenerator<AuditStreamEvent> {
  const read = async (key: string) => {
    const file = await storage.getObject(key, { maxBytes: MAX_OBJECT_BYTES });
    return file ? unpackAuditStream<AuditStreamEvent>(file) : [];
  };
  let keys: string[] = [];
  for await (const key of storage.listKeys(AUDIT_STREAM_PREFIX, auditStreamStartAfter(from))) {
    keys.push(key);
    if (keys.length < PARALLEL_READS) continue;
    for (const events of await Promise.all(keys.map(read))) yield* events;
    keys = [];
  }
  for (const events of await Promise.all(keys.map(read))) yield* events;
}

const some = (ids: readonly string[]) =>
  `${ids.slice(0, 5).join(", ")}${ids.length > 5 ? ", …" : ""}`;

export function judgeAuditStream(result: AuditStreamComparison, days: number): VerificationCheck {
  const name = "audit-stream";
  const problems = [
    result.missingFromStream.length > 0 &&
      `${result.missingFromStream.length} events missing from the stream (${some(result.missingFromStream)})`,
    result.missingFromDatabase.length > 0 &&
      `${result.missingFromDatabase.length} events missing from the database (${some(result.missingFromDatabase)})`,
    result.changed.length > 0 &&
      `${result.changed.length} events differ between the database and the stream (${some(result.changed)})`,
  ].filter((p): p is string => typeof p === "string");
  const notes = [
    `${result.matched} events in both over ${days} days`,
    result.pending > 0 && `${result.pending} not streamed yet`,
    result.lostInRestores > 0 &&
      `${result.lostInRestores} only in the stream since a recorded restore`,
  ].filter((n): n is string => typeof n === "string");
  return problems.length > 0
    ? { name, status: "failed", detail: [...problems, ...notes].join("; ") }
    : { name, status: "passed", detail: notes.join("; ") };
}

export async function checkAuditStream(
  env: OpsEnv,
  restoredUrl: string,
  options: { days: number; time?: Date },
): Promise<VerificationCheck> {
  const name = "audit-stream";
  const bucket = auditStreamConfig(Object.fromEntries(env));
  if (!bucket) {
    return {
      name,
      status: "warning",
      detail: "no audit stream is configured (AUDIT_STREAM_S3_ENDPOINT)",
    };
  }
  const now = new Date();
  // The database deletes events past the audit retention, day by day.
  const oldest = new Date(now);
  oldest.setUTCMonth(oldest.getUTCMonth() - auditRetentionMonths(env));
  const from = new Date(
    Math.max(now.getTime() - options.days * DAY_MS, oldest.getTime() + 2 * DAY_MS),
  );
  const period = { from, to: options.time ?? now };
  try {
    const database = await auditStreamDatabase(restoredUrl, period);
    if (!database) {
      return { name, status: "warning", detail: "the backup is from before the audit stream" };
    }
    const result = await compareAuditStream(
      readAuditStream(new ObjectStorage(bucket), from),
      database,
      {
        ...period,
        now,
        maxLagMs: Number(env.get("AUDIT_STREAM_MAX_LAG_MINUTES") ?? 15) * 60_000,
      },
    );
    return judgeAuditStream(result, options.days);
  } catch (error) {
    return { name, status: "failed", detail: `could not be read: ${(error as Error).message}` };
  }
}
