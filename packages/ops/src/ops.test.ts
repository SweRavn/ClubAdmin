// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { FILE_EXPIRY_RULES } from "@laganda/server-kit/object-storage";
import { describe, expect, it } from "vitest";

import { judgeAuditStream } from "./audit-stream.ts";
import { backupFor, parseBackupInfo } from "./backup-info.ts";
import {
  checkObjectLock,
  judgeObjectLock,
  lockedBucket,
  objectLockExitCode,
  parseObjectLock,
  parseVersioning,
} from "./object-lock.ts";
import { contactList, parseCounts } from "./vault.ts";
import { formatChecks, judgeLedgerExport, mergeLedgers } from "./verify.ts";

const info = JSON.stringify([
  {
    name: "laganda",
    backup: [
      {
        label: "20261022-091516F_20261023-020001D",
        type: "diff",
        timestamp: { start: 1792720801, stop: 1792720810 },
      },
      {
        label: "20261022-091516F",
        type: "full",
        timestamp: { start: 1792660516, stop: 1792660522 },
      },
    ],
  },
]);

describe("backup info", () => {
  it("picks the latest backup, or the latest finished before a point in time", () => {
    const entries = parseBackupInfo(info);
    expect(backupFor(entries)?.label).toBe("20261022-091516F_20261023-020001D");
    expect(backupFor(entries, new Date(1792700000 * 1000))?.label).toBe("20261022-091516F");
    expect(backupFor(entries, new Date(1792660000 * 1000))).toBeNull();
    expect(parseBackupInfo("[]")).toEqual([]);
  });
});

describe("object lock", () => {
  const compliant = `<ObjectLockConfiguration><ObjectLockEnabled>Enabled</ObjectLockEnabled>
    <Rule><DefaultRetention><Mode>COMPLIANCE</Mode><Days>40</Days></DefaultRetention></Rule></ObjectLockConfiguration>`;

  it("parses the configuration and versioning", () => {
    expect(parseObjectLock(compliant)).toEqual({ enabled: true, mode: "COMPLIANCE", days: 40 });
    expect(
      parseObjectLock(
        "<ObjectLockConfiguration><ObjectLockEnabled>Enabled</ObjectLockEnabled><Rule><DefaultRetention><Mode>GOVERNANCE</Mode><Years>1</Years></DefaultRetention></Rule></ObjectLockConfiguration>",
      ),
    ).toEqual({ enabled: true, mode: "GOVERNANCE", days: 365 });
    expect(
      parseVersioning(
        "<VersioningConfiguration><Status>Enabled</Status></VersioningConfiguration>",
      ),
    ).toBe(true);
    expect(parseVersioning("<VersioningConfiguration/>")).toBe(false);
  });

  it("accepts only compliance mode covering the retention, with versioning", () => {
    expect(judgeObjectLock(parseObjectLock(compliant), true, 35).status).toBe("active");
    expect(judgeObjectLock(parseObjectLock(compliant), true, 60)).toMatchObject({
      status: "insufficient",
      detail: expect.stringContaining("less than the 60 days") as unknown,
    });
    expect(
      judgeObjectLock(parseObjectLock(compliant.replace("COMPLIANCE", "GOVERNANCE")), true, 35)
        .status,
    ).toBe("insufficient");
    expect(judgeObjectLock(parseObjectLock(compliant), false, 35).detail).toContain(
      "versioning is off",
    );
    expect(judgeObjectLock(null, false, 35).status).toBe("inactive");
  });
});

