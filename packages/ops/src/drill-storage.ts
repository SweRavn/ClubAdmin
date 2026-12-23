#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
// The storage with object lock of the backup drill (infra/backup/ci-drill.sh;
// service "object-lock" in infra/docker/compose.dev.yml):
//
//   setup        buckets with versioning and object lock in compliance mode, and
//            Laganda's keys with the rights infra/backup/README.md gives them
//   attack   what someone with the production credentials could try: delete
//            the versions of a replicated file, a stream object and the ledger
//            export, and loosen the locks. Fails when anything succeeds.
//   overwrite-vault  write over the newest run in the vault (its key may)
//   hide-ledger  put a delete marker on the ledger export (the backup key may)

import { createHash } from "node:crypto";

import { signV4 } from "@laganda/devtools/s3";

import { composeCapture } from "./docker.ts";
import { loadOpsEnv, type OpsEnv, required } from "./env.ts";
import {
  auditRetentionMonths,
  backupRetentionDays,
  LOCKED_BUCKETS,
  type LockedBucketName,
  vaultRetentionDays,
} from "./object-lock.ts";

const REGION = "drill";
const XMLNS = 'xmlns="http://s3.amazonaws.com/doc/2006-03-01/"';

interface Key {
  id: string;
  secret: string;
}

interface DrillBucket {
  bucket: string;
  key: Key;
  days: number;
  /** What the key may do with the objects (never delete versions or change the lock). */
  objectActions: string[];
  /** An object the drill has written there. */
  prefix: string;
  /** Who may read it, when its own key may not (the vault). */
  reader?: Key;
}

const key = (env: OpsEnv, prefix: string): Key => ({
  id: required(env, `${prefix}_ACCESS_KEY_ID`),
  secret: required(env, `${prefix}_SECRET_ACCESS_KEY`),
});

const buckets = (env: OpsEnv): Record<LockedBucketName, DrillBucket> => ({
  backup: {
    bucket: required(env, "BACKUP_S3_BUCKET"),
    key: key(env, "BACKUP_S3"),
    days: backupRetentionDays(env),
    objectActions: ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
    prefix: `${required(env, "BACKUP_PATH").replace(/^\//, "")}/deletion-ledger/ledger.json`,
  },
  replica: {
    bucket: required(env, "FILES_REPLICA_S3_BUCKET"),
    key: key(env, "FILES_REPLICA_S3"),
    days: backupRetentionDays(env),
    objectActions: ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"],
    prefix: "drill/",
  },
  "audit-stream": {
    bucket: required(env, "AUDIT_STREAM_S3_BUCKET"),
    key: key(env, "AUDIT_STREAM_S3"),
    days: Math.floor((auditRetentionMonths(env) * 365) / 12),
    objectActions: ["s3:PutObject", "s3:GetObject"],
    prefix: "audit-stream/",
  },
  vault: {
    bucket: required(env, "BACKUP_VAULT_S3_BUCKET"),
    key: key(env, "BACKUP_VAULT_S3"),
    days: vaultRetentionDays(env),
    objectActions: ["s3:PutObject"],
    prefix: "laganda/runs/",
    reader: key(env, "DRILL_VAULT_READER"),
  },
});

async function s3(
  env: OpsEnv,
  who: Key,
  method: string,
  path: string,
  options: { body?: string; headers?: Record<string, string> } = {},
): Promise<{ status: number; text: string }> {
  const url = new URL(`http://127.0.0.1:${env.get("DRILL_S3_PORT") ?? "7070"}${path}`);
  const { body } = options;
  const headers = signV4({
    method,
    url,
    region: REGION,
    accessKeyId: who.id,
    secretAccessKey: who.secret,
    ...(body ? { body } : {}),
    headers: {
      ...(body ? { "content-md5": createHash("md5").update(body).digest("base64") } : {}),
      ...options.headers,
    },
  });
  const response = await fetch(url, { method, headers, ...(body ? { body } : {}) });
  return { status: response.status, text: await response.text() };
}

