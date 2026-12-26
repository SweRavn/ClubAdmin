// SPDX-License-Identifier: AGPL-3.0-only
// The operators' messages (P3.26 part C, ADR 0084): counted; sent club by
// club, once, also when a run stops half way; a security message reaches
// managers who have turned notices off, news does not; one reminder a day
// later; deleted after two years.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { uuidv7 } from "@laganda/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  countPlatformMessage,
  deleteOldPlatformMessages,
  remindPlatformMessages,
  sendPlatformMessage,
} from "./platform-messages.ts";

let t: TestDatabase;
const channels = { email: true, push: false };
const operator = uuidv7();
/** Manages both clubs; has turned everything off. */
const both = uuidv7();
const onlyA = uuidv7();
const member = uuidv7();
const clubA = uuidv7();
const clubB = uuidv7();
const HOUR = 3_600_000;
const inHours = (hours: number) => new Date(Date.now() + hours * HOUR);

beforeAll(async () => {
  t = await createTestDatabase();
  const s = await t.connect("admin");
  try {
    await s.query("BEGIN");
    for (const [person, locale] of [
      [operator, "sv"],
      [both, "sv"],
      [onlyA, null],
      [member, "en"],
    ]) {
      await s.query(
        "INSERT INTO people (id, given_name, family_name, birth_date) VALUES ($1, 'Test', 'Person', '1980-01-01')",
        [person],
      );
      await s.query(
        "INSERT INTO accounts (person_id, email, email_verified_at, locale) VALUES ($1, $2, now(), $3)",
        [person, `p-${person!.slice(-12)}@example.test`, locale],
      );
    }
    for (const [club, locale] of [
      [clubA, "nb"],
      [clubB, "sv"],
    ]) {
      await s.query(
        `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
         VALUES ($1, 'Test IF', $2, 'SE', $3, 'Europe/Stockholm', 'SEK')`,
        [club, `t-${club!.slice(-12)}`, locale],
      );
    }
    for (const [club, person] of [
      [clubA, both],
      [clubB, both],
      [clubA, onlyA],
    ]) {
      await s.query(
        "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'club_manager')",
        [club, person],
      );
    }
    await s.query(
      `INSERT INTO club_memberships (club_id, person_id, status, membership_type)
       VALUES ($1, $2, 'active', 'active')`,
      [clubA, member],
    );
    await s.query("COMMIT");
  } finally {
    await s.end();
  }
  await t.query("admin", `UPDATE accounts SET notification_settings = $2 WHERE person_id = $1`, [
    both,
    { categories: { club_admin: OFF, platform_news: OFF } },
  ]);
}, 120_000);
afterAll(() => t?.drop());

const OFF = { push: false, email: "never" };
const TEXTS = {
  sv: { title: "Rubrik", body: "Text" },
  en: { title: "Title", body: "Text" },
  nb: { title: "Tittel", body: "Tekst" },
};

