// SPDX-License-Identifier: AGPL-3.0-only
// `pnpm ops:verify-vault` (ADR 0074, docs/operations/backup-restore.md, "The
// vault"): reads a run back with the private key, restores its dumps into a
// temporary PostgreSQL container, checks them and replays the deletion
// ledger. It needs nothing from the server, so it is also the rehearsal for
// losing it.

import { existsSync } from "node:fs";
import { resolve } from "node:path";

import {
  type BackupSnapshot,
  checkRestoredDatabase,
  type LedgerEntry,
  type VerificationCheck,
} from "@laganda/db/admin";

import { backupImage, capture, dockerNetwork, run } from "./docker.ts";
import { backupEnvFile, type OpsEnv } from "./env.ts";
import type { VerifyResult } from "./verify.ts";

export interface VerifyVaultOptions {
  /** The file with the age private key. */
  identity: string;
  /** The newest complete run when omitted. */
  run?: string;
  /** Read the bucket as it was then: for a run somebody has written over. */
  asOf?: string;
  /** How many of the run's files to read: a number, "all" or "none". */
  files: string;
  keep?: boolean;
  log?: (message: string) => void;
}

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const lastLines = (text: string) => text.trim().split("\n").slice(-3).join(" ");

export function parseCounts(json: string): BackupSnapshot {
  const { startedAt, rowCounts } = JSON.parse(json) as {
    startedAt: string;
    rowCounts: Record<string, number>;
  };
  return { label: null, startedAt: new Date(startedAt), rowCounts };
}

/**
 * `pnpm ops:contact-list` (ADR 0084, docs/operations/incident.md): the club
 * managers' names, email addresses and phone numbers from the vault, as CSV on
 * standard output and in no file. Only on a machine with the private key.
 */
export async function contactList(
  env: OpsEnv,
  options: Pick<VerifyVaultOptions, "identity" | "run">,
): Promise<number> {
  const identity = resolve(options.identity);
  if (!existsSync(identity)) throw new Error(`no file ${identity}`);
  if (!env.get("BACKUP_VAULT_S3_BUCKET")) {
    throw new Error(
      'there is no vault (BACKUP_VAULT_* is not set), so no contact list is written: infra/backup/README.md, "The vault"',
    );
  }
  const settings = backupEnvFile(env, { BACKUP_VAULT_IDENTITY_FILE: "/identity" });
  try {
    const network = dockerNetwork(env);
    return await run("docker", [
      ...["run", "--rm", "--env-file", settings.path],
      ...(network ? ["--network", network] : []),
      ...["--volume", `${identity}:/identity:ro`],
      ...[backupImage(env), "laganda-vault", "contacts", options.run ?? "latest"],
    ]);
  } finally {
    settings.remove();
  }
}

