// SPDX-License-Identifier: AGPL-3.0-only
// Notifications (P1.7) against PostgreSQL: who gets which notice, the
// channels by settings and devices, the daily email and the 24-hour rule,
// quiet hours, debounced late declines, reminders, push failures,
// redelivery and the email to the old address. Needs the local services.

import { randomUUID } from "node:crypto";

import { outbox, sql } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { hashPushToken, sealPushToken } from "@laganda/server-kit/notifications";
import { uuidv7 } from "@laganda/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { memoryMailProvider } from "../mail.ts";
import { runDueAnnouncements } from "../tasks/announcements.ts";
import {
  deliverDigests,
  deliverEmails,
  deliverPush,
  type DeliveryDependencies,
} from "./deliver.ts";
import { emailAtOnce, nextDigest, quietUntil } from "./fanout.ts";
import { notificationsHandler } from "./handler.ts";
import { memoryPushProvider } from "./push.ts";
import {
  dutyRemindersTask,
  eventRemindersTask,
  fanoutTask,
  responseRemindersTask,
  responseRequestsTask,
  sizeChecksTask,
} from "./tasks.ts";

let t: TestDatabase;
const KEY = "worker-test-notification-key-0123456789";
const WEB = "https://laganda.test";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t.drop();
});

const handler = (now?: Date) =>
  notificationsHandler({
    channels: { email: true, push: true },
    mail: { webUrl: WEB, invitationTokenKey: undefined },
    ...(now ? { now: () => now } : {}),
  });

function delivery(mail = memoryMailProvider(), push = memoryPushProvider()) {
  const deps: DeliveryDependencies = {
    db: t.db,
    mail,
    push,
    tokenKey: KEY,
    webUrl: WEB,
    mailOptions: { webUrl: WEB, invitationTokenKey: undefined },
    pushPerHour: 10,
  };
  return { deps, mail, push };
}

const helpers = { logger: { info: () => undefined, debug: () => undefined } } as never;

/**
 * A club with team F2016: a coach; Elsa (child, no account) with Anna (parent,
 * a phone with push) and Mikael (parent, no phone, English); Gunilla (relative,
 * view_schedule only); Nils (contact person: receive_messages + view_schedule).
 */
async function team() {
  const ids = {
    club: uuidv7(),
    group: uuidv7(),
    coach: uuidv7(),
    elsa: uuidv7(),
    anna: uuidv7(),
    mikael: uuidv7(),
    gunilla: uuidv7(),
    nils: uuidv7(),
  };
  const s = await t.connect("admin");
  try {
    await s.query("BEGIN");
    await s.query(
      `INSERT INTO people (id, given_name, family_name) VALUES
        ($1, 'Kim', 'Coach'), ($2, 'Elsa', 'Lindqvist'), ($3, 'Anna', 'Lindqvist'),
        ($4, 'Mikael', 'Lindqvist'), ($5, 'Gunilla', 'Berg'), ($6, 'Nils', 'Granqvist')`,
      [ids.coach, ids.elsa, ids.anna, ids.mikael, ids.gunilla, ids.nils],
    );
    for (const [person, locale] of [
      [ids.coach, "sv"],
      [ids.anna, "sv"],
      [ids.mikael, "en"],
      [ids.gunilla, "sv"],
      [ids.nils, "sv"],
    ] as const) {
      await s.query(
        `INSERT INTO accounts (person_id, email, email_verified_at, locale) VALUES ($1, $2, now(), $3)`,
        [person, `p-${person.slice(-12)}@example.test`, locale],
      );
    }
    await s.query(
      `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
       VALUES ($1, 'Notis IF', $2, 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK')`,
      [ids.club, `notis-${ids.club.slice(-8)}`],
    );
    await s.query(
      `INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'club_manager')`,
      [ids.club, ids.coach],
    );
    await s.query(`INSERT INTO groups (id, club_id, kind, name) VALUES ($1, $2, 'team', 'F2016')`, [
      ids.group,
      ids.club,
    ]);
    await s.query(
      `INSERT INTO group_memberships (club_id, group_id, person_id, function, valid_from) VALUES
        ($1, $2, $3, 'head_coach', now() - interval '1 year'),
        ($1, $2, $4, 'member', now() - interval '1 year')`,
      [ids.club, ids.group, ids.coach, ids.elsa],
    );
    await s.query(
      `INSERT INTO guardianships (guardian_person_id, ward_person_id, kind, rights) VALUES
        ($1, $5, 'parent', '{act_on_behalf,receive_messages,view_schedule,sign_up,see_medical}'),
        ($2, $5, 'parent', '{act_on_behalf,receive_messages,view_schedule,sign_up,see_medical}'),
        ($3, $5, 'relative', '{view_schedule}'),
        ($4, $5, 'contact_person', '{view_schedule,receive_messages}')`,
      [ids.anna, ids.mikael, ids.gunilla, ids.nils, ids.elsa],
    );
    const token = `ExponentPushToken[anna-${ids.anna.slice(-8)}]`;
    await s.query(
      `INSERT INTO push_devices (account_id, token_hash, token_sealed, platform)
       SELECT id, $2, $3, 'ios' FROM accounts WHERE person_id = $1`,
      [ids.anna, hashPushToken(token), sealPushToken(KEY, token)],
    );
    await s.query("COMMIT");
    return { ...ids, annaToken: token };
  } finally {
    await s.end();
  }
}

async function activity(
  x: Awaited<ReturnType<typeof team>>,
  startsInMs: number,
  options: { responseMode?: string; respondByInMs?: number } = {},
): Promise<string> {
  const id = uuidv7();
  const starts = new Date(Date.now() + startsInMs);
  await t.query(
    "admin",
    `INSERT INTO activities (id, club_id, kind, title, starts_at, ends_at, created_by_person_id, response_mode, respond_by)
     VALUES ($1, $2, 'training', 'Träning', $3, $4, $5, $6, $7)`,
    [
      id,
      x.club,
      starts,
      new Date(starts.getTime() + HOUR),
      x.coach,
      options.responseMode ?? "optional",
      options.respondByInMs === undefined ? null : new Date(Date.now() + options.respondByInMs),
    ],
  );
  await t.query(
    "admin",
    `INSERT INTO activity_groups (club_id, activity_id, group_id) VALUES ($1, $2, $3)`,
    [x.club, id, x.group],
  );
  return id;
}

const publish = (clubId: string, type: Parameters<typeof outbox.publish>[1], payload: object) =>
  t.db.withSystem("test", { clubId }, (tx) => outbox.publish(tx, type, payload as never));

async function noticesOf(personId: string) {
  const { rows } = await t.query<{
    type: string;
    about_person_ids: string[];
    id: string;
    subject_id: string;
  }>(
    "admin",
    "SELECT id, type, about_person_ids, subject_id FROM notifications WHERE recipient_person_id = $1 ORDER BY id",
    [personId],
  );
  return rows;
}

async function deliveriesOf(personId: string) {
  const { rows } = await t.query<{ channel: string; status: string; digest: boolean }>(
    "admin",
    `SELECT d.channel, d.status, d.digest FROM notification_deliveries d
     JOIN notifications n ON n.id = d.notification_id WHERE n.recipient_person_id = $1 ORDER BY d.channel`,
    [personId],
  );
  return rows;
}

describe("timing rules", () => {
  it("emails at once what is due before the next daily email plus 24 hours", () => {
    const now = new Date("2026-11-02T10:00:00Z"); // 11:00 in Stockholm
    const digest = nextDigest(now, "Europe/Stockholm");
    expect(digest.toISOString()).toBe("2026-11-02T16:00:00.000Z"); // 17:00 local
    expect(emailAtOnce("activity.cancelled", new Date("2026-11-03T15:00:00Z"), digest)).toBe(true);
    expect(emailAtOnce("activity.cancelled", new Date("2026-11-03T17:00:00Z"), digest)).toBe(false);
    expect(emailAtOnce("members.exported", null, digest)).toBe(true);
    expect(nextDigest(new Date("2026-11-02T16:30:00Z"), "Europe/Stockholm").toISOString()).toBe(
      "2026-11-03T16:00:00.000Z",
    );
  });

  it("knows the quiet hours across midnight", () => {
    const quiet = { from: "21:00", to: "07:00" };
    expect(
      quietUntil(new Date("2026-11-02T21:30:00Z"), "Europe/Stockholm", quiet)?.toISOString(),
    ).toBe("2026-11-03T06:00:00.000Z");
    expect(
      quietUntil(new Date("2026-11-02T04:00:00Z"), "Europe/Stockholm", quiet)?.toISOString(),
    ).toBe("2026-11-02T06:00:00.000Z");
    expect(quietUntil(new Date("2026-11-02T12:00:00Z"), "Europe/Stockholm", quiet)).toBeNull();
    expect(quietUntil(new Date("2026-11-02T22:00:00Z"), "Europe/Stockholm", null)).toBeNull();
  });
});