describe("the locked buckets (S.1 part C)", () => {
  const env = new Map([
    ["BACKUP_S3_ENDPOINT", "s3.backup.example"],
    ["BACKUP_S3_BUCKET", "backups"],
    ["BACKUP_S3_REGION", "eu"],
    ["BACKUP_S3_ACCESS_KEY_ID", "b"],
    ["BACKUP_S3_SECRET_ACCESS_KEY", "b"],
    ["FILES_REPLICA_S3_ENDPOINT", "https://s3.replica.example"],
    ["FILES_REPLICA_S3_BUCKET", "replica"],
    ["FILES_REPLICA_S3_REGION", "eu"],
    ["FILES_REPLICA_S3_ACCESS_KEY_ID", "r"],
    ["FILES_REPLICA_S3_SECRET_ACCESS_KEY", "r"],
    ["AUDIT_STREAM_S3_ENDPOINT", "https://s3.backup.example"],
    ["AUDIT_STREAM_S3_BUCKET", "audit"],
    ["AUDIT_STREAM_S3_REGION", "eu"],
    ["AUDIT_STREAM_S3_ACCESS_KEY_ID", "a"],
    ["AUDIT_STREAM_S3_SECRET_ACCESS_KEY", "a"],
  ]);
  /** A storage whose buckets are locked in compliance mode for so many days. */
  const locked = (days: number) => (_env: unknown, _bucket: unknown, query: string) =>
    Promise.resolve({
      status: 200,
      body:
        query === "versioning"
          ? "<VersioningConfiguration><Status>Enabled</Status></VersioningConfiguration>"
          : `<ObjectLockConfiguration><ObjectLockEnabled>Enabled</ObjectLockEnabled><Rule><DefaultRetention><Mode>COMPLIANCE</Mode><Days>${days}</Days></DefaultRetention></Rule></ObjectLockConfiguration>`,
    });
  const answer = (status: number, body: string) => () => Promise.resolve({ status, body });

  it("checks each bucket at its own address against its own period", () => {
    expect(lockedBucket(env, "backup")).toMatchObject({ retentionDays: 35 });
    expect(lockedBucket(env, "backup")?.url.href).toBe("https://backups.s3.backup.example/");
    expect(lockedBucket(env, "replica")).toMatchObject({ retentionDays: 35, accessKeyId: "r" });
    expect(lockedBucket(env, "replica")?.url.href).toBe("https://s3.replica.example/replica");
    // As long as the audit log: two years.
    expect(lockedBucket(env, "audit-stream")).toMatchObject({ retentionDays: 730 });
    const own = new Map(env).set("OPS_FILES_REPLICA_S3_ENDPOINT", "http://127.0.0.1:3900");
    expect(lockedBucket(own, "replica")?.url.href).toBe("http://127.0.0.1:3900/replica");
  });

  it("checks the vault, when there is one, against the retention and a month", () => {
    expect(lockedBucket(env, "vault")).toBeNull();
    const own = new Map([
      ...env,
      ["BACKUP_VAULT_S3_ENDPOINT", "s3.vault.example"],
      ["BACKUP_VAULT_S3_BUCKET", "vault"],
      ["BACKUP_VAULT_S3_REGION", "eu"],
      ["BACKUP_VAULT_S3_ACCESS_KEY_ID", "v"],
      ["BACKUP_VAULT_S3_SECRET_ACCESS_KEY", "v"],
    ]);
    expect(lockedBucket(own, "vault")).toMatchObject({ retentionDays: 66, accessKeyId: "v" });
    expect(lockedBucket(own, "vault")?.url.href).toBe("https://vault.s3.vault.example/");
    own.set("BACKUP_VAULT_S3_URI_STYLE", "path");
    expect(lockedBucket(own, "vault")?.url.href).toBe("https://s3.vault.example/vault");
  });

  it("says plainly that there is no contact list without a vault or a key", async () => {
    const identity = fileURLToPath(import.meta.url);
    await expect(contactList(env, { identity })).rejects.toThrow("there is no vault");
    await expect(contactList(env, { identity: "/no/such/key" })).rejects.toThrow("no file");
  });

  it("reads the row counts of a run in the vault", () => {
    expect(
      parseCounts('{"startedAt":"2026-12-23T03:40:00+00:00","rowCounts":{"people":3}}'),
    ).toEqual({
      label: null,
      startedAt: new Date("2026-12-23T03:40:00Z"),
      rowCounts: { people: 3 },
    });
  });

  it("passes a locked replica and fails an unlocked one", async () => {
    const good = await checkObjectLock(env, "replica", locked(35));
    expect(good.status).toBe("active");
    const bad = await checkObjectLock(
      env,
      "replica",
      answer(404, "<Error><Code>ObjectLockConfigurationNotFoundError</Code></Error>"),
    );
    expect(bad.status).toBe("inactive");
    expect(objectLockExitCode([good, good, good])).toBe(0);
    expect(objectLockExitCode([good, bad, good])).toBe(2);
    expect((await checkObjectLock(env, "audit-stream", locked(35))).status).toBe("insufficient");
  });

  it("reports storage without object lock, a missing bucket and no configuration", async () => {
    expect(
      (await checkObjectLock(env, "replica", answer(501, "<Code>NotImplemented</Code>"))).status,
    ).toBe("not-available");
    const gone = await checkObjectLock(env, "replica", answer(404, "<Code>NoSuchBucket</Code>"));
    expect(gone.status).toBe("error");
    expect(objectLockExitCode([gone])).toBe(1);
    const without = new Map(env);
    without.delete("AUDIT_STREAM_S3_ENDPOINT");
    const none = await checkObjectLock(without, "audit-stream", locked(730));
    expect(none.status).toBe("not-configured");
    expect(objectLockExitCode([none])).toBe(2);
  });
});