export async function verifyVault(env: OpsEnv, options: VerifyVaultOptions): Promise<VerifyResult> {
  const log = options.log ?? (() => undefined);
  const started = Date.now();
  const id = `laganda-vault-${started.toString(36)}`;
  const checks: VerificationCheck[] = [];
  let label: string | null = null;
  const identity = resolve(options.identity);
  if (!existsSync(identity)) throw new Error(`no file ${identity}`);

  const docker = (args: readonly string[], what: string, input?: string) => {
    const result = capture("docker", args, input);
    if (result.status !== 0) throw new Error(`${what}: ${lastLines(result.stderr)}`);
    return result.stdout;
  };
  const psql = (database: string, ...args: string[]) =>
    capture("docker", ["exec", id, "psql", "-X", "-U", "postgres", "-d", database, ...args]);
  const settings = backupEnvFile(env, { BACKUP_VAULT_IDENTITY_FILE: "/identity" });
  try {
    docker(["volume", "create", id], "docker volume create");
    const network = dockerNetwork(env);
    log(`Reading ${options.run ?? "the newest run"} from the vault…`);
    label = docker(
      [
        ...["run", "--rm", "--env-file", settings.path],
        ...(network ? ["--network", network] : []),
        ...["--volume", `${id}:/vault`, "--volume", `${identity}:/identity:ro`],
        ...[backupImage(env), "laganda-vault", "fetch", options.run ?? "latest", "/vault/run"],
        ...["--files", options.files, ...(options.asOf ? ["--as-of", options.asOf] : [])],
      ],
      "reading the vault failed",
    ).trim();
    checks.push({ name: "decrypt", status: "passed", detail: "every part has its checksum" });

    // An empty server of its own; trust: only this machine reaches it.
    docker(
      [
        ...["run", "--detach", "--name", id, "--volume", `${id}:/vault`],
        ...["--env", "POSTGRES_HOST_AUTH_METHOD=trust", "--env", "PGDATA=/tmp/pgdata"],
        ...["--publish", "127.0.0.1::5432", backupImage(env), "postgres"],
        ...["-c", "shared_preload_libraries=pg_stat_statements", "-c", "fsync=off"],
      ],
      "could not start PostgreSQL",
    );
    const deadline = Date.now() + 120_000;
    // Over TCP: the image's first start listens on the socket only.
    while (capture("docker", ["exec", id, "pg_isready", "-q", "-h", "127.0.0.1"]).status !== 0) {
      if (Date.now() > deadline) throw new Error("PostgreSQL did not start");
      await sleep(500);
    }
    // The bootstrap role is there already: its line fails, the others do not.
    psql("postgres", "-q", "-f", "/vault/run/roles.sql");
    const names = docker(["exec", id, "ls", "/vault/run"], "listing the run")
      .split("\n")
      .filter((name) => name.endsWith(".dump"));
    for (const name of names) {
      log(`Restoring ${name}…`);
      docker(
        [
          ...["exec", id, "pg_restore", "-U", "postgres", "-d", "postgres", "--create"],
          ...["--exit-on-error", `/vault/run/${name}`],
        ],
        `restoring ${name} failed`,
      );
    }
    checks.push({ name: "restore", status: "passed", detail: names.join(", ") });

    const read = (name: string) => docker(["exec", id, "cat", `/vault/run/${name}`], name);
    const port = docker(["port", id, "5432/tcp"], "docker port")
      .trim()
      .split("\n")[0]!
      .split(":")
      .at(-1);
    const database = env.get("POSTGRES_DB") ?? "laganda";
    const restored = await checkRestoredDatabase(
      `postgresql://postgres@127.0.0.1:${port}/${database}`,
      {
        snapshot: parseCounts(read("counts.json")),
        externalLedger: JSON.parse(read("ledger.json")) as LedgerEntry[],
      },
    );
    checks.push(...restored.checks);

    const zitadel = psql("zitadel", "-Atc", "SELECT count(*) FROM projections.users14");
    if (names.includes("zitadel.dump")) {
      checks.push(
        zitadel.status === 0
          ? { name: "logins", status: "passed", detail: `${zitadel.stdout.trim()} accounts` }
          : { name: "logins", status: "warning", detail: "the accounts could not be counted" },
      );
    }
    const files = capture("docker", [
      ...["exec", id, "sh", "-c"],
      "cd /vault/run && [ -f files.tsv ] && wc -l <files.tsv && find files -type f 2>/dev/null | wc -l",
    ]);
    const [all, some] = files.stdout.trim().split(/\s+/);
    checks.push(
      files.status === 0
        ? { name: "files", status: "passed", detail: `${some} of ${all} files read back` }
        : { name: "files", status: "skipped", detail: "the run has no files" },
    );
  } catch (error) {
    checks.push({ name: "vault", status: "failed", detail: (error as Error).message });
  } finally {
    settings.remove();
    if (options.keep) {
      log(`Kept container and volume ${id} (docker rm -f ${id} && docker volume rm ${id}).`);
    } else {
      capture("docker", ["rm", "--force", "--volumes", id]);
      capture("docker", ["volume", "rm", "--force", id]);
    }
  }
  return {
    ok: !checks.some((c) => c.status === "failed"),
    checks,
    label,
    durationMs: Date.now() - started,
  };
}