describe("a cancelled activity", () => {
  it("reaches the guardians and the contact person once, by push or email, never the relative", async () => {
    const x = await team();
    const id = await activity(x, 3 * DAY);
    await t.query("admin", "UPDATE activities SET status = 'cancelled' WHERE id = $1", [id]);
    // Outside quiet hours (12:00 in Stockholm).
    const noon = new Date();
    noon.setUTCHours(11, 0, 0, 0);
    const event = await publish(x.club, "activity.changed", {
      clubId: x.club,
      activityId: id,
      change: "cancelled",
    });
    await outbox.dispatch(t.db, event, [handler(noon)]);
    for (const p of [x.anna, x.mikael, x.nils]) {
      expect((await noticesOf(p)).map((n) => [n.type, n.about_person_ids])).toEqual([
        ["activity.cancelled", [x.elsa]],
      ]);
    }
    expect(await noticesOf(x.gunilla)).toEqual([]);
    expect(await noticesOf(x.coach)).toEqual([]);
    // Anna has the app: push, no email (no_app); Mikael has none: email, in three days: the daily email.
    expect(await deliveriesOf(x.anna)).toEqual([
      { channel: "push", status: "queued", digest: false },
    ]);
    expect(await deliveriesOf(x.mikael)).toEqual([
      { channel: "email", status: "held", digest: true },
    ]);

    // A redelivered event creates nothing more.
    await t.query("admin", "DELETE FROM outbox.deliveries WHERE event_id = $1", [event]);
    await t.query("admin", "UPDATE outbox.events SET status = 'pending' WHERE id = $1", [event]);
    await outbox.dispatch(t.db, event, [handler(noon)]);
    expect(await noticesOf(x.anna)).toHaveLength(1);

    const { deps, push } = delivery();
    await deliverPush(deps, noon);
    const toAnna = push.sent.filter((m) => m.to === x.annaToken);
    expect(toAnna).toHaveLength(1);
    expect(toAnna[0]).toMatchObject({ channelId: "schedule" });
    expect(toAnna[0]!.title).toContain("Inställt: Träning");
    // No names on the lock screen.
    expect(`${toAnna[0]!.title} ${toAnna[0]!.body}`).not.toMatch(/Elsa|Lindqvist/);
  });

  it("emails at once when it is tomorrow (24-hour rule), in the recipient's language with the ward's name", async () => {
    const x = await team();
    const id = await activity(x, 20 * HOUR);
    await t.query("admin", "UPDATE activities SET status = 'cancelled' WHERE id = $1", [id]);
    const event = await publish(x.club, "activity.changed", {
      clubId: x.club,
      activityId: id,
      change: "cancelled",
    });
    await outbox.dispatch(t.db, event, [handler()]);
    expect(await deliveriesOf(x.mikael)).toEqual([
      { channel: "email", status: "queued", digest: false },
    ]);
    const { deps, mail } = delivery();
    await deliverEmails(deps, new Date(Date.now() + 1000));
    const toMikael = mail.sent.filter((m) => m.to.includes(x.mikael.slice(-12)));
    expect(toMikael).toHaveLength(1);
    expect(toMikael[0]!.subject).toContain("Cancelled: Träning");
    expect(toMikael[0]!.text).toContain("About: Elsa Lindqvist");
    expect(toMikael[0]!.text).toContain(`${WEB}/activities/${id}`);
    expect(toMikael[0]!.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });

  it("names a protected person only to their family and who may see them, globally or in the club (SEC-002)", async () => {
    const hidden = "a member (protected identity)";
    for (const protect of [
      "UPDATE people SET protected_identity = true WHERE id = $1",
      `INSERT INTO club_profiles (club_id, person_id, protected_identity_club)
         SELECT club_id, person_id, true FROM group_memberships WHERE person_id = $1`,
    ]) {
      const x = await team();
      await t.query("admin", protect, [x.elsa]);
      // Mikael is Elsa's guardian; Gunilla was, and only owns the group now.
      await t.query(
        "admin",
        "UPDATE guardianships SET valid_to = now(), status = 'ended' WHERE guardian_person_id = $1",
        [x.gunilla],
      );
      await t.query("admin", "UPDATE accounts SET locale = 'en' WHERE person_id = ANY ($1)", [
        [x.mikael, x.gunilla, x.coach],
      ]);
      for (const [person, category, type] of [
        [x.mikael, "schedule", "activity.cancelled"],
        [x.gunilla, "waitlist", "waitlist.entry.received"],
        [x.gunilla, "leader", "response.late_decline"],
        [x.coach, "club_admin", "membership.left"],
      ] as const) {
        const { rows } = await t.query<{ id: string }>(
          "admin",
          `INSERT INTO notifications (recipient_person_id, club_id, category, type, subject_type,
             subject_id, about_person_ids, params, dedupe_key)
           VALUES ($1, $2, $3, $4, 'club', $2, $5, '{"title": "Träning", "group": "F2016"}', $6)
           RETURNING id`,
          [person, x.club, category, type, [x.elsa], uuidv7()],
        );
        await t.query(
          "admin",
          `INSERT INTO notification_deliveries (notification_id, channel, status, send_after, digest)
           VALUES ($1, 'email', 'queued', now(), false)`,
          [rows[0]!.id],
        );
      }
      const { deps, mail } = delivery();
      await deliverEmails(deps, new Date(Date.now() + 1000));
      const about = (person: string) =>
        mail.sent
          .filter((m) => m.to.includes(person.slice(-12)))
          .map((m) => /^About: (.*)$/m.exec(m.text)?.[1]);
      expect(about(x.mikael)).toEqual(["Elsa Lindqvist"]);
      expect(about(x.gunilla)).toEqual([hidden, hidden]);
      expect(about(x.coach)).toEqual(["Elsa Lindqvist"]);
    }
  });

  it("is not news three weeks ahead", async () => {
    const x = await team();
    const id = await activity(x, 21 * DAY);
    const event = await publish(x.club, "activity.changed", {
      clubId: x.club,
      activityId: id,
      change: "cancelled",
    });
    await outbox.dispatch(t.db, event, [handler()]);
    expect(await noticesOf(x.anna)).toEqual([]);
  });
});

describe("call-ups", () => {
  it("are told at once however far ahead, and only to those called up", async () => {
    const x = await team();
    const id = await activity(x, 40 * DAY);
    const event = await publish(x.club, "activity.invitees.changed", {
      clubId: x.club,
      activityId: id,
      added: [x.elsa],
      removed: [],
    });
    await outbox.dispatch(t.db, event, [handler()]);
    expect((await noticesOf(x.anna)).map((n) => n.type)).toEqual(["callup.added"]);
    expect(await noticesOf(x.coach)).toEqual([]);
  });
});

describe("the daily email", () => {
  it("collects every held notice in one email; read ones are left out", async () => {
    const x = await team();
    const [a, b, c] = [
      await activity(x, 5 * DAY),
      await activity(x, 6 * DAY),
      await activity(x, 7 * DAY),
    ];
    for (const id of [a, b, c]) {
      await t.query("admin", "UPDATE activities SET status = 'cancelled' WHERE id = $1", [id]);
      const event = await publish(x.club, "activity.changed", {
        clubId: x.club,
        activityId: id,
        change: "cancelled",
      });
      await outbox.dispatch(t.db, event, [handler()]);
    }
    const [first] = await noticesOf(x.mikael);
    await t.query("admin", "UPDATE notifications SET read_at = now() WHERE id = $1", [first!.id]);
    const { deps, mail } = delivery();
    await deliverDigests(deps, new Date(Date.now() + 2 * DAY));
    const toMikael = mail.sent.filter((m) => m.to.includes(x.mikael.slice(-12)));
    expect(toMikael).toHaveLength(1);
    expect(toMikael[0]!.subject).toBe("Laganda: 2 updates for you");
    expect(toMikael[0]!.text.match(/Cancelled: Träning/g)).toHaveLength(2);
    // Sent once: the next run has nothing.
    await deliverDigests(deps, new Date(Date.now() + 2 * DAY));
    expect(mail.sent.filter((m) => m.to.includes(x.mikael.slice(-12)))).toHaveLength(1);
  });
});

describe("Done in attendance (P3.33)", () => {
  const doneIn = (x: Awaited<ReturnType<typeof team>>, id: string, by: string, change = "absent") =>
    publish(x.club, "attendance.done", {
      clubId: x.club,
      activityId: id,
      byPersonId: by,
      absent: change === "absent" ? [x.elsa] : [],
      arrived: change === "arrived" ? [x.elsa] : [],
    });

  it("reaches the guardians with the rights to it, never the child or who pressed", async () => {
    const x = await team();
    const id = await activity(x, -HOUR / 2);
    const noon = new Date();
    noon.setUTCHours(11, 0, 0, 0);
    await outbox.dispatch(t.db, await doneIn(x, id, x.mikael), [handler(noon)]);
    for (const p of [x.anna, x.nils]) {
      expect((await noticesOf(p)).map((n) => [n.type, n.about_person_ids])).toEqual([
        ["attendance.absent", [x.elsa]],
      ]);
    }
    for (const p of [x.elsa, x.mikael, x.gunilla, x.coach]) expect(await noticesOf(p)).toEqual([]);
    // Without the app: by email at once, not in the daily email.
    expect(await deliveriesOf(x.nils)).toEqual([
      { channel: "email", status: "queued", digest: false },
    ]);
    const { deps, push } = delivery();
    await deliverPush(deps, noon);
    const toAnna = push.sent.filter((m) => m.to === x.annaToken);
    expect(toAnna).toHaveLength(1);
    // No name on a locked phone.
    expect(JSON.stringify(toAnna[0])).not.toMatch(/Elsa|Lindqvist/);
    expect(toAnna[0]!.title).toContain("Kom inte: Träning");

    await outbox.dispatch(t.db, await doneIn(x, id, x.coach, "arrived"), [handler(noon)]);
    expect((await noticesOf(x.anna)).map((n) => n.type)).toEqual([
      "attendance.absent",
      "attendance.arrived",
    ]);
  });

  it("waits for the morning once the activity is over, and is sent then", async () => {
    const x = await team();
    const night = new Date();
    night.setUTCHours(22, 0, 0, 0); // 23:00 in Stockholm
    const over = await activity(x, night.getTime() - Date.now() - 3 * HOUR);
    await outbox.dispatch(t.db, await doneIn(x, over, x.coach), [handler(night)]);
    expect(await deliveriesOf(x.anna)).toEqual([
      { channel: "push", status: "held", digest: false },
    ]);
    const { deps, push } = delivery();
    await deliverPush(deps, new Date(night.getTime() + 12 * HOUR));
    expect(push.sent.filter((m) => m.to === x.annaToken)).toHaveLength(1);

    // Still going on: at once, also at night.
    const y = await team();
    const now = await activity(y, night.getTime() - Date.now() - HOUR / 2);
    await outbox.dispatch(t.db, await doneIn(y, now, y.coach), [handler(night)]);
    expect(await deliveriesOf(y.anna)).toEqual([
      { channel: "push", status: "queued", digest: false },
    ]);
  });
});

describe("quiet hours", () => {
  it("hold a push until morning, and drop it when it was read meanwhile", async () => {
    const x = await team();
    const id = await activity(x, 5 * DAY);
    await t.query("admin", "UPDATE activities SET status = 'cancelled' WHERE id = $1", [id]);
    const night = new Date();
    night.setUTCHours(22, 0, 0, 0); // 23:00 in Stockholm
    const event = await publish(x.club, "activity.changed", {
      clubId: x.club,
      activityId: id,
      change: "cancelled",
    });
    await outbox.dispatch(t.db, event, [handler(night)]);
    expect(await deliveriesOf(x.anna)).toEqual([
      { channel: "push", status: "held", digest: false },
    ]);
    await t.query(
      "admin",
      "UPDATE notifications SET read_at = now() WHERE recipient_person_id = $1",
      [x.anna],
    );
    const { deps, push } = delivery();
    await deliverPush(deps, new Date(night.getTime() + 12 * HOUR));
    expect(push.sent.filter((m) => m.to === x.annaToken)).toHaveLength(0);
    expect(await deliveriesOf(x.anna)).toEqual([
      { channel: "push", status: "skipped", digest: false },
    ]);
  });
});

describe("late declines", () => {
  it("tell the leaders after five minutes, unless the answer changed back", async () => {
    const x = await team();
    const id = await activity(x, 30 * HOUR, { responseMode: "requested", respondByInMs: -HOUR });
    await t.query(
      "admin",
      `INSERT INTO activity_responses (club_id, activity_id, person_id, status, responded_by_person_id)
       VALUES ($1, $2, $3, 'not_attending', $4)`,
      [x.club, id, x.elsa, x.anna],
    );
    const event = await publish(x.club, "activity.response.changed", {
      clubId: x.club,
      activityId: id,
      personId: x.elsa,
      change: "set",
    });
    await outbox.dispatch(t.db, event, [handler()]);
    const { rows: jobs } = await t.query<{ key: string }>(
      "admin",
      "SELECT key FROM graphile_worker._private_jobs WHERE key LIKE 'notify:late:%'",
    );
    expect(jobs.map((j) => j.key)).toContain(`notify:late:${id}:${x.elsa}`);

    const run = fanoutTask({ db: t.db, channels: { email: true, push: true } });
    await run({ kind: "late", clubId: x.club, activityId: id, personId: x.elsa }, helpers);
    expect((await noticesOf(x.coach)).map((n) => [n.type, n.about_person_ids])).toEqual([
      ["response.late_decline", [x.elsa]],
    ]);
    expect(await noticesOf(x.anna)).toEqual([]);

    // Changed back: no notice.
    const other = await activity(x, 30 * HOUR, { responseMode: "requested", respondByInMs: -HOUR });
    await t.query(
      "admin",
      `INSERT INTO activity_responses (club_id, activity_id, person_id, status, responded_by_person_id)
       VALUES ($1, $2, $3, 'attending', $4)`,
      [x.club, other, x.elsa, x.anna],
    );
    await run({ kind: "late", clubId: x.club, activityId: other, personId: x.elsa }, helpers);
    expect(await noticesOf(x.coach)).toHaveLength(1);
  });
});

describe("answer reminders", () => {
  it("go once to those who may answer for someone who has not", async () => {
    const x = await team();
    const id = await activity(x, 2 * DAY, { responseMode: "requested", respondByInMs: 12 * HOUR });
    const remind = responseRemindersTask({ db: t.db, channels: { email: true, push: true } });
    await remind({}, helpers);
    await remind({}, helpers);
    expect((await noticesOf(x.anna)).map((n) => n.type)).toEqual(["response.reminder"]);
    // The coach answers too (P2.7b) and has not.
    expect((await noticesOf(x.coach)).map((n) => n.type)).toEqual(["response.reminder"]);
    // Nils (contact person) may not answer; Gunilla neither.
    expect(await noticesOf(x.nils)).toEqual([]);
    expect(await noticesOf(x.gunilla)).toEqual([]);
    void id;
  });
});

describe("answer requests (P1.14)", () => {
  it("go once, when their time has come, to those who may answer for someone who has not", async () => {
    const x = await team();
    const due = await activity(x, 3 * DAY);
    const later = await activity(x, 5 * DAY);
    const answered = await activity(x, 3 * DAY);
    const started = await activity(x, -HOUR);
    await t.query(
      "admin",
      `UPDATE activities SET request_at = CASE WHEN id = $2 THEN now() + interval '1 day' ELSE now() - interval '1 minute' END
       WHERE id = ANY ($1::uuid[])`,
      [[due, later, answered, started], later],
    );
    await t.query(
      "admin",
      `INSERT INTO activity_responses (club_id, activity_id, person_id, status, responded_by_person_id)
       VALUES ($1, $2, $3, 'attending', $4)`,
      [x.club, answered, x.elsa, x.anna],
    );
    const request = responseRequestsTask({ db: t.db, channels: { email: true, push: true } });
    await request({}, helpers);
    await request({}, helpers);
    expect((await noticesOf(x.anna)).map((n) => [n.type, n.subject_id])).toEqual([
      ["response.requested", due],
    ]);
    // Nils (contact person) may not answer.
    expect(await noticesOf(x.nils)).toEqual([]);
    const { rows } = await t.query<{ id: string; sent: boolean }>(
      "admin",
      "SELECT id, requested_at IS NOT NULL AS sent FROM activities WHERE id = ANY ($1::uuid[])",
      [[due, later, answered, started]],
    );
    expect(Object.fromEntries(rows.map((r) => [r.id, r.sent]))).toEqual({
      [due]: true,
      [later]: false,
      [answered]: true,
      [started]: true,
    });
  });
});

describe("push failures", () => {
  it("disable a device the provider no longer knows", async () => {
    const x = await team();
    const id = await activity(x, 3 * DAY);
    await t.query("admin", "UPDATE activities SET status = 'cancelled' WHERE id = $1", [id]);
    const noon = new Date();
    noon.setUTCHours(11, 0, 0, 0);
    const event = await publish(x.club, "activity.changed", {
      clubId: x.club,
      activityId: id,
      change: "cancelled",
    });
    await outbox.dispatch(t.db, event, [handler(noon)]);
    const push = memoryPushProvider();
    push.unregistered.add(x.annaToken);
    const { deps } = delivery(memoryMailProvider(), push);
    await deliverPush(deps, noon);
    const { rows } = await t.query<{ disabled: boolean }>(
      "admin",
      `SELECT d.disabled_at IS NOT NULL AS disabled FROM push_devices d JOIN accounts a ON a.id = d.account_id
       WHERE a.person_id = $1`,
      [x.anna],
    );
    expect(rows).toEqual([{ disabled: true }]);
  });
});

describe("email changes", () => {
  it("are told to the old address at once", async () => {
    const x = await team();
    const { rows } = await t.query<{ id: string; email: string }>(
      "admin",
      "SELECT id, email FROM accounts WHERE person_id = $1",
      [x.mikael],
    );
    const account = rows[0]!;
    await t.db.withSystem("test", {}, (tx) =>
      tx.execute(
        sql`UPDATE accounts SET email = ${`new-${account.id.slice(-8)}@example.test`} WHERE id = ${account.id}`,
      ),
    );
    const event = await publish(x.club, "account.email.changed", {
      accountId: account.id,
      personId: x.mikael,
    });
    await outbox.dispatch(t.db, event, [handler()]);
    const { deps, mail } = delivery();
    await deliverEmails(deps, new Date(Date.now() + 1000));
    const sent = mail.sent.filter((m) => m.subject === "Your email address changed");
    expect(sent.map((m) => m.to)).toEqual([account.email]);
    expect(sent[0]!.headers).toEqual({});
  });
});

// --- Every type: who gets it, and who does not (P1.7 acceptance) -------------------

async function event(
  x: Awaited<ReturnType<typeof team>>,
  options: { status?: string; closesInMs?: number; audience?: string } = {},
) {
  const id = uuidv7();
  await t.query(
    "admin",
    `INSERT INTO events (id, club_id, title, audience, status, starts_at, ends_at, registration_closes_at,
                         capacity, created_by_person_id)
     VALUES ($1, $2, 'Cupen', $3, $4, now() + interval '20 days', now() + interval '20 days 6 hours',
             now() + make_interval(secs => $5::double precision / 1000), 10, $6)`,
    [
      id,
      x.club,
      options.audience ?? "groups",
      options.status ?? "published",
      options.closesInMs ?? 10 * DAY,
      x.coach,
    ],
  );
  await t.query(
    "admin",
    `INSERT INTO event_groups (club_id, event_id, group_id) VALUES ($1, $2, $3)`,
    [x.club, id, x.group],
  );
  return id;
}

async function registration(
  x: Awaited<ReturnType<typeof team>>,
  eventId: string,
  status: string,
  by: string,
  decided = false,
) {
  const id = uuidv7();
  await t.query(
    "admin",
    `INSERT INTO event_registrations (id, club_id, event_id, person_id, registered_by_person_id, status,
                                      decided_by_person_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [id, x.club, eventId, x.elsa, by, status, decided ? x.coach : null],
  );
  return id;
}

const types = async (personId: string) => (await noticesOf(personId)).map((n) => n.type);

describe("every type reaches the right people", () => {
  it("activity.restored and activity.added: the roster's guardians and contact person, not the relative", async () => {
    const x = await team();
    const restored = await activity(x, 3 * DAY);
    await outbox.dispatch(
      t.db,
      await publish(x.club, "activity.changed", {
        clubId: x.club,
        activityId: restored,
        change: "restored",
      }),
      [handler()],
    );
    const added = await activity(x, 4 * DAY);
    await outbox.dispatch(
      t.db,
      await publish(x.club, "activity.changed", {
        clubId: x.club,
        activityId: added,
        change: "created",
      }),
      [handler()],
    );
    for (const p of [x.anna, x.mikael, x.nils]) {
      expect(await types(p)).toEqual(["activity.restored", "activity.added"]);
    }
    expect(await types(x.gunilla)).toEqual([]);
    expect(await types(x.coach)).toEqual([]);
  });

  it("activity.added: not for a session of a series, nor far ahead unless answers are asked for", async () => {
    const x = await team();
    const series = uuidv7();
    await t.query(
      "admin",
      `INSERT INTO activity_series (id, club_id, kind, title, slots, starts_on, ends_on, created_by_person_id)
       VALUES ($1, $2, 'training', 'Träning', '[]', current_date, current_date + 60, $3)`,
      [series, x.club, x.coach],
    );
    const inSeries = await activity(x, 2 * DAY);
    await t.query("admin", "UPDATE activities SET series_id = $1 WHERE id = $2", [
      series,
      inSeries,
    ]);
    const far = await activity(x, 30 * DAY);
    const farRequested = await activity(x, 30 * DAY, { responseMode: "requested" });
    for (const id of [inSeries, far, farRequested]) {
      await outbox.dispatch(
        t.db,
        await publish(x.club, "activity.changed", {
          clubId: x.club,
          activityId: id,
          change: "created",
        }),
        [handler()],
      );
    }
    const notices = await noticesOf(x.anna);
    expect(notices.map((n) => n.type)).toEqual(["activity.added"]);
  });

  it("activity.moved: once per version to the roster's guardians; not after it started, nor three weeks ahead", async () => {
    const x = await team();
    const run = fanoutTask({ db: t.db, channels: { email: true, push: true } });
    const soon = await activity(x, 3 * DAY);
    await run({ kind: "activity", clubId: x.club, activityId: soon }, helpers);
    await run({ kind: "activity", clubId: x.club, activityId: soon }, helpers);
    await t.query("admin", "UPDATE activities SET sequence = sequence + 1 WHERE id = $1", [soon]);
    await run({ kind: "activity", clubId: x.club, activityId: soon }, helpers);
    const far = await activity(x, 21 * DAY);
    await run({ kind: "activity", clubId: x.club, activityId: far }, helpers);
    const past = await activity(x, -HOUR);
    await run({ kind: "activity", clubId: x.club, activityId: past }, helpers);
    expect(await types(x.anna)).toEqual(["activity.moved", "activity.moved"]);
    expect(await types(x.nils)).toEqual(["activity.moved", "activity.moved"]);
    expect(await types(x.gunilla)).toEqual([]);
  });

  it("series.changed: the members' guardians when a session is within two weeks", async () => {
    const x = await team();
    const series = uuidv7();
    await t.query(
      "admin",
      `INSERT INTO activity_series (id, club_id, kind, title, slots, starts_on, ends_on, created_by_person_id)
       VALUES ($1, $2, 'training', 'Träning', '[]', current_date, current_date + 60, $3)`,
      [series, x.club, x.coach],
    );
    await t.query(
      "admin",
      `INSERT INTO activity_series_groups (club_id, series_id, group_id) VALUES ($1, $2, $3)`,
      [x.club, series, x.group],
    );
    const run = fanoutTask({ db: t.db, channels: { email: true, push: true } });
    // No session yet: nothing.
    await run({ kind: "series", clubId: x.club, seriesId: series }, helpers);
    expect(await types(x.anna)).toEqual([]);
    const session = await activity(x, 5 * DAY);
    await t.query("admin", "UPDATE activities SET series_id = $1 WHERE id = $2", [series, session]);
    await run({ kind: "series", clubId: x.club, seriesId: series }, helpers);
    expect(await types(x.anna)).toEqual(["series.changed"]);
    expect(await types(x.nils)).toEqual(["series.changed"]);
    expect(await types(x.gunilla)).toEqual([]);
    expect(await types(x.coach)).toEqual([]);
  });

  it("callup.removed: those no longer called up, not the relative", async () => {
    const x = await team();
    const id = await activity(x, 10 * DAY);
    await outbox.dispatch(
      t.db,
      await publish(x.club, "activity.invitees.changed", {
        clubId: x.club,
        activityId: id,
        added: [],
        removed: [x.elsa],
      }),
      [handler()],
    );
    expect(await types(x.anna)).toEqual(["callup.removed"]);
    expect(await types(x.gunilla)).toEqual([]);
    expect(await types(x.coach)).toEqual([]);
  });

  it("callup.revoked (P2.10): those told about the schedule, one notice for several sessions", async () => {
    const x = await team();
    const first = await activity(x, 3 * DAY);
    const second = await activity(x, 10 * DAY);
    await outbox.dispatch(
      t.db,
      await publish(x.club, "activity.callup.revoked", {
        clubId: x.club,
        activityIds: [second, first],
        personIds: [x.elsa],
        seriesId: null,
      }),
      [handler()],
    );
    expect(await types(x.anna)).toEqual(["callup.revoked"]);
    expect(await types(x.nils)).toEqual(["callup.revoked"]);
    expect(await types(x.gunilla)).toEqual([]);
    expect(await types(x.coach)).toEqual([]);
    // About the first session, with the count; never the reason (free text).
    const { rows } = await t.query<{ params: Record<string, unknown>; subject_id: string }>(
      "admin",
      "SELECT params, subject_id FROM notifications WHERE recipient_person_id = $1",
      [x.anna],
    );
    expect(rows[0]).toMatchObject({ subject_id: first, params: { count: 2 } });
    expect(Object.keys(rows[0]!.params)).not.toContain("reason");
  });

  it("event.published: the audience's guardians who may sign up; event.cancelled: only those registered", async () => {
    const x = await team();
    const published = await event(x);
    await outbox.dispatch(
      t.db,
      await publish(x.club, "event.changed", {
        clubId: x.club,
        eventId: published,
        change: "published",
      }),
      [handler()],
    );
    expect(await types(x.anna)).toEqual(["event.published"]);
    expect(await types(x.mikael)).toEqual(["event.published"]);
    // Nils (receive_messages, no sign_up) and Gunilla do not sign up anyone.
    expect(await types(x.nils)).toEqual([]);
    expect(await types(x.gunilla)).toEqual([]);

    const unregistered = await event(x, { status: "cancelled" });
    await outbox.dispatch(
      t.db,
      await publish(x.club, "event.changed", {
        clubId: x.club,
        eventId: unregistered,
        change: "cancelled",
      }),
      [handler()],
    );
    expect(await types(x.anna)).toEqual(["event.published"]);
    const registered = await event(x, { status: "cancelled" });
    await registration(x, registered, "confirmed", x.anna);
    await outbox.dispatch(
      t.db,
      await publish(x.club, "event.changed", {
        clubId: x.club,
        eventId: registered,
        change: "cancelled",
      }),
      [handler()],
    );
    expect(await types(x.anna)).toEqual(["event.published", "event.cancelled"]);
    expect(await types(x.nils)).toEqual([]);
  });

  it("event.published for an event sent to some players: only they hear of it (P2.7e)", async () => {
    const x = await team();
    const id = await event(x);
    // Sent to Elsa's teammates but not Elsa: her guardians are not told.
    await t.query("admin", "UPDATE events SET invitees_only = true WHERE id = $1", [id]);
    await t.query(
      "admin",
      `INSERT INTO event_invitees (club_id, event_id, person_id, invited_by_person_id)
       VALUES ($1, $2, $3, $3)`,
      [x.club, id, x.coach],
    );
    await outbox.dispatch(
      t.db,
      await publish(x.club, "event.changed", { clubId: x.club, eventId: id, change: "published" }),
      [handler()],
    );
    expect(await types(x.anna)).toEqual([]);
    expect(await types(x.mikael)).toEqual([]);
  });

  it("registrations: a new place or queue tells the other guardian, a removal everyone who may sign up", async () => {
    const x = await team();
    const e = await event(x);
    const confirmed = await registration(x, e, "confirmed", x.anna);
    await outbox.dispatch(
      t.db,
      await publish(x.club, "event.registration.changed", {
        clubId: x.club,
        eventId: e,
        registrationId: confirmed,
        personId: x.elsa,
      }),
      [handler()],
    );
    expect(await types(x.mikael)).toEqual(["event.registration.confirmed"]);
    // Anna signed up herself.
    expect(await types(x.anna)).toEqual([]);

    const other = await event(x);
    const waiting = await registration(x, other, "waitlisted", x.mikael);
    await outbox.dispatch(
      t.db,
      await publish(x.club, "event.registration.changed", {
        clubId: x.club,
        eventId: other,
        registrationId: waiting,
        personId: x.elsa,
      }),
      [handler()],
    );
    expect(await types(x.anna)).toEqual(["event.registration.waitlisted"]);

    const third = await event(x);
    const removed = await registration(x, third, "removed", x.anna, true);
    await outbox.dispatch(
      t.db,
      await publish(x.club, "event.registration.changed", {
        clubId: x.club,
        eventId: third,
        registrationId: removed,
        personId: x.elsa,
      }),
      [handler()],
    );
    expect(await types(x.anna)).toEqual([
      "event.registration.waitlisted",
      "event.registration.removed",
    ]);
    expect(await types(x.nils)).toEqual([]);
    expect(await types(x.gunilla)).toEqual([]);
  });

  it("event.offer.confirmed: a place given from the queue, to the guardians with receive_messages", async () => {
    const x = await team();
    const e = await event(x);
    const reg = await registration(x, e, "confirmed", x.anna);
    await outbox.dispatch(
      t.db,
      await publish(x.club, "event.offer.made", {
        clubId: x.club,
        eventId: e,
        registrationId: reg,
        personId: x.elsa,
        kind: "confirmed",
      }),
      [handler()],
    );
    for (const p of [x.anna, x.mikael, x.nils]) {
      expect(await types(p)).toEqual(["event.offer.confirmed"]);
    }
    expect(await types(x.gunilla)).toEqual([]);
  });

  it("event.signup.reminder: a day before sign-up closes, those who have not signed up", async () => {
    const x = await team();
    await event(x, { closesInMs: 12 * HOUR });
    const signedUp = await event(x, { closesInMs: 12 * HOUR });
    await registration(x, signedUp, "confirmed", x.anna);
    await event(x, { closesInMs: 5 * DAY });
    const remind = eventRemindersTask({ db: t.db, channels: { email: true, push: true } });
    await remind({}, helpers);
    await remind({}, helpers);
    expect(await types(x.anna)).toEqual(["event.signup.reminder"]);
    expect(await types(x.mikael)).toEqual(["event.signup.reminder"]);
    expect(await types(x.nils)).toEqual([]);
    expect(await types(x.gunilla)).toEqual([]);
  });

  it("duty.reminder and duty.swap (P2.6): those on the shift and the guardians who see their schedule", async () => {
    const x = await team();
    const shift = uuidv7();
    await t.query(
      "admin",
      `WITH dt AS (INSERT INTO duty_types (club_id, name) VALUES ($1, 'Kiosk') RETURNING id)
       INSERT INTO tasks (id, club_id, group_id, kind, title, starts_at, ends_at, duty_type_id)
       SELECT $2, $1, $3, 'duty_shift', 'Kiosk', now() + interval '12 hours',
         now() + interval '14 hours', id FROM dt`,
      [x.club, shift, x.group],
    );
    await t.query(
      "admin",
      `INSERT INTO task_assignments (club_id, task_id, person_id, counts_for_person_id)
       VALUES ($1, $2, $3, $3)`,
      [x.club, shift, x.elsa],
    );
    const remind = dutyRemindersTask({ db: t.db, channels: { email: true, push: true } });
    await remind({}, helpers);
    await remind({}, helpers);
    expect(await types(x.anna)).toEqual(["duty.reminder"]);
    expect(await types(x.mikael)).toEqual(["duty.reminder"]);
    expect(await types(x.nils)).toEqual(["duty.reminder"]);
    expect(await types(x.gunilla)).toEqual([]);
    await outbox.dispatch(
      t.db,
      await publish(x.club, "duty.changed", {
        clubId: x.club,
        kind: "swap_requested",
        shiftId: shift,
        personIds: [x.coach],
      }),
      [handler()],
    );
    expect(await types(x.coach)).toEqual(["duty.swap"]);
  });

  it("sizes.check (P2.11): in the check months, the guardians who act for a child, a teen with a login themselves, once a half-year", async () => {
    const x = await team();
    await t.query("admin", "UPDATE people SET birth_date = '2017-05-01' WHERE id = $1", [x.elsa]);
    await t.query("admin", "UPDATE people SET birth_date = '2011-01-10' WHERE id = $1", [x.nils]);
    await t.query(
      "admin",
      `INSERT INTO club_memberships (club_id, person_id, status) VALUES ($1, $2, 'active'), ($1, $3, 'active')`,
      [x.club, x.elsa, x.nils],
    );
    const at = (iso: string) =>
      sizeChecksTask({ db: t.db, channels: { email: true, push: true }, now: () => new Date(iso) });
    // Not a check month: nothing.
    await at("2026-09-03T10:00:00Z")({}, helpers);
    expect(await types(x.anna)).toEqual([]);
    await at("2026-08-03T10:00:00Z")({}, helpers);
    await at("2026-08-10T10:00:00Z")({}, helpers);
    expect(await types(x.anna)).toEqual(["sizes.check"]);
    expect(await types(x.mikael)).toEqual(["sizes.check"]);
    // The relative and the contact person do not act for Elsa.
    expect(await types(x.gunilla)).toEqual([]);
    // Nils (15, with a login) is asked himself.
    expect(await types(x.nils)).toEqual(["sizes.check"]);
  });

  it("club_creation.decided: the person who asked, nobody else", async () => {
    const x = await team();
    const id = uuidv7();
    await t.query(
      "admin",
      `INSERT INTO club_creation_requests (id, requested_by_person_id, status, name, slug, country)
       VALUES ($1, $2, 'rejected', 'Ny klubb', $3, 'SE')`,
      [id, x.anna, `ny-${id.slice(-8)}`],
    );
    await outbox.dispatch(
      t.db,
      await publish(x.club, "club_creation_request.decided", { requestId: id }),
      [handler()],
    );
    expect(await types(x.anna)).toEqual(["club_creation.decided"]);
    expect(await types(x.mikael)).toEqual([]);
    expect(await types(x.coach)).toEqual([]);
  });

  it("family.adult_ended: the former guardian, without naming the young person", async () => {
    const x = await team();
    const { rows } = await t.query<{ id: string }>(
      "admin",
      `UPDATE guardianships SET status = 'ended', valid_to = now() WHERE guardian_person_id = $1 AND ward_person_id = $2
       RETURNING id`,
      [x.mikael, x.elsa],
    );
    await outbox.dispatch(
      t.db,
      await publish(x.club, "guardianship.adult.ended", {
        guardianshipId: rows[0]!.id,
        wardPersonId: x.elsa,
      }),
      [handler()],
    );
    const notices = await noticesOf(x.mikael);
    expect(notices.map((n) => [n.type, n.about_person_ids])).toEqual([["family.adult_ended", []]]);
    expect(await types(x.anna)).toEqual([]);
  });
});

describe("privacy notices (P1.8a)", () => {
  it("membership.left reaches the club managers and registrars, about the person", async () => {
    const ids = await team();
    const event = await publish(ids.club, "membership.left", {
      clubId: ids.club,
      personId: ids.elsa,
    });
    await outbox.dispatch(t.db, event, [handler()]);
    expect(await noticesOf(ids.coach)).toMatchObject([
      { type: "membership.left", about_person_ids: [ids.elsa] },
    ]);
    expect(await noticesOf(ids.anna)).toEqual([]);
  });

  it("grant.deadline reaches those who lock the club's grant reports, nobody else (P2.7 C)", async () => {
    const ids = await team();
    // Anna is the club's registrar (club.grants.report); the coach manages the club.
    await t.query(
      "admin",
      "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'registrar')",
      [ids.club, ids.anna],
    );
    const event = await publish(ids.club, "grant.deadline.near", {
      clubId: ids.club,
      pluginId: "se.rf.lok",
      scheme: "lok",
      period: "2026-1",
      deadline: "2026-08-25",
      days: 14,
    });
    await outbox.dispatch(t.db, event, [handler()]);
    expect(await types(ids.anna)).toEqual(["grant.deadline"]);
    expect(await types(ids.coach)).toEqual([]);
    expect(await types(ids.mikael)).toEqual([]);
  });

  it("a check that ends soon reaches the person; the weekly follow-up those who follow up (P2.8)", async () => {
    const ids = await team();
    await t.query(
      "admin",
      "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'registrar')",
      [ids.club, ids.anna],
    );
    const expiring = await publish(ids.club, "background_check.expiring", {
      clubId: ids.club,
      personId: ids.coach,
      expiresOn: "2026-12-31",
      days: 60,
    });
    await outbox.dispatch(t.db, expiring, [handler()]);
    expect(await types(ids.coach)).toEqual(["background_check.expiring"]);
    expect(await types(ids.anna)).toEqual([]);
    const followUp = await publish(ids.club, "background_check.follow_up", {
      clubId: ids.club,
      missing: 1,
      expiring: 1,
      week: "2026-W48",
    });
    await outbox.dispatch(t.db, followUp, [handler()]);
    expect(await types(ids.anna)).toEqual(["background_check.follow_up"]);
    expect(await types(ids.mikael)).toEqual([]);
  });

  it("chat reports reach the safeguarding officers only; a mute reaches the person (P2.1 B)", async () => {
    const ids = await team();
    await t.query(
      "admin",
      `INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'safeguarding_officer')`,
      [ids.club, ids.anna],
    );
    const chat = uuidv7();
    const report = uuidv7();
    const mute = uuidv7();
    await t.query(
      "admin",
      `INSERT INTO chats (id, club_id, kind, name, visibility, has_children)
       VALUES ($2, $1, 'channel', 'F2016', 'open', true)`,
      [ids.club, chat],
    );
    await t.query(
      "admin",
      `INSERT INTO chat_reports (id, club_id, chat_id, reporter_person_id, reason)
       VALUES ($3, $1, $2, $4, 'bullying')`,
      [ids.club, chat, report, ids.elsa],
    );
    await t.query(
      "admin",
      `INSERT INTO chat_mutes (id, club_id, person_id, muted_by_person_id, until)
       VALUES ($3, $1, $2, $4, now() + interval '2 hours')`,
      [ids.club, ids.coach, mute, ids.anna],
    );
    const reported = await publish(ids.club, "chat.report.created", {
      clubId: ids.club,
      reportId: report,
    });
    await outbox.dispatch(t.db, reported, [handler()]);
    expect(await noticesOf(ids.anna)).toMatchObject([
      { type: "chat.report.received", subject_id: report, about_person_ids: [] },
    ]);
    // The club manager is no safeguarding officer.
    expect(await noticesOf(ids.coach)).toEqual([]);
    const muted = await publish(ids.club, "chat.member.muted", {
      clubId: ids.club,
      muteId: mute,
      personId: ids.coach,
    });
    await outbox.dispatch(t.db, muted, [handler()]);
    expect(await noticesOf(ids.coach)).toMatchObject([{ type: "chat.member.muted" }]);
  });

  it("chat.message: once per chat until read, to members whose push is on, never the sender (P2.1 C)", async () => {
    const ids = await team();
    const chat = uuidv7();
    await t.query(
      "admin",
      `INSERT INTO chats (id, club_id, kind, name, visibility, has_children)
       VALUES ($2, $1, 'channel', 'F2016', 'open', true)`,
      [ids.club, chat],
    );
    await t.query(
      "admin",
      `INSERT INTO chat_members (club_id, chat_id, person_id, reason, push) VALUES
         ($1, $2, $3, 'group', 'all'), ($1, $2, $4, 'group', 'all'), ($1, $2, $5, 'group', 'off')`,
      [ids.club, chat, ids.coach, ids.anna, ids.mikael],
    );
    const send = async (body: string) => {
      const { rows } = await t.query<{ id: string }>(
        "admin",
        `INSERT INTO chat_messages (club_id, chat_id, sender_person_id, body)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [ids.club, chat, ids.coach, body],
      );
      const event = await publish(ids.club, "chat.message.created", {
        clubId: ids.club,
        chatId: chat,
        messageId: rows[0]!.id,
      });
      await outbox.dispatch(t.db, event, [handler()]);
      return rows[0]!.id;
    };
    await send("Träning 17");
    const second = await send("Ta med vatten");
    expect(await noticesOf(ids.anna)).toMatchObject([{ type: "chat.message", subject_id: chat }]);
    expect(await noticesOf(ids.coach)).toEqual([]);
    expect(await noticesOf(ids.mikael)).toEqual([]);
    // Once Anna has read, the next message is news again.
    await t.query(
      "admin",
      "UPDATE chat_members SET last_read_message_id = $3 WHERE chat_id = $1 AND person_id = $2",
      [chat, ids.anna, second],
    );
    await send("Matchen flyttad");
    expect(await noticesOf(ids.anna)).toHaveLength(2);
  });

  it("document.added reaches the file's audience with guardians who receive messages, not the uploader (P2.2 B)", async () => {
    const ids = await team();
    const { rows: audience } = await t.query<{ id: string }>(
      "admin",
      "INSERT INTO audiences (club_id) VALUES ($1) RETURNING id",
      [ids.club],
    );
    await t.query(
      "admin",
      "INSERT INTO audience_entries (club_id, audience_id, kind, group_id) VALUES ($1, $2, 'group', $3)",
      [ids.club, audience[0]!.id, ids.group],
    );
    const { rows: folder } = await t.query<{ id: string }>(
      "admin",
      `INSERT INTO document_folders (club_id, group_id, name, audience_id)
       VALUES ($1, $2, 'Matchschema', $3) RETURNING id`,
      [ids.club, ids.group, audience[0]!.id],
    );
    const documentId = uuidv7();
    const versionId = uuidv7();
    await t.query(
      "admin",
      `INSERT INTO documents (id, club_id, folder_id, group_id, name, created_by_person_id)
       VALUES ($1, $2, $3, $4, 'Vår.pdf', $5)`,
      [documentId, ids.club, folder[0]!.id, ids.group, ids.coach],
    );
    await t.query(
      "admin",
      `INSERT INTO document_versions (id, club_id, document_id, group_id, number, object_key, file_name,
         size, content_type, status, uploaded_by_person_id, notify)
       VALUES ($1, $2, $3, $4, 1, $6, 'Vår.pdf', 10, 'application/pdf', 'clean', $5, true)`,
      [versionId, ids.club, documentId, ids.group, ids.coach, `documents/x/${versionId}`],
    );
    await t.query(
      "admin",
      "UPDATE documents SET current_version_id = $2, published_at = now(), delete_after = current_date + 5 WHERE id = $1",
      [documentId, versionId],
    );
    const event = await publish(ids.club, "document.published", {
      clubId: ids.club,
      documentId,
      versionId,
    });
    await outbox.dispatch(t.db, event, [handler()]);
    for (const person of [ids.anna, ids.mikael, ids.nils]) {
      expect(await noticesOf(person)).toMatchObject([
        { type: "document.added", subject_id: documentId },
      ]);
    }
    expect(await noticesOf(ids.gunilla)).toEqual([]);
    expect(await noticesOf(ids.coach)).toEqual([]);

    const soon = await publish(ids.club, "document.deletion_soon", {
      clubId: ids.club,
      documentId,
    });
    await outbox.dispatch(t.db, soon, [handler()]);
    expect(await noticesOf(ids.coach)).toMatchObject([
      { type: "document.deletion_soon", subject_id: documentId },
    ]);
  });

  it("assignment.ended reaches the club managers, not the person who stepped down", async () => {
    const ids = await team();
    const event = await publish(ids.club, "assignment.ended", {
      clubId: ids.club,
      personId: ids.anna,
      kind: "group_function",
      groupId: ids.group,
    });
    await outbox.dispatch(t.db, event, [handler()]);
    expect(await noticesOf(ids.coach)).toMatchObject([{ type: "assignment.ended" }]);
    expect(await noticesOf(ids.anna)).toEqual([]);
  });

  it("payment.needs_attention reaches whoever manages the club's payments, once per payment or refund", async () => {
    const ids = await team();
    await t.query(
      "admin",
      "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'treasurer')",
      [ids.club, ids.gunilla],
    );
    const [paymentId, refundId] = [randomUUID(), randomUUID()];
    // Told about the payment, told again, and about a refund of it.
    for (const refund of [null, null, refundId]) {
      const event = await publish(ids.club, "payment.needs_attention", {
        clubId: ids.club,
        paymentId,
        refundId: refund,
      });
      await outbox.dispatch(t.db, event, [handler()]);
    }
    expect(await noticesOf(ids.gunilla)).toMatchObject([
      { type: "payment.needs_attention", subject_id: paymentId },
      { type: "payment.needs_attention", subject_id: paymentId },
    ]);
    // A club manager without that permission, and the members, are not told.
    for (const person of [ids.coach, ids.anna]) expect(await noticesOf(person)).toEqual([]);
  });

  it("a new privacy policy reaches the members and the full guardians of members", async () => {
    const ids = await team();
    await t.query(
      "admin",
      `INSERT INTO club_memberships (club_id, person_id, status) VALUES ($1, $2, 'active'), ($1, $3, 'active')`,
      [ids.club, ids.elsa, ids.coach],
    );
    const policyId = uuidv7();
    const event = await publish(ids.club, "club.privacy_policy.published", {
      clubId: ids.club,
      policyId,
    });
    await outbox.dispatch(t.db, event, [handler()]);
    for (const person of [ids.coach, ids.anna, ids.mikael]) {
      expect(await noticesOf(person)).toMatchObject([{ type: "club.privacy_policy.updated" }]);
    }
    // A relative and a contact person are not told.
    expect(await noticesOf(ids.gunilla)).toEqual([]);
    expect(await noticesOf(ids.nils)).toEqual([]);
  });
});

