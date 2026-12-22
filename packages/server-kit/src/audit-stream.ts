// SPDX-License-Identifier: AGPL-3.0-only
// Where the audit stream lives (S.1 part C, docs/operations/backup-restore.md,
// "Audit stream"): settings of the object-locked bucket, object names and the
// file format. Written by the worker, read by `pnpm ops:verify-backup`.

import { promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";

import { z } from "@clubadmin/shared";

import type { ObjectStorageConfig } from "./object-storage.ts";

/** AUDIT_STREAM_S3_*: all of them, or none (no stream). */
export const auditStreamConfigShape = {
  AUDIT_STREAM_S3_ENDPOINT: z.url().optional(),
  AUDIT_STREAM_S3_REGION: z.string().min(1).optional(),
  AUDIT_STREAM_S3_BUCKET: z.string().min(1).optional(),
  AUDIT_STREAM_S3_ACCESS_KEY_ID: z.string().min(1).optional(),
  AUDIT_STREAM_S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
} as const;

type AuditStreamEnv = Partial<Record<keyof typeof auditStreamConfigShape, string | undefined>>;

const VARIABLES = Object.keys(auditStreamConfigShape) as (keyof typeof auditStreamConfigShape)[];

export function auditStreamConfigIssues(
  env: AuditStreamEnv,
): { variable: string; message: string }[] {
  if (!env.AUDIT_STREAM_S3_ENDPOINT) return [];
  return VARIABLES.filter((variable) => !env[variable]).map((variable) => ({
    variable,
    message: "required when AUDIT_STREAM_S3_ENDPOINT is set",
  }));
}

/** Null without AUDIT_STREAM_S3_ENDPOINT. */
export function auditStreamConfig(env: AuditStreamEnv): ObjectStorageConfig | null {
  const endpoint = env.AUDIT_STREAM_S3_ENDPOINT;
  if (!endpoint) return null;
  const [issue] = auditStreamConfigIssues(env);
  if (issue) throw new Error(`${issue.variable}: ${issue.message}`);
  return {
    endpoint,
    publicEndpoint: endpoint,
    region: env.AUDIT_STREAM_S3_REGION!,
    bucket: env.AUDIT_STREAM_S3_BUCKET!,
    accessKeyId: env.AUDIT_STREAM_S3_ACCESS_KEY_ID!,
    secretAccessKey: env.AUDIT_STREAM_S3_SECRET_ACCESS_KEY!,
  };
}

export const AUDIT_STREAM_PREFIX = "audit-stream/";

const day = (at: Date) => at.toISOString().slice(0, 10);

/** One object per batch, under the UTC day it was written, named after its last event. */
export const auditStreamKey = (writtenAt: Date, last: { tx: string; id: string }): string =>
  `${AUDIT_STREAM_PREFIX}${day(writtenAt)}/${last.tx.padStart(20, "0")}-${last.id}.ndjson.gz`;

/** Every object written on or after the day of `from` sorts after this key. */
export const auditStreamStartAfter = (from: Date): string => `${AUDIT_STREAM_PREFIX}${day(from)}`;

/** JSON lines, gzip. */
export const packAuditStream = (events: readonly object[]): Promise<Buffer> =>
  promisify(gzip)(Buffer.from(events.map((e) => `${JSON.stringify(e)}\n`).join("")));

export async function unpackAuditStream<T>(file: Buffer): Promise<T[]> {
  const text = (await promisify(gunzip)(file)).toString("utf8");
  return text
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as T);
}