async function message(
  options: { kind?: string; audience?: string; clubs?: string[]; sent?: boolean } = {},
): Promise<string> {
  const sent = options.sent ?? true;
  const { rows } = await t.query<{ id: string }>(
    "admin",
    `INSERT INTO platform_messages (kind, audience, all_clubs, texts, status, created_by_person_id,
       sent_by_person_id, sent_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
    [
      options.kind ?? "security",
      options.audience ?? "managers",
      !options.clubs,
      TEXTS,
      sent ? "sending" : "draft",
      operator,
      sent ? operator : null,
      sent ? new Date() : null,
    ],
  );
  for (const club of options.clubs ?? []) {
    await t.query(
      "admin",
      "INSERT INTO platform_message_clubs (message_id, club_id) VALUES ($1, $2)",
      [rows[0]!.id, club],
    );
  }
  return rows[0]!.id;
}
const stored = async (id: string) =>
  (await t.query("admin", "SELECT * FROM platform_messages WHERE id = $1", [id])).rows[0];
const notices = async (id: string, type: string) =>
  (
    await t.query<{ person: string; emails: number }>(
      "admin",
      `SELECT n.recipient_person_id AS person,
         (SELECT count(*)::int FROM notification_deliveries d
          WHERE d.notification_id = n.id AND d.channel = 'email') AS emails
       FROM notifications n WHERE n.subject_id = $1 AND n.type = $2`,
      [id, type],
    )
  ).rows;

describe("counting", () => {
  it("counts each person once and the languages they read", async () => {
    const id = await message({ sent: false });
    expect(await countPlatformMessage(t.db, id)).toBe(true);
    expect(await stored(id)).toMatchObject({
      audience_clubs: 2,
      audience_people: 2,
      audience_locales: ["sv", "nb"],
    });
    const chosen = await message({ sent: false, clubs: [clubB] });
    await countPlatformMessage(t.db, chosen);
    expect(await stored(chosen)).toMatchObject({ audience_clubs: 1, audience_people: 1 });
    const members = await message({ sent: false, kind: "news", audience: "members" });
    await countPlatformMessage(t.db, members);
    expect(await stored(members)).toMatchObject({
      audience_people: 1,
      audience_locales: ["en"],
    });
  });

  it("does not count what is sent", async () => {
    expect(await countPlatformMessage(t.db, await message())).toBe(false);
  });
});

describe("sending", () => {
  it("reaches every manager with a security message, whatever they have turned off, once", async () => {
    const id = await message();
    expect(await sendPlatformMessage(t.db, id, channels)).toBe(2);
    const got = await notices(id, "platform.message.security");
    expect(got.map((n) => n.person).sort()).toEqual([both, onlyA].sort());
    expect(got.every((n) => n.emails === 1)).toBe(true);
    expect(await stored(id)).toMatchObject({ status: "sent", sent_clubs: 2, sent_people: 3 });
    // Run again: nothing happens.
    expect(await sendPlatformMessage(t.db, id, channels)).toBe(0);
    expect(await notices(id, "platform.message.security")).toHaveLength(2);
    // Each club's log says that it came, without the operator.
    const { rows } = await t.query<{ club_id: string; actor_person_id: string | null }>(
      "admin",
      "SELECT club_id, actor_person_id FROM audit.events WHERE action = 'platform.message.received' AND resource_id = $1",
      [id],
    );
    expect(rows.map((r) => r.club_id).sort()).toEqual([clubA, clubB].sort());
    expect(rows.every((r) => r.actor_person_id === null)).toBe(true);
  });

  it("goes on where a run stopped", async () => {
    const id = await message({ clubs: [clubA, clubB] });
    // The first run reached club A and then stopped.
    let calls = 0;
    const stops = () => {
      if (++calls === 2) throw new Error("stopped");
      return new Date();
    };
    await expect(sendPlatformMessage(t.db, id, channels, stops)).rejects.toThrow("stopped");
    expect(await stored(id)).toMatchObject({ status: "sending", sent_clubs: 1 });
    expect(await sendPlatformMessage(t.db, id, channels)).toBe(1);
    expect(await stored(id)).toMatchObject({ status: "sent", sent_clubs: 2, sent_people: 3 });
    expect(await notices(id, "platform.message.security")).toHaveLength(2);
  });

  it("leaves out those who have turned news off, and members get no receipt", async () => {
    const managers = await message({ kind: "news" });
    await sendPlatformMessage(t.db, managers, channels);
    const got = await notices(managers, "platform.message.news");
    expect(got.find((n) => n.person === both)?.emails ?? 0).toBe(0);
    const members = await message({ kind: "news", audience: "members" });
    await sendPlatformMessage(t.db, members, channels);
    expect((await notices(members, "platform.message.news")).map((n) => n.person)).toEqual([
      member,
    ]);
    const { rows } = await t.query(
      "admin",
      "SELECT 1 FROM platform_message_receipts WHERE message_id = $1",
      [members],
    );
    expect(rows).toEqual([]);
  });
});

describe("afterwards", () => {
  it("reminds the managers of clubs that have not confirmed, once, a day later", async () => {
    const id = await message();
    await sendPlatformMessage(t.db, id, channels);
    await t.query(
      "admin",
      "UPDATE platform_message_clubs SET confirmed_at = now() WHERE message_id = $1 AND club_id = $2",
      [id, clubB],
    );
    await remindPlatformMessages(t.db, channels, inHours(23));
    expect(await notices(id, "platform.message.reminder")).toEqual([]);
    // Somebody who became a manager since then can read and confirm it too.
    await t.query(
      "admin",
      "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'club_manager')",
      [clubA, member],
    );
    expect(await remindPlatformMessages(t.db, channels, inHours(25))).toBeGreaterThanOrEqual(1);
    const reminded = await notices(id, "platform.message.reminder");
    expect(reminded.map((n) => n.person).sort()).toEqual([both, onlyA, member].sort());
    expect(await stored(id)).toMatchObject({ sent_people: 4 });
    expect(await remindPlatformMessages(t.db, channels, inHours(26))).toBe(0);
  });

  it("deletes what was sent more than two years ago, with its receipts", async () => {
    const id = await message();
    await sendPlatformMessage(t.db, id, channels);
    await t.query(
      "admin",
      "UPDATE platform_messages SET sent_at = now() - interval '25 months' WHERE id = $1",
      [id],
    );
    expect(await deleteOldPlatformMessages(t.db)).toBe(1);
    const { rows } = await t.query(
      "admin",
      "SELECT 1 FROM platform_message_receipts WHERE message_id = $1",
      [id],
    );
    expect(rows).toEqual([]);
  });
});
