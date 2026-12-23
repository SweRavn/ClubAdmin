// SPDX-License-Identifier: AGPL-3.0-only
// Are the backup bucket, the file replica, the audit stream and the vault immutable?
// Reads each bucket's object lock configuration and versioning (S3 API) with
// its own credentials. Garage (development) has neither: "not available".
// docs/operations/backup-restore.md, "Immutability".

import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";

import { signV4 } from "@laganda/devtools/s3";

import type { OpsEnv } from "./env.ts";
import { required } from "./env.ts";

export interface ObjectLockConfiguration {
  enabled: boolean;
  mode: "COMPLIANCE" | "GOVERNANCE" | null;
  days: number | null;
}

const tag = (xml: string, name: string) =>
  new RegExp(`<${name}>\\s*([^<]*?)\\s*</${name}>`).exec(xml)?.[1] ?? null;

export function parseObjectLock(xml: string): ObjectLockConfiguration {
  const mode = tag(xml, "Mode");
  const days = tag(xml, "Days");
  const years = tag(xml, "Years");
  return {
    enabled: tag(xml, "ObjectLockEnabled") === "Enabled",
    mode: mode === "COMPLIANCE" || mode === "GOVERNANCE" ? mode : null,
    days: days ? Number(days) : years ? Number(years) * 365 : null,
  };
}

export const parseVersioning = (xml: string): boolean => tag(xml, "Status") === "Enabled";

export type ObjectLockStatus =
  "active" | "insufficient" | "inactive" | "not-available" | "not-configured" | "error";

export interface ObjectLockReport {
  status: ObjectLockStatus;
  detail: string;
}

/** The verdict for a bucket's configuration, against how many days its contents are needed. */
export function judgeObjectLock(
  lock: ObjectLockConfiguration | null,
  versioning: boolean,
  retentionDays: number,
): ObjectLockReport {
  if (!lock || !lock.enabled) {
    return {
      status: "inactive",
      detail: `object lock is not enabled on the bucket${versioning ? "" : "; versioning is off"}`,
    };
  }
  const problems: string[] = [];
  if (lock.mode !== "COMPLIANCE")
    problems.push(`default retention mode is ${lock.mode ?? "not set"}, not COMPLIANCE`);
  if ((lock.days ?? 0) < retentionDays) {
    problems.push(
      `default retention is ${lock.days ?? 0} days, less than the ${retentionDays} days its contents are kept`,
    );
  }
  if (!versioning) problems.push("versioning is off");
  return problems.length > 0
    ? { status: "insufficient", detail: problems.join("; ") }
    : { status: "active", detail: `compliance mode, ${lock.days} days, versioning on` };
}

export type LockedBucketName = "backup" | "replica" | "audit-stream" | "vault";

export interface LockedBucket {
  name: LockedBucketName;
  what: string;
  /** The bucket's URL, without a trailing slash. */
  url: URL;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Days the default retention must cover. */
  retentionDays: number;
}

/** Days the backups must stay locked. */
export const backupRetentionDays = (env: OpsEnv) => Number(env.get("BACKUP_RETENTION_DAYS") ?? 35);

/** A run in the vault uses files sent up to a month before it (ADR 0074). */
export const vaultRetentionDays = (env: OpsEnv) => backupRetentionDays(env) + 31;

/** The audit stream is kept as long as the audit log (AUDIT_RETENTION_MONTHS). */
export const auditRetentionMonths = (env: OpsEnv) =>
  Number(env.get("AUDIT_RETENTION_MONTHS") ?? 24);

const DESCRIPTION: Record<LockedBucketName, string> = {
  backup: "database backups and the deletion ledger",
  replica: "file replica",
  "audit-stream": "audit stream",
  vault: "vault",
};

/** Bucket settings from the environment; null when the installation has none of that kind. */
export function lockedBucket(env: OpsEnv, name: LockedBucketName): LockedBucket | null {
  const settings = (prefix: string, url: URL, retentionDays: number): LockedBucket => ({
    name,
    what: DESCRIPTION[name],
    url,
    region: required(env, `${prefix}_REGION`),
    accessKeyId: required(env, `${prefix}_ACCESS_KEY_ID`),
    secretAccessKey: required(env, `${prefix}_SECRET_ACCESS_KEY`),
    retentionDays,
  });
  const pathStyle = (endpoint: string, bucket: string) =>
    new URL(`${endpoint.replace(/\/$/, "")}/${bucket}`);
  switch (name) {
    case "backup": {
      const endpoint = required(env, "BACKUP_S3_ENDPOINT");
      const bucket = required(env, "BACKUP_S3_BUCKET");
      const url =
        env.get("BACKUP_S3_URI_STYLE") === "path"
          ? pathStyle(`https://${endpoint}`, bucket)
          : new URL(`https://${bucket}.${endpoint}`);
      return settings("BACKUP_S3", url, backupRetentionDays(env));
    }
    case "replica": {
      const bucket = env.get("FILES_REPLICA_S3_BUCKET");
      if (!bucket) return null;
      // Development: the replica's endpoint is a name inside the Docker network.
      const endpoint =
        env.get("OPS_FILES_REPLICA_S3_ENDPOINT") ?? required(env, "FILES_REPLICA_S3_ENDPOINT");
      return settings("FILES_REPLICA_S3", pathStyle(endpoint, bucket), backupRetentionDays(env));
    }
    case "audit-stream": {
      const endpoint = env.get("AUDIT_STREAM_S3_ENDPOINT");
      if (!endpoint) return null;
      const bucket = required(env, "AUDIT_STREAM_S3_BUCKET");
      const days = Math.floor((auditRetentionMonths(env) * 365) / 12);
      return settings("AUDIT_STREAM_S3", pathStyle(endpoint, bucket), days);
    }
    case "vault": {
      const bucket = env.get("BACKUP_VAULT_S3_BUCKET");
      if (!bucket) return null;
      const endpoint = required(env, "BACKUP_VAULT_S3_ENDPOINT").replace(
        /^(?!https?:)/,
        "https://",
      );
      // The drill: the endpoint is a name inside the Docker network.
      const own = env.get("OPS_BACKUP_VAULT_S3_ENDPOINT") ?? endpoint;
      const url =
        env.get("BACKUP_VAULT_S3_URI_STYLE") === "path"
          ? pathStyle(own, bucket)
          : new URL(own.replace("://", `://${bucket}.`));
      return settings("BACKUP_VAULT_S3", url, vaultRetentionDays(env));
    }
  }
}