describe("restore verification", () => {
  it("fails without a ledger export as new as the newest backup (#21)", () => {
    const backup = new Date("2026-12-22T02:00:00Z");
    const judge = (writtenAt: Date | null, error?: string) =>
      judgeLedgerExport({ entries: 2, writtenAt, ...(error ? { error } : {}) }, backup).status;
    expect(judge(new Date("2026-12-22T02:00:10Z"))).toBe("passed");
    // The provider's clock a little behind.
    expect(judge(new Date("2026-12-22T01:58:00Z"))).toBe("passed");
    expect(judge(new Date("2026-12-22T01:17:00Z"))).toBe("failed");
    expect(judge(null)).toBe("failed");
    expect(judge(new Date("2026-12-22T02:00:10Z"), "AccessDenied")).toBe("failed");
  });

  it("fails on any gap in the audit stream and names lost and pending events", () => {
    const clean = {
      ...{ matched: 10, missingFromStream: [], missingFromDatabase: [], changed: [] },
      ...{ lostInRestores: 0, pending: 0 },
    };
    expect(judgeAuditStream(clean, 40)).toMatchObject({ status: "passed" });
    expect(judgeAuditStream({ ...clean, pending: 3, lostInRestores: 2 }, 40)).toMatchObject({
      status: "passed",
      detail:
        "10 events in both over 40 days; 3 not streamed yet; 2 only in the stream since a recorded restore",
    });
    for (const gap of [
      { missingFromStream: ["a"] },
      { missingFromDatabase: ["b"] },
      { changed: ["c"] },
    ]) {
      expect(judgeAuditStream({ ...clean, ...gap }, 40).status).toBe("failed");
    }
  });

  it("merges ledgers by person, keeping the first entry", () => {
    const merged = mergeLedgers(
      [{ person_id: "b", erased_at: "2026-02-01T00:00:00Z", reason: "export" }],
      [
        { person_id: "a", erased_at: "2026-01-01T00:00:00Z", reason: "production" },
        { person_id: "b", erased_at: "2026-02-01T00:00:00Z", reason: "production" },
      ],
    );
    expect(merged.map((e) => [e.person_id, e.reason])).toEqual([
      ["a", "production"],
      ["b", "export"],
    ]);
  });

  it("keeps erasures and anonymisations of the same person apart (P1.12)", () => {
    const anonymized = (club: string) => ({
      kind: "anonymization" as const,
      person_id: "b",
      club_id: club,
      scope: "profile_views",
      erased_at: "2026-03-01T00:00:00Z",
      reason: "profile_views",
    });
    const merged = mergeLedgers(
      [{ person_id: "b", erased_at: "2026-02-01T00:00:00Z", reason: "export" }, anonymized("x")],
      [anonymized("x"), anonymized("y")],
    );
    expect(merged.map((e) => [e.kind ?? "deletion", e.club_id ?? null])).toEqual([
      ["deletion", null],
      ["anonymization", "x"],
      ["anonymization", "y"],
    ]);
  });

  it("formats one line per check", () => {
    expect(
      formatChecks([
        { name: "migrations", status: "passed", detail: "6 applied" },
        { name: "object-lock", status: "warning", detail: "not available" },
      ]),
    ).toBe("✔ migrations   passed: 6 applied\n! object-lock  warning: not available");
  });
});

describe("file replication", () => {
  it("leaves out every file the application deletes within days", () => {
    const script = readFileSync(
      new URL("../../../infra/backup/bin/laganda-backup", import.meta.url),
      "utf8",
    );
    const excluded = /^TEMPORARY_FILES="([^"]*)"/m.exec(script)?.[1]?.split(" ").sort();
    expect(excluded).toEqual(
      FILE_EXPIRY_RULES.filter((r) => r.days < 35)
        .map((r) => r.prefix)
        .sort(),
    );
  });
});
