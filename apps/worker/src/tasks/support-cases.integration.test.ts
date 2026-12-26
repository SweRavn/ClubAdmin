// SPDX-License-Identifier: AGPL-3.0-only
// Support cases (P3.26 part D): closed after a month without an answer,
// deleted two years later with everything in them; and who hears of a new
// message, without a word of what it says.
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { uuidv7 } from "@laganda/shared";
import type { JobHelpers } from "graphile-worker";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { notificationsHandler } from "../notifications/handler.ts";
import { supportCasesRetentionTask } from "./support-cases.ts";

let t: TestDatabase;
const club = uuidv7();
const [author, colleague, selma, other, clubsOnly] = Array.from({ length: 5 }, () => uuidv7()) as [
  string,
  string,
  string,
  string,
  string,
];

beforeAll(async () => {
  t = await createTestDatabase();
  for (const person of [author, colleague, selma, other, clubsOnly]) {
    await t.query(
      "admin",
      "INSERT INTO people (id, given_name, family_name, birth_date) VALUES ($1, 'Test', 'Person', '1980-01-01')",
      [person],
    );
    await t.query(
      "admin",
      "INSERT INTO accounts (person_id, email, email_verified_at, locale) VALUES ($1, $2, now(), 'sv')",
      [person, `p-${person.slice(-12)}@example.test`],
    );
  }
  // One transaction: a club has a manager from the start.
  const client = await t.connect("admin");
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
       VALUES ($1, 'Test IF', $2, 'SE', 'sv', 'Europe/Stockholm', 'SEK')`,
      [club, `t-${club.slice(-12)}`],
    );
    await client.query(
      `INSERT INTO club_role_assignments (club_id, person_id, role)
       SELECT $1, unnest($2::uuid[]), 'club_manager'`,
      [club, [author, colleague]],
    );
    await client.query("COMMIT");
  } finally {
    await client.end();
  }
  for (const [person, capability] of [
    [selma, "support"],
    [other, "support"],
    [clubsOnly, "clubs"],
  ]) {
    await t.query("admin", "INSERT INTO platform_operators (person_id) VALUES ($1)", [person]);
    await t.query(
      "admin",
      "INSERT INTO platform_operator_capabilities (person_id, capability) VALUES ($1, $2)",
      [person, capability],
    );
  }
});
afterAll(async () => {
  await t?.drop();
});

async function insertCase(over: {
  status: "open" | "waiting" | "closed";
  since: string;
  handledBy?: string;
}): Promise<string> {
  const id = uuidv7();
  await t.query(
    "admin",
    `INSERT INTO support_cases (id, club_id, created_by_person_id, app_version, status, status_since,
       closed_at, handled_by_person_id, first_handled_by_person_id)
     VALUES ($1, $2, $3, 'test', $4, now() - $5::interval,
       CASE WHEN $4 = 'closed' THEN now() - $5::interval END, $6, $6)`,
    [id, club, author, over.status, over.since, over.handledBy ?? null],
  );
  await t.query(
    "admin",
    `INSERT INTO support_case_messages (club_id, case_id, from_support, body_sealed)
     VALUES ($1, $2, false, 'sealed')`,
    [club, id],
  );
  await t.query(
    "admin",
    "INSERT INTO support_case_notes (case_id, body_sealed) VALUES ($1, 'sealed')",
    [id],
  );
  await t.query(
    "admin",
    `INSERT INTO support_access_grants (club_id, case_id, granted_by_person_id, created_at, expires_at)
     VALUES ($1, $2, $3, now() - interval '3 days', now() - interval '2 days')`,
    [club, id, author],
  );
  return id;
}

describe("the nightly job", () => {
  it("closes what waits for a month, deletes what closed two years ago, and nothing else", async () => {
    const quiet = await insertCase({ status: "waiting", since: "31 days" });
    const recent = await insertCase({ status: "waiting", since: "29 days" });
    // The support's own delay never closes a case.
    const unanswered = await insertCase({ status: "open", since: "90 days" });
    const old = await insertCase({ status: "closed", since: "25 months" });
    const kept = await insertCase({ status: "closed", since: "23 months" });
    await t.query(
      "admin",
      `INSERT INTO support_access_grants (club_id, operator_person_id, granted_by_person_id, reason,
         created_at, expires_at)
       VALUES ($1, $2, $3, 'before cases', now() - interval '26 months', now() - interval '25 months'),
         ($1, $2, $3, 'before cases', now() - interval '3 months', now() - interval '2 months')`,
      [club, selma, author],
    );
    const said: unknown[] = [];
    const helpers = {
      logger: { info: (message: string, meta: unknown) => said.push([message, meta]) },
    } as unknown as JobHelpers;
    const run = supportCasesRetentionTask(t.db);
    await run({}, helpers);
    await run({}, helpers);
    expect(said).toEqual([["support cases tidied", { closed: 1, deleted: 2 }]]);
    const { rows } = await t.query<{ id: string; status: string }>(
      "admin",
      "SELECT id, status FROM support_cases",
    );
    expect(new Map(rows.map((r) => [r.id, r.status]))).toEqual(
      new Map([
        [quiet, "closed"],
        [recent, "waiting"],
        [unanswered, "open"],
        [kept, "closed"],
      ]),
    );
    for (const table of ["support_case_messages", "support_case_notes", "support_access_grants"]) {
      const left = await t.query("admin", `SELECT 1 FROM ${table} WHERE case_id = $1`, [old]);
      expect(left.rows, table).toEqual([]);
    }
    const { rows: grants } = await t.query(
      "admin",
      "SELECT 1 FROM support_access_grants WHERE case_id IS NULL",
    );
    expect(grants).toHaveLength(1);
    const { rows: events } = await t.query(
      "admin",
      "SELECT action, club_id FROM audit.events WHERE resource_id = $1",
      [quiet],
    );
    expect(events).toEqual([{ action: "support.case.closed", club_id: club }]);
  });
});

describe("notices", () => {
  const handler = notificationsHandler({
    channels: { email: true, push: false },
    mail: { webUrl: "https://laganda.test", invitationTokenKey: undefined },
  });
  async function toldOf(caseId: string, to: "support" | "club") {
    const ref = uuidv7();
    const event = {
      id: uuidv7(),
      type: "support.case.changed",
      payload: { clubId: club, caseId, ref, to },
      idempotencyKey: ref,
    };
    // Twice, as a redelivered event: one notice each.
    for (let i = 0; i < 2; i += 1) {
      await t.db.withSystem("test", {}, (tx) => handler.handle(event as never, tx));
    }
    const { rows } = await t.query<{
      recipient_person_id: string;
      club_id: string | null;
      type: string;
      params: unknown;
    }>(
      "admin",
      "SELECT recipient_person_id, club_id, type, params FROM notifications WHERE dedupe_key = $1",
      [`support.case:${ref}`],
    );
    expect(rows.every((r) => JSON.stringify(r.params) === "{}")).toBe(true);
    expect(new Set(rows.map((r) => r.club_id))).toEqual(new Set([to === "club" ? club : null]));
    return rows.map((r) => r.recipient_person_id).sort();
  }

  it("go to whoever handles the case, or to everybody with support until someone does", async () => {
    const free = await insertCase({ status: "open", since: "1 day" });
    expect(await toldOf(free, "support")).toEqual([selma, other].sort());
    const taken = await insertCase({ status: "open", since: "1 day", handledBy: selma });
    expect(await toldOf(taken, "support")).toEqual([selma]);
    await t.query(
      "admin",
      "UPDATE platform_operator_capabilities SET valid_to = now() WHERE person_id = $1",
      [selma],
    );
    expect(await toldOf(taken, "support")).toEqual([other]);
  });

  it("go to the one who wrote, or to the others once they may no longer read it", async () => {
    const id = await insertCase({ status: "waiting", since: "1 day", handledBy: other });
    expect(await toldOf(id, "club")).toEqual([author]);
    await t.query("admin", "UPDATE support_cases SET created_by_person_id = NULL WHERE id = $1", [
      id,
    ]);
    expect(await toldOf(id, "club")).toEqual([author, colleague].sort());
  });
});