export interface S3Response {
  status: number;
  body: string;
}

function s3Get(env: OpsEnv, bucket: LockedBucket, query: string): Promise<S3Response> {
  const url = new URL(bucket.url);
  if (url.pathname !== "/") url.pathname = `${url.pathname.replace(/\/$/, "")}/`;
  url.search = `?${query}=`;
  // Development: *.localhost is Caddy on this machine.
  const local = url.hostname.endsWith(".localhost");
  const secure = url.protocol === "https:";
  const headers = signV4({
    method: "GET",
    url,
    region: bucket.region,
    accessKeyId: bucket.accessKeyId,
    secretAccessKey: bucket.secretAccessKey,
  });
  return new Promise((resolve, reject) => {
    const req = (secure ? httpsRequest : httpRequest)(
      {
        host: local ? "127.0.0.1" : url.hostname,
        port: url.port
          ? Number(url.port)
          : local && secure
            ? Number(env.get("CADDY_HTTPS_PORT") ?? 443)
            : secure
              ? 443
              : 80,
        path: `${url.pathname}${url.search}`,
        method: "GET",
        headers,
        ...(secure
          ? {
              servername: url.hostname,
              rejectUnauthorized: env.get("BACKUP_S3_VERIFY_TLS") !== "false",
            }
          : {}),
        timeout: 15_000,
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk: string) => (body += chunk));
        res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
      },
    );
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
    req.end();
  });
}

export async function checkObjectLock(
  env: OpsEnv,
  name: LockedBucketName,
  get: typeof s3Get = s3Get,
): Promise<ObjectLockReport> {
  const bucket = lockedBucket(env, name);
  if (!bucket) {
    return { status: "not-configured", detail: `no ${DESCRIPTION[name]} is configured` };
  }
  let lock: S3Response;
  let versioning: S3Response;
  try {
    [lock, versioning] = await Promise.all([
      get(env, bucket, "object-lock"),
      get(env, bucket, "versioning"),
    ]);
  } catch (error) {
    return { status: "error", detail: `bucket not reachable: ${(error as Error).message}` };
  }
  if (lock.status === 501 || /NotImplemented/.test(lock.body)) {
    return {
      status: "not-available",
      detail: "the storage does not support object lock (Garage in development)",
    };
  }
  if (lock.status === 404 && /ObjectLockConfigurationNotFound/.test(lock.body)) {
    return judgeObjectLock(null, parseVersioning(versioning.body), bucket.retentionDays);
  }
  if (lock.status !== 200) {
    // Garage answers unknown sub-resources with a plain listing or an error.
    return {
      status:
        lock.status >= 400 &&
        lock.status < 500 &&
        !/AccessDenied|NoSuchBucket|SignatureDoesNotMatch|InvalidAccessKeyId/.test(lock.body)
          ? "not-available"
          : "error",
      detail: `object lock configuration: HTTP ${lock.status}${tag(lock.body, "Code") ? ` ${tag(lock.body, "Code")}` : ""}`,
    };
  }
  if (!/<ObjectLockConfiguration/.test(lock.body)) {
    return {
      status: "not-available",
      detail: "the storage does not report an object lock configuration",
    };
  }
  return judgeObjectLock(
    parseObjectLock(lock.body),
    parseVersioning(versioning.body),
    bucket.retentionDays,
  );
}

export const LOCKED_BUCKETS: readonly LockedBucketName[] = [
  "backup",
  "replica",
  "audit-stream",
  "vault",
];

/** Exit code of `pnpm ops:object-lock`: 0 only when every bucket is locked. */
export const objectLockExitCode = (reports: readonly ObjectLockReport[]): number =>
  reports.some((r) => r.status === "error")
    ? 1
    : reports.every((r) => r.status === "active")
      ? 0
      : 2;