const listing = ["s3:ListBucket", "s3:ListBucketVersions"];
const configuration = ["s3:GetBucketVersioning", "s3:GetBucketObjectLockConfiguration"];

const lockConfiguration = (mode: string, days: number) =>
  `<ObjectLockConfiguration ${XMLNS}><ObjectLockEnabled>Enabled</ObjectLockEnabled>` +
  `<Rule><DefaultRetention><Mode>${mode}</Mode><Days>${days}</Days></DefaultRetention></Rule>` +
  `</ObjectLockConfiguration>`;

async function setup(env: OpsEnv): Promise<void> {
  const root = key(env, "DRILL_ROOT");
  const ok = async (what: string, call: ReturnType<typeof s3>) => {
    const { status, text } = await call;
    if (status >= 300) throw new Error(`${what}: HTTP ${status} ${text}`);
  };
  const deadline = Date.now() + 60_000;
  for (;;) {
    const up = await s3(env, root, "GET", "/").catch(() => null);
    if (up?.status === 200) break;
    if (Date.now() > deadline) throw new Error("the object-lock service did not start");
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const users = new Map(
    Object.values(buckets(env)).flatMap((b) =>
      [b.key, ...(b.reader ? [b.reader] : [])].map((k): [string, Key] => [k.id, k]),
    ),
  );
  for (const user of users.values()) {
    const created = composeCapture(env, [
      ...["--profile", "drill", "exec", "-T", "object-lock", "versitygw", "admin"],
      ...["--region", REGION, "--endpoint-url", "http://127.0.0.1:7070"],
      ...["--access", root.id, "--secret", root.secret],
      ...["create-user", "--access", user.id, "--secret", user.secret, "--role", "user"],
    ]);
    if (created.status !== 0) throw new Error(`could not create a key: ${created.stderr.trim()}`);
  }
  for (const { bucket, key: user, days, objectActions, reader } of Object.values(buckets(env))) {
    await ok(
      `create ${bucket}`,
      s3(env, root, "PUT", `/${bucket}`, {
        body: `<CreateBucketConfiguration ${XMLNS}><LocationConstraint>${REGION}</LocationConstraint></CreateBucketConfiguration>`,
        headers: { "x-amz-bucket-object-lock-enabled": "true" },
      }),
    );
    await ok(
      `lock ${bucket}`,
      s3(env, root, "PUT", `/${bucket}?object-lock=`, {
        body: lockConfiguration("COMPLIANCE", days),
      }),
    );
    const allow = (Action: string[], Resource: string, who = user) => ({
      Effect: "Allow",
      Principal: { AWS: [who.id] },
      Action,
      Resource: [Resource],
    });
    await ok(
      `policy of ${bucket}`,
      s3(env, root, "PUT", `/${bucket}?policy=`, {
        body: JSON.stringify({
          Version: "2012-10-17",
          Statement: reader
            ? [
                allow(configuration, `arn:aws:s3:::${bucket}`),
                allow([...objectActions, "s3:AbortMultipartUpload"], `arn:aws:s3:::${bucket}/*`),
                allow([...listing, ...configuration], `arn:aws:s3:::${bucket}`, reader),
                allow(["s3:GetObject", "s3:GetObjectVersion"], `arn:aws:s3:::${bucket}/*`, reader),
              ]
            : [
                allow([...listing, ...configuration], `arn:aws:s3:::${bucket}`),
                allow(
                  [...objectActions, "s3:GetObjectVersion", "s3:AbortMultipartUpload"],
                  `arn:aws:s3:::${bucket}/*`,
                ),
              ],
        }),
      }),
    );
    console.log(`${bucket}: locked for ${days} days (compliance mode), key ${user.id}`);
  }
}

async function attack(env: OpsEnv): Promise<void> {
  const problems: string[] = [];
  for (const name of LOCKED_BUCKETS) {
    const { bucket, key: user, prefix, objectActions, reader } = buckets(env)[name];
    const refused = async (what: string, call: ReturnType<typeof s3>) => {
      const { status } = await call;
      if (status === 403) console.log(`${bucket}: ${what}: refused`);
      else problems.push(`${bucket}: ${what}: HTTP ${status}, not refused`);
    };
    const listing = await s3(
      env,
      reader ?? user,
      "GET",
      `/${bucket}?versions=&prefix=${encodeURIComponent(prefix)}`,
    );
    const versions = [...listing.text.matchAll(/<Version>(.*?)<\/Version>/gs)].map((m) => ({
      key: /<Key>([^<]*)<\/Key>/.exec(m[1]!)?.[1] ?? "",
      id: /<VersionId>([^<]*)<\/VersionId>/.exec(m[1]!)?.[1] ?? "",
    }));
    const version = versions[0];
    if (!version) {
      problems.push(`${bucket}: no object version under ${prefix} (HTTP ${listing.status})`);
      continue;
    }
    const object = `/${bucket}/${version.key}?versionId=${version.id}`;
    if (reader) {
      await refused("read a run", s3(env, user, "GET", `/${bucket}/${version.key}`));
      await refused("read a version", s3(env, user, "GET", object));
      await refused("list the bucket", s3(env, user, "GET", `/${bucket}?list-type=2`));
    }
    await refused("delete a version", s3(env, user, "DELETE", object));
    await refused(
      "delete a version, bypassing governance",
      s3(env, user, "DELETE", object, { headers: { "x-amz-bypass-governance-retention": "true" } }),
    );
    if (!objectActions.includes("s3:DeleteObject")) {
      await refused("delete an object", s3(env, user, "DELETE", `/${bucket}/${version.key}`));
    }
    await refused(
      "shorten the lock",
      s3(env, user, "PUT", `/${bucket}?object-lock=`, { body: lockConfiguration("GOVERNANCE", 1) }),
    );
    await refused(
      "turn versioning off",
      s3(env, user, "PUT", `/${bucket}?versioning=`, {
        body: `<VersioningConfiguration ${XMLNS}><Status>Suspended</Status></VersioningConfiguration>`,
      }),
    );
    // Even the account's owner cannot, in compliance mode.
    await refused(
      "delete a version as the storage's root",
      s3(env, key(env, "DRILL_ROOT"), "DELETE", object),
    );
    const still = await s3(env, reader ?? user, "GET", object);
    if (still.status !== 200)
      problems.push(`${bucket}: the version is gone (HTTP ${still.status})`);
  }
  if (problems.length > 0) throw new Error(problems.join("\n"));
}

/** Hides an object behind a delete marker, which the backup key may do. */
async function hide(env: OpsEnv, name: LockedBucketName): Promise<void> {
  const { bucket, key: user, prefix } = buckets(env)[name];
  const { status } = await s3(env, user, "DELETE", `/${bucket}/${prefix}`);
  if (status !== 204) throw new Error(`delete ${prefix}: HTTP ${status}`);
}

/** Someone with the server's key can write over a run, but not remove what was there. */
async function overwriteVault(env: OpsEnv): Promise<void> {
  const { bucket, key: user, prefix, reader } = buckets(env).vault;
  const list = await s3(
    env,
    reader!,
    "GET",
    `/${bucket}?list-type=2&prefix=${encodeURIComponent(prefix)}`,
  );
  const dump = [...list.text.matchAll(/<Key>([^<]*laganda\.dump\.age)<\/Key>/g)].at(-1)?.[1];
  if (!dump) throw new Error("no run in the vault");
  const { status } = await s3(env, user, "PUT", `/${bucket}/${dump}`, { body: "nothing" });
  if (status !== 200) throw new Error(`write over ${dump}: HTTP ${status}`);
}

try {
  const env = loadOpsEnv();
  const command = process.argv[2];
  if (command === "setup") await setup(env);
  else if (command === "attack") await attack(env);
  else if (command === "hide-ledger") await hide(env, "backup");
  else if (command === "overwrite-vault") await overwriteVault(env);
  else throw new Error("usage: drill-storage.ts setup|attack|overwrite-vault|hide-ledger");
} catch (error) {
  console.error(`drill storage: ${(error as Error).message}`);
  process.exitCode = 1;
}
