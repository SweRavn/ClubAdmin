// SPDX-License-Identifier: AGPL-3.0-only
// Questions about personal data in the worker (P3.31, ADR 0091): who is told
// what (never the content, a name or an address), the reminders around the
// last day, the answer by email to somebody without an account, and what
// closes and goes by itself.

import { outbox } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { sealOutgoingEmail } from "@laganda/server-kit/notifications";
import { uuidv7 } from "@laganda/shared";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { mailHandler, memoryMailProvider } from "../mail.ts";
import { notificationsHandler } from "../notifications/handler.ts";
import { runPrivacyCases } from "./privacy-cases.ts";

const TOKEN_KEY = "notification-token-key-for-tests-0123456789";
let t: TestDatabase;
const club = uuidv7();
const [manager, contact, asker, parent, child] = [uuidv7(), uuidv7(), uuidv7(), uuidv7(), uuidv7()];

const admin = async <T extends Record<string, unknown>>(
  statement: string,
  params: unknown[] = [],
) => (await t.query<T>("admin", statement, params)).rows;

beforeAll(async () => {
  t = await createTestDatabase();
  for (const id of [manager, contact, asker, parent, child]) {
    await admin("INSERT INTO people (id, given_name, family_name) VALUES ($1, 'Secret', 'Name')", [
      id,
    ]);
    if (id === child) continue;
    await admin(
      "INSERT INTO accounts (person_id, email, email_verified_at) VALUES ($1, $2, now())",
      [id, `${id}@example.test`],
    );
  }
  // In one transaction: a club always has a manager.
  const c = await t.connect("admin");
  try {
    await c.query("BEGIN");
    await c.query(
      `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
       VALUES ($1, 'Frågor IF', $2, 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK')`,
      [club, `questions-${club.slice(-8)}`],
    );
    await c.query(
      `INSERT INTO club_role_assignments (club_id, person_id, role)
       VALUES ($1, $2, 'club_manager'), ($1, $3, 'data_protection_contact')`,
      [club, manager, contact],
    );
    await c.query("COMMIT");
  } finally {
    await c.end();
  }
  await admin(
    `INSERT INTO guardianships (guardian_person_id, ward_person_id, kind, rights, status)
     VALUES ($1, $2, 'parent', '{act_on_behalf}', 'active')`,
    [parent, child],
  );
}, 120_000);
afterAll(async () => {
  await t?.drop();
});
beforeEach(async () => {
  await admin("DELETE FROM privacy_cases");
  await admin("DELETE FROM notifications");
  await admin("UPDATE outbox.events SET status = 'done'");
});

async function newCase(
  values: {
    asker?: string | null;
    subject?: string;
    due?: string;
    state?: string;
    handledBy?: string;
    answered?: string;
    closed?: string;
  } = {},
): Promise<string> {
  const outside = values.asker === null;
  const who = values.asker ?? asker;
  const [row] = await admin<{ id: string }>(
    `INSERT INTO privacy_cases (club_id, kind, asker_kind, asked_by_person_id, subject_person_id,
       address_sealed, locale, handled_by, state, outcome, due_at, answered_at, closed_at)
     VALUES ($1, 'question', $2, $3, $4, $5, $6, $7, $8, $9, now() + $10::interval,
       now() - $11::interval, now() - $12::interval) RETURNING id`,
    [
      club,
      outside ? "outsider" : "person",
      outside ? null : who,
      outside ? null : (values.subject ?? who),
      outside ? "sealed" : null,
      outside ? "sv" : null,
      values.handledBy ?? "contact",
      values.state ?? "waiting",
      values.state === "closed" ? "done" : null,
      values.due ?? "30 days",
      values.answered ?? null,
      values.closed ?? null,
    ],
  );
  return row!.id;
}

const notices = notificationsHandler({
  channels: { push: false, email: false },
  mail: { webUrl: "https://laganda.test", invitationTokenKey: undefined },
});
/** Runs a handler for what waits, twice as a retry would. */
async function dispatch(handler = notices) {
  const events = await admin<{ id: string }>(
    "SELECT id FROM outbox.events WHERE status <> 'done' ORDER BY created_at, id",
  );
  for (const { id } of events) await outbox.dispatch(t.db, id, [handler]);
}
const publish = (type: never, payload: Record<string, string>) =>
  t.db.withSystem("test", { clubId: club }, (tx) => outbox.publish(tx, type, payload as never));
const told = () =>
  admin<{ who: string; type: string; subject: string }>(
    `SELECT recipient_person_id AS who, type, subject_type AS subject FROM notifications
     ORDER BY type, subject_type`,
  );

describe("notices", () => {
  it("a question goes to the contact, an answer to the asker, with IDs only", async () => {
    const caseId = await newCase();
    await publish("privacy_case.received" as never, { clubId: club, caseId });
    await publish("privacy_case.answered" as never, {
      clubId: club,
      caseId,
      messageId: uuidv7(),
    });
    await dispatch();
    expect(await told()).toEqual([
      { who: asker, type: "privacy_case.answered", subject: "my_privacy_case" },
      { who: contact, type: "privacy_case.received", subject: "privacy_case" },
    ]);
    const rows = await admin("SELECT to_jsonb(n)::text AS row FROM notifications n");
    expect(JSON.stringify(rows)).not.toMatch(/Secret|example\.test|sealed/);
  });

  it("one about the contact goes to the managers, not to the contact", async () => {
    const caseId = await newCase({ handledBy: "managers" });
    await publish("privacy_case.received" as never, { clubId: club, caseId });
    await dispatch();
    expect(await told()).toEqual([
      { who: manager, type: "privacy_case.received", subject: "privacy_case" },
    ]);
  });

  it("many questions from outside are one notice an hour", async () => {
    for (let i = 0; i < 5; i += 1) {
      const caseId = await newCase({ asker: null });
      await publish("privacy_case.received" as never, { clubId: club, caseId });
    }
    await dispatch();
    expect((await told()).length).toBeLessThanOrEqual(2);
  });

  it("a guardian who is one no longer is not told of the answer", async () => {
    const caseId = await newCase({ asker: parent, subject: child });
    const answer = () =>
      publish("privacy_case.answered" as never, { clubId: club, caseId, messageId: uuidv7() });
    await answer();
    await dispatch();
    expect(await told()).toHaveLength(1);
    await admin("UPDATE guardianships SET status = 'ended', valid_to = now()");
    await answer();
    await dispatch();
    expect(await told()).toHaveLength(1);
    await admin("UPDATE guardianships SET status = 'active', valid_to = NULL");
  });
});