describe("waiting-list notices (P1.10a)", () => {
  it("waitlist.entry.closed reaches whoever applied, about the applicant, with the reason", async () => {
    const ids = await team();
    // Anna applied for Elsa (no login of her own).
    const { rows } = await t.query<{ id: string }>(
      "admin",
      `INSERT INTO group_waitlist_entries
         (club_id, group_id, person_id, requested_by_person_id, status, closed_reason)
       VALUES ($1, $2, $3, $4, 'removed', 'group_archived') RETURNING id`,
      [ids.club, ids.group, ids.elsa, ids.anna],
    );
    const event = await publish(ids.club, "waitlist.entry.closed", {
      clubId: ids.club,
      entryId: rows[0]!.id,
    });
    await outbox.dispatch(t.db, event, [handler()]);
    expect(await noticesOf(ids.anna)).toMatchObject([
      { type: "waitlist.entry.closed", about_person_ids: [ids.elsa] },
    ]);
    const { rows: params } = await t.query<{ params: Record<string, string> }>(
      "admin",
      "SELECT params FROM notifications WHERE recipient_person_id = $1",
      [ids.anna],
    );
    expect(params[0]!.params).toEqual({ group: "F2016", closedReason: "group_archived" });
    expect(await noticesOf(ids.mikael)).toEqual([]);
    expect(await noticesOf(ids.coach)).toEqual([]);
  });

  // P1.10b: recipients per type. Anna applied for Elsa; Mikael is the other
  // full guardian; Gunilla (relative) and Nils (contact person) are not told.
  async function entry(ids: Awaited<ReturnType<typeof team>>, status = "waiting") {
    const { rows } = await t.query<{ id: string }>(
      "admin",
      `INSERT INTO group_waitlist_entries
         (club_id, group_id, person_id, requested_by_person_id, status, offered_at, offer_expires_at)
       VALUES ($1, $2, $3, $4, $5,
         CASE WHEN $5 = 'offered' THEN now() END,
         CASE WHEN $5 IN ('offered', 'expired') THEN now() + interval '3 days' END)
       RETURNING id`,
      [ids.club, ids.group, ids.elsa, ids.anna, status],
    );
    return rows[0]!.id;
  }

  it("waitlist.entry.received reaches the owners of the group or its ancestors, not the managers then", async () => {
    const ids = await team();
    await t.query(
      "admin",
      `INSERT INTO group_owners (club_id, group_id, person_id) VALUES ($1, $2, $3)`,
      [ids.club, ids.group, ids.gunilla],
    );
    const entryId = await entry(ids);
    const event = await publish(ids.club, "waitlist.entry.created", { clubId: ids.club, entryId });
    await outbox.dispatch(t.db, event, [handler()]);
    expect(await noticesOf(ids.gunilla)).toMatchObject([
      { type: "waitlist.entry.received", about_person_ids: [ids.elsa], subject_id: ids.group },
    ]);
    expect(await noticesOf(ids.coach)).toEqual([]);
  });

  it.each([
    ["waitlist.entry.created", "waiting", false],
    ["waitlist.offer.expired", "expired", false],
    ["waitlist.admitted", "admitted", false],
    ["waitlist.offer.sent", "offered", true],
  ] as const)(
    "%s reaches the requester (and for offers the full guardians)",
    async (type, status, guardians) => {
      const ids = await team();
      const entryId = await entry(ids, status);
      const event = await publish(ids.club, type, { clubId: ids.club, entryId });
      await outbox.dispatch(t.db, event, [handler()]);
      expect(await noticesOf(ids.anna)).toMatchObject([{ type, about_person_ids: [ids.elsa] }]);
      expect(await noticesOf(ids.mikael)).toHaveLength(guardians ? 1 : 0);
      expect(await noticesOf(ids.gunilla)).toEqual([]);
      expect(await noticesOf(ids.nils)).toEqual([]);
      // P1.14: a new application reaches those who may admit (no owners: the club manager).
      expect((await noticesOf(ids.coach)).map((n) => n.type)).toEqual(
        type === "waitlist.entry.created" ? ["waitlist.entry.received"] : [],
      );
      if (type === "waitlist.offer.sent") {
        const { rows } = await t.query<{ params: Record<string, string> }>(
          "admin",
          "SELECT params FROM notifications WHERE recipient_person_id = $1",
          [ids.anna],
        );
        expect(rows[0]!.params).toMatchObject({ group: "F2016", timeZone: "Europe/Stockholm" });
        expect(rows[0]!.params.deadline).toBeTruthy();
      }
    },
  );
});

