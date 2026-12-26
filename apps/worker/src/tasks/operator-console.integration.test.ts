// SPDX-License-Identifier: AGPL-3.0-only
// The console's numbers (P3.26 part B): counted per club without a name, the
// state of the system in one row, each scheduled job's last run, and the
// operators' record deleted with the audit log's age.
import { refreshConsoleNumbers } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { uuidv7 } from "@laganda/shared";
import type { JobHelpers } from "graphile-worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  consoleNumbersTask,
  jobRunRecorder,
  registerWorker,
  schedules,
  secondsBetween,
  writeSystemStatus,
} from "./operator-console.ts";

let t: TestDatabase;
const club = uuidv7();
const person = uuidv7();
const METRICS = {
  vacuumBacklog: 0.5,
  transactionIdAge: 1000,
  statementsSlower: 0,
  statementsMorePages: 1,
};
const CRONTAB = "*/5 * * * * often:job ?max=1\n17 3 * * * daily:job ?fill=2d";

beforeAll(async () => {
  t = await createTestDatabase();
  // Without triggers: a club is never left without a manager on purpose.
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     INSERT INTO clubs (id, name, slug, country, currency, time_zone, default_locale)
     VALUES ('${club}', 'Test IF', 't-${club}', 'SE', 'SEK', 'Europe/Stockholm', 'sv');
     COMMIT`,
  );
  await t.query(
    "admin",
    "INSERT INTO people (id, given_name, family_name) VALUES ($1, 'Anna', 'Test')",
    [person],
  );
  await t.query(
    "admin",
    `INSERT INTO club_memberships (club_id, person_id, status, membership_type)
     VALUES ($1, $2, 'active', 'active')`,
    [club, person],
  );
});
afterAll(() => t?.drop());

const status = async () => (await t.query("admin", "SELECT * FROM ops.system_status")).rows;

describe("the console's numbers", () => {
  it("counts each club, and forgets a club that is gone", async () => {
    await t.query(
      "admin",
      `INSERT INTO ops.club_stats (club_id, measured_at, members, managers, storage_bytes)
       VALUES ($1, now(), 1, 1, 1)`,
      [uuidv7()],
    );
    expect(await refreshConsoleNumbers(t.db)).toEqual({ clubs: 1 });
    const { rows } = await t.query(
      "admin",
      "SELECT club_id, members, managers, storage_bytes::int FROM ops.club_stats",
    );
    expect(rows).toEqual([{ club_id: club, members: 1, managers: 0, storage_bytes: 0 }]);
  });

  it("writes one row for the system, without billing's numbers when billing is off", async () => {
    await writeSystemStatus(t.db, METRICS, false);
    await writeSystemStatus(t.db, METRICS, false);
    expect(await status()).toMatchObject([
      {
        statements_more_pages: 1,
        clubs_without_manager: 1,
        failed_jobs: 0,
        invoices_overdue: null,
        payments_failed: null,
      },
    ]);
    await writeSystemStatus(t.db, METRICS, true);
    expect(await status()).toMatchObject([{ invoices_overdue: 0, payments_failed: 0 }]);
  });

  it("deletes what operators did when the audit log would have", async () => {
    await t.query(
      "admin",
      `INSERT INTO ops.operator_actions (operator_person_id, action, resource_type, created_at)
       VALUES ($1, 'job.dropped', 'job', now() - interval '25 months'),
              ($1, 'job.retried', 'job', now() - interval '23 months')`,
      [person],
    );
    const helpers = { logger: { info: () => undefined } } as unknown as JobHelpers;
    await consoleNumbersTask(t.db, 24)({}, helpers);
    const { rows } = await t.query("admin", "SELECT action FROM ops.operator_actions");
    expect(rows).toEqual([{ action: "job.retried" }]);
  });
});

describe("the scheduled jobs", () => {
  it("knows how often each runs", () => {
    expect([...schedules(CRONTAB)]).toEqual([
      ["often:job", "*/5 * * * *"],
      ["daily:job", "17 3 * * *"],
    ]);
    expect(
      ["* * * * *", "*/5 * * * *", "7 * * * *", "17 3 * * *", "29 3 2 1 *"].map(secondsBetween),
    ).toEqual([60, 300, 3600, 86_400, 366 * 86_400]);
  });

  it("records the last run, counts failures in a row, and forgets a job that is gone", async () => {
    await registerWorker(t.db, "1.2.3", "* * * * * old:job");
    await registerWorker(t.db, "1.2.3", CRONTAB);
    const errors: unknown[] = [];
    const record = jobRunRecorder(t.db, CRONTAB, (e) => errors.push(e));
    await record("daily:job", false, 12.4);
    await record("daily:job", false, 12.4);
    await record("often:job", true, 5);
    await record("noop", true, 5);
    const { rows } = await t.query(
      "admin",
      `SELECT task, last_ok, last_ms, failures, last_success_at IS NOT NULL AS succeeded
       FROM ops.job_runs ORDER BY task`,
    );
    expect(errors).toEqual([]);
    expect(rows).toEqual([
      { task: "daily:job", last_ok: false, last_ms: 12, failures: 2, succeeded: false },
      { task: "often:job", last_ok: true, last_ms: 5, failures: 0, succeeded: true },
    ]);
    await record("daily:job", true, 3);
    const { rows: after } = await t.query(
      "admin",
      "SELECT last_ok, failures FROM ops.job_runs WHERE task = 'daily:job'",
    );
    expect(after).toEqual([{ last_ok: true, failures: 0 }]);
  });
});