describe("the daily job", () => {
  it("reminds once before the last day, and the managers too after it, every week", async () => {
    await newCase({ due: "20 days" });
    await newCase({ due: "5 days" });
    const late = await newCase({ due: "-1 day" });
    expect(await runPrivacyCases(t.db)).toMatchObject({ reminded: 1, late: 1 });
    expect(await runPrivacyCases(t.db)).toMatchObject({ reminded: 0, late: 0 });
    await dispatch();
    expect(await told()).toEqual([
      { who: contact, type: "privacy_case.due_soon", subject: "privacy_case" },
      // The managers see that one is late, not which: it is not theirs to read.
      { who: contact, type: "privacy_case.overdue", subject: "privacy_case" },
      { who: manager, type: "privacy_case.overdue", subject: "privacy_cases" },
    ]);
    await admin("UPDATE privacy_cases SET late_told_at = now() - interval '7 days' WHERE id = $1", [
      late,
    ]);
    expect(await runPrivacyCases(t.db)).toMatchObject({ reminded: 0, late: 1 });
  });

  it("closes answered ones after 90 quiet days and deletes closed ones after 24 months", async () => {
    const quiet = await newCase({ state: "answered", answered: "91 days" });
    const recent = await newCase({ state: "answered", answered: "80 days" });
    const old = await newCase({ state: "closed", closed: "25 months" });
    const kept = await newCase({ state: "closed", closed: "23 months" });
    await admin(
      `INSERT INTO privacy_case_messages (club_id, case_id, from_club, body_sealed)
       VALUES ($1, $2, false, 'x')`,
      [club, old],
    );
    expect(await runPrivacyCases(t.db)).toMatchObject({ closed: 1, deleted: 1 });
    const rows = await admin<{ id: string; state: string }>("SELECT id, state FROM privacy_cases");
    const state = Object.fromEntries(rows.map((r) => [r.id, r.state]));
    expect(state).toEqual({ [quiet]: "closed", [recent]: "answered", [kept]: "closed" });
    expect(await admin("SELECT id FROM privacy_case_messages")).toEqual([]);
    // Not even that it existed: the history of the rows is of IDs, never of what was written.
    const history = await admin(
      `SELECT 1 FROM history.record_changes WHERE table_name = 'public.privacy_case_messages'
         AND (new_values ? 'body_sealed' OR old_values ? 'body_sealed')
         AND coalesce(new_values->>'body_sealed', old_values->>'body_sealed') = 'x'`,
    );
    expect(history).toEqual([]);
  });
});

describe("the answer to somebody without an account", () => {
  it("goes once, to that address only, as plain text, and is then forgotten", async () => {
    const caseId = await newCase({ asker: null, state: "answered", answered: "0 days" });
    const messageId = uuidv7();
    const text = "Hej!\nBcc: evil@example.test\n<b>{club}</b>";
    await admin(
      `INSERT INTO privacy_case_messages (id, club_id, case_id, from_club, author_person_id,
         body_sealed, email_sealed)
       VALUES ($1, $2, $3, true, $4, 'x', $5)`,
      [
        messageId,
        club,
        caseId,
        contact,
        sealOutgoingEmail(TOKEN_KEY, messageId, { to: "outside@example.test", text }),
      ],
    );
    const provider = memoryMailProvider();
    const mail = mailHandler({
      provider,
      webUrl: "https://laganda.test",
      invitationTokenKey: undefined,
      tokenKey: TOKEN_KEY,
    });
    const send = () =>
      publish("privacy_case.answer_emailed" as never, { clubId: club, caseId, messageId });
    await send();
    await dispatch(mail);
    await send();
    await dispatch(mail);
    expect(provider.sent).toHaveLength(1);
    const [email] = provider.sent;
    expect(email!.to).toBe("outside@example.test");
    expect(email!.subject).not.toMatch(/[\r\n]|Bcc|Hej/);
    expect(email!.text).toContain(text);
    expect(email!.text).not.toMatch(/Secret/);
    const [row] = await admin<{ email_sealed: string | null; sent: boolean }>(
      "SELECT email_sealed, emailed_at IS NOT NULL AS sent FROM privacy_case_messages WHERE id = $1",
      [messageId],
    );
    expect(row).toEqual({ email_sealed: null, sent: true });
  });

  it("an address that never could be reached is taken away after two weeks", async () => {
    const caseId = await newCase({ asker: null, state: "answered", answered: "0 days" });
    await admin(
      `INSERT INTO privacy_case_messages (club_id, case_id, from_club, body_sealed, email_sealed, created_at)
       VALUES ($1, $2, true, 'x', 'sealed', now() - interval '15 days')`,
      [club, caseId],
    );
    await runPrivacyCases(t.db);
    expect(await admin("SELECT email_sealed FROM privacy_case_messages")).toEqual([
      { email_sealed: null },
    ]);
  });
});