describe("announcements (P2.3)", () => {
  /** An announcement of team F2016 by its coach, sent (or scheduled), to the group. */
  async function announcement(
    x: Awaited<ReturnType<typeof team>>,
    options: { channels: string[]; important?: boolean; scheduledAt?: Date } = {
      channels: ["board", "push", "email"],
    },
  ): Promise<string> {
    const audience = uuidv7();
    const id = uuidv7();
    await t.query("admin", "INSERT INTO audiences (id, club_id) VALUES ($1, $2)", [
      audience,
      x.club,
    ]);
    await t.query(
      "admin",
      "INSERT INTO audience_entries (club_id, audience_id, kind, group_id) VALUES ($1, $2, 'group', $3)",
      [x.club, audience, x.group],
    );
    await t.query(
      "admin",
      `INSERT INTO announcements (id, club_id, group_id, audience_id, title, body, channels, important,
         scheduled_at, sent_at, created_by_person_id)
       VALUES ($1, $2, $3, $4, 'Planen är stängd 🎉', 'Ingen träning **tisdag**. ❄️', $5, $6, $7, $8, $9)`,
      [
        id,
        x.club,
        x.group,
        audience,
        `{${options.channels.join(",")}}`,
        options.important ?? false,
        options.scheduledAt ?? null,
        options.scheduledAt ? null : new Date(),
        x.coach,
      ],
    );
    return id;
  }
  const noon = () => {
    const at = new Date();
    at.setUTCHours(11, 0, 0, 0);
    return at;
  };

  it("reaches the group and the guardians who receive messages, never the writer; email has the text", async () => {
    const x = await team();
    const id = await announcement(x);
    const event = await publish(x.club, "announcement.sent", {
      clubId: x.club,
      announcementId: id,
    });
    await outbox.dispatch(t.db, event, [handler(noon())]);
    for (const p of [x.anna, x.mikael, x.nils]) {
      expect((await noticesOf(p)).map((n) => [n.type, n.subject_id])).toEqual([
        ["announcement.sent", id],
      ]);
    }
    expect(await noticesOf(x.gunilla)).toEqual([]);
    expect(await noticesOf(x.coach)).toEqual([]);
    // Anna has the app: push only (no_app); Mikael has none: email at once.
    expect(await deliveriesOf(x.anna)).toEqual([
      { channel: "push", status: "queued", digest: false },
    ]);
    expect(await deliveriesOf(x.mikael)).toEqual([
      { channel: "email", status: "queued", digest: false },
    ]);
    const { rows } = await t.query<{
      recipient_count: number;
      email_count: number;
      push_count: number;
    }>(
      "admin",
      "SELECT recipient_count, email_count, push_count FROM announcements WHERE id = $1",
      [id],
    );
    // Elsa, Anna, Mikael and Nils (the coach wrote it).
    expect(rows[0]).toEqual({ recipient_count: 4, email_count: 2, push_count: 1 });

    const { deps, mail, push } = delivery();
    // Delivered by the same clock the notices were created with.
    const later = new Date(Math.max(Date.now(), noon().getTime()) + 1000);
    await deliverEmails(deps, later);
    const toMikael = mail.sent.find((m) => m.to.includes(x.mikael.slice(-12)))!;
    expect(toMikael.subject).toBe("F2016: Planen är stängd 🎉");
    expect(toMikael.text).toContain("Announcement from F2016");
    expect(toMikael.text).toContain("Ingen träning **tisdag**. ❄️");
    expect(toMikael.headers?.["List-Unsubscribe"]).toBeDefined();
    // Push carries no text of the announcement.
    await deliverPush(deps, later);
    const pushed = JSON.stringify(push.sent);
    expect(pushed).toContain("F2016");
    expect(pushed).not.toContain("Planen");
  });

  it("emails an important one whatever the category setting", async () => {
    const x = await team();
    await t.query(
      "admin",
      `UPDATE accounts SET notification_settings = '{"categories":{"announcements":{"email":"never"}}}'
       WHERE person_id = ANY($1)`,
      [[x.anna, x.mikael]],
    );
    const id = await announcement(x, { channels: ["board", "email"], important: true });
    const event = await publish(x.club, "announcement.sent", {
      clubId: x.club,
      announcementId: id,
    });
    await outbox.dispatch(t.db, event, [handler(noon())]);
    expect(await deliveriesOf(x.anna)).toEqual([
      { channel: "email", status: "queued", digest: false },
    ]);
    expect(await deliveriesOf(x.mikael)).toEqual([
      { channel: "email", status: "queued", digest: false },
    ]);
    expect((await noticesOf(x.anna))[0]?.type).toBe("announcement.important");
  });

  it("stops what is not delivered when withdrawn", async () => {
    const x = await team();
    const id = await announcement(x, { channels: ["email"] });
    const sent = await publish(x.club, "announcement.sent", { clubId: x.club, announcementId: id });
    await outbox.dispatch(t.db, sent, [handler(noon())]);
    await t.query("admin", "UPDATE announcements SET withdrawn_at = now() WHERE id = $1", [id]);
    const withdrawn = await publish(x.club, "announcement.withdrawn", {
      clubId: x.club,
      announcementId: id,
    });
    await outbox.dispatch(t.db, withdrawn, [handler(noon())]);
    expect(await deliveriesOf(x.mikael)).toEqual([
      { channel: "email", status: "skipped", digest: false },
    ]);
  });

  it("sends scheduled ones when their time has come", async () => {
    const x = await team();
    const due = await announcement(x, {
      channels: ["board"],
      scheduledAt: new Date(Date.now() - 60_000),
    });
    const later = await announcement(x, {
      channels: ["board"],
      scheduledAt: new Date(Date.now() + DAY),
    });
    expect(await runDueAnnouncements(t.db)).toBeGreaterThanOrEqual(1);
    const { rows } = await t.query<{ id: string; sent: boolean }>(
      "admin",
      "SELECT id, sent_at IS NOT NULL AS sent FROM announcements WHERE id = ANY($1) ORDER BY id",
      [[due, later]],
    );
    expect(new Map(rows.map((r) => [r.id, r.sent]))).toEqual(
      new Map([
        [due, true],
        [later, false],
      ]),
    );
    const { rows: events } = await t.query<{ type: string }>(
      "admin",
      "SELECT type FROM outbox.events WHERE payload->>'announcementId' = $1",
      [due],
    );
    expect(events.map((e) => e.type)).toEqual(["announcement.sent"]);
  });
});
