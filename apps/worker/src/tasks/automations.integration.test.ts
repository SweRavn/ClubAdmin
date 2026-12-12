// SPDX-License-Identifier: AGPL-3.0-only
// Automations in the worker (P3.18, ADR 0066) against PostgreSQL: an event
// adds one run per installation and occurrence (a redelivered event adds
// none) and wakes the runner; a group filter is met or not; what an
// automation did, and bulk changes, trigger nothing; a message's notice
// reaches the guardians who receive messages, never a relative; a paused
// installation tells the club's automation managers.

import { outbox } from "@clubadmin/db";
import { createTestDatabase, type TestDatabase } from "@clubadmin/db/testing";
import { uuidv7 } from "@clubadmin/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { notificationsHandler } from "../notifications/handler.ts";
import { automationsHandler } from "./automations.ts";

let t: TestDatabase;

beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await t?.drop();
});

const welcome = (key: string, trigger: object) => ({
  schemaVersion: 1,
  key,
  version: "1.0.0",
  name: { sv: "Välkommen" },
  description: { sv: "Välkommen" },
  trigger,
  steps: [
    {
      action: "message",
      to: "subject",
      title: { sv: "Välkommen till {club_name}" },
      body: { sv: "Hej {person_givenName}!" },
    },
  ],
});

/**
 * A club with a manager, team P2016, Elsa (a child) with her parent Anna
 * (receives messages) and her grandmother Gunilla (view_schedule only), and
 * two installations: welcome on joining, and on joining team P2016.
 */
async function club() {
  const ids = {
    club: uuidv7(),
    group: uuidv7(),
    otherGroup: uuidv7(),
    manager: uuidv7(),
    elsa: uuidv7(),
    anna: uuidv7(),
    gunilla: uuidv7(),
    joined: uuidv7(),
    team: uuidv7(),
  };
  const s = await t.connect("admin");
  try {
    await s.query("BEGIN");
    await s.query(
      `INSERT INTO people (id, given_name, family_name) VALUES
        ($1, 'Kim', 'Ordförande'), ($2, 'Elsa', 'Lind'), ($3, 'Anna', 'Lind'), ($4, 'Gunilla', 'Berg')`,
      [ids.manager, ids.elsa, ids.anna, ids.gunilla],
    );
    for (const person of [ids.manager, ids.anna, ids.gunilla]) {
      await s.query(
        `INSERT INTO accounts (person_id, email, email_verified_at, locale) VALUES ($1, $2, now(), 'sv')`,
        [person, `p-${person.slice(-12)}@example.test`],
      );
    }
    await s.query(
      `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
       VALUES ($1, 'Auto IF', $2, 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK')`,
      [ids.club, `auto-${ids.club.slice(-8)}`],
    );
    await s.query(
      `INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'club_manager')`,
      [ids.club, ids.manager],
    );
    await s.query(
      `INSERT INTO groups (id, club_id, kind, name) VALUES ($1, $3, 'team', 'P2016'), ($2, $3, 'team', 'F2016')`,
      [ids.group, ids.otherGroup, ids.club],
    );
    await s.query(
      `INSERT INTO guardianships (guardian_person_id, ward_person_id, kind, rights) VALUES
        ($1, $3, 'parent', '{act_on_behalf,receive_messages,view_schedule,sign_up}'),
        ($2, $3, 'relative', '{view_schedule}')`,
      [ids.anna, ids.gunilla, ids.elsa],
    );
    for (const [installationId, key, trigger] of [
      [ids.joined, `clubadmin.test-joined-${ids.club.slice(-8)}`, { key: "member.joined" }],
      [
        ids.team,
        `clubadmin.test-team-${ids.club.slice(-8)}`,
        { key: "group.member.added", group: ids.group },
      ],
    ] as const) {
      const applet = uuidv7();
      const version = uuidv7();
      await s.query(
        `INSERT INTO applets (id, key, status, trigger_key, listed_at) VALUES ($1, $2, 'approved', $3, now())`,
        [applet, key, trigger.key],
      );
      await s.query(
        `INSERT INTO applet_versions (id, applet_id, version, manifest, checksum)
         VALUES ($1, $2, '1.0.0', $3, repeat('0', 64))`,
        [version, applet, JSON.stringify(welcome(key, trigger))],
      );
      await s.query(
        `INSERT INTO automation_installations (id, club_id, applet_version_id, trigger_key, name, run_as_person_id)
         VALUES ($1, $2, $3, $4, 'Välkommen', $5)`,
        [installationId, ids.club, version, trigger.key, ids.manager],
      );
    }
    await s.query("COMMIT");
  } finally {
    await s.end();
  }
  return ids;
}

const publish = (
  clubId: string,
  type: Parameters<typeof outbox.publish>[1],
  payload: object,
  causedBy?: string,
) =>
  t.db.withSystem("test", { clubId, ...(causedBy ? { causedBy } : {}) }, (tx) =>
    outbox.publish(tx, type, payload as never),
  );

async function runsOf(installationId: string) {
  const { rows } = await t.query<{
    status: string;
    subject_person_id: string;
    occurrence_key: string;
  }>(
    "admin",
    `SELECT status, subject_person_id, occurrence_key FROM automation_runs
     WHERE installation_id = $1 ORDER BY id`,
    [installationId],
  );
  return rows;
}

async function noticesOf(personId: string) {
  const { rows } = await t.query<{ type: string; about_person_ids: string[]; params: object }>(
    "admin",
    "SELECT type, about_person_ids, params FROM notifications WHERE recipient_person_id = $1 ORDER BY id",
    [personId],
  );
  return rows;
}

describe("events", () => {
  it("add one run per installation and occurrence, and wake the runner", async () => {
    const x = await club();
    const membershipId = uuidv7();
    const payload = { clubId: x.club, personId: x.elsa, membershipId };
    for (let i = 0; i < 2; i += 1) {
      // A redelivered or repeated event is the same occurrence.
      await outbox.dispatch(t.db, await publish(x.club, "member.joined", payload), [
        automationsHandler(),
      ]);
    }
    expect(await runsOf(x.joined)).toEqual([
      {
        status: "scheduled",
        subject_person_id: x.elsa,
        occurrence_key: `membership:${membershipId}`,
      },
    ]);
    expect(await runsOf(x.team)).toEqual([]);
    const { rows } = await t.query<{ n: number }>(
      "admin",
      "SELECT count(*)::int AS n FROM graphile_worker.jobs WHERE task_identifier = 'automations:run'",
    );
    expect(rows[0]?.n).toBeGreaterThanOrEqual(1);
  });

  it("meet the trigger's group filter or not", async () => {
    const x = await club();
    for (const groupId of [x.otherGroup, x.group]) {
      const event = await publish(x.club, "group.member.added", {
        clubId: x.club,
        groupId,
        personId: x.elsa,
        membershipId: uuidv7(),
      });
      await outbox.dispatch(t.db, event, [automationsHandler()]);
    }
    expect((await runsOf(x.team)).map((r) => r.subject_person_id)).toEqual([x.elsa]);
  });

  it("trigger nothing when an automation or a bulk change caused them", async () => {
    const x = await club();
    for (const causedBy of [`automation:${uuidv7()}`, "bulk:import"]) {
      const event = await publish(
        x.club,
        "member.joined",
        { clubId: x.club, personId: x.elsa, membershipId: uuidv7() },
        causedBy,
      );
      await outbox.dispatch(t.db, event, [automationsHandler()]);
    }
    expect(await runsOf(x.joined)).toEqual([]);
  });
});

describe("watched items (P3.19)", () => {
  it("add a run per item, meeting the installation's source and keyword filters", async () => {
    const x = await club();
    const [sourceA, sourceB, filtered, all] = [uuidv7(), uuidv7(), uuidv7(), uuidv7()];
    const items = { bidrag: uuidv7(), cup: uuidv7(), other: uuidv7() };
    const s = await t.connect("admin");
    try {
      await s.query(
        `INSERT INTO watch_sources (id, kind, url, added_by_club_id) VALUES
          ($1, 'feed', $3, $5), ($2, 'feed', $4, $5)`,
        [
          sourceA,
          sourceB,
          `https://a.example.org/${sourceA}.xml`,
          `https://b.example.org/${sourceB}.xml`,
          x.club,
        ],
      );
      await s.query(
        `INSERT INTO watch_items (id, source_id, guid, title, sort_at, categories) VALUES
          ($1, $4, 'g1', 'Nya regler för BIDRAG', now(), '{}'),
          ($2, $4, 'g2', 'Cupresultat', now(), '{}'),
          ($3, $5, 'g3', 'Bidrag till alla', now(), '{}')`,
        [items.bidrag, items.cup, items.other, sourceA, sourceB],
      );
      for (const [installationId, trigger] of [
        [filtered, { key: "watch.item", source: sourceA, keyword: "bidrag" }],
        [all, { key: "watch.item" }],
      ] as const) {
        const applet = uuidv7();
        const version = uuidv7();
        const key = `clubadmin.test-watch-${installationId.slice(-8)}`;
        await s.query(
          `INSERT INTO applets (id, key, status, trigger_key, listed_at) VALUES ($1, $2, 'approved', 'watch.item', now())`,
          [applet, key],
        );
        await s.query(
          `INSERT INTO applet_versions (id, applet_id, version, manifest, checksum)
           VALUES ($1, $2, '1.0.0', $3, repeat('0', 64))`,
          [
            version,
            applet,
            JSON.stringify({
              schemaVersion: 1,
              key,
              version: "1.0.0",
              name: { sv: "Nyheter" },
              description: { sv: "Nyheter" },
              trigger,
              steps: [
                {
                  action: "announcement",
                  audience: "club",
                  title: { sv: "{item_title}" },
                  body: { sv: "{item_summary} {item_link}" },
                },
              ],
            }),
          ],
        );
        await s.query(
          `INSERT INTO automation_installations (id, club_id, applet_version_id, trigger_key, name, run_as_person_id)
           VALUES ($1, $2, $3, 'watch.item', 'Nyheter', $4)`,
          [installationId, x.club, version, x.manager],
        );
      }
    } finally {
      await s.end();
    }
    const events = [
      [items.bidrag, sourceA],
      [items.cup, sourceA],
      [items.other, sourceB],
      // Redelivered: the same occurrence.
      [items.bidrag, sourceA],
    ];
    for (const [itemId, sourceId] of events) {
      const event = await publish(x.club, "watch.item.new", { clubId: x.club, itemId, sourceId });
      await outbox.dispatch(t.db, event, [automationsHandler()]);
    }
    expect((await runsOf(filtered)).map((r) => r.occurrence_key)).toEqual([
      `watch_item:${items.bidrag}`,
    ]);
    expect((await runsOf(all)).map((r) => r.occurrence_key).sort()).toEqual(
      [items.bidrag, items.cup, items.other].map((id) => `watch_item:${id}`).sort(),
    );
    const { rows } = await t.query<{ subject_type: string; context: object }>(
      "admin",
      "SELECT subject_type, context FROM automation_runs WHERE installation_id = $1",
      [filtered],
    );
    expect(rows).toEqual([
      { subject_type: "club", context: { itemId: items.bidrag, sourceId: sourceA } },
    ]);
  });
});

describe("notices", () => {
  const handler = () =>
    notificationsHandler({
      channels: { email: true, push: true },
      mail: { webUrl: "https://clubadmin.test", invitationTokenKey: undefined },
    });

  it("reach the guardians who receive messages about the child, never the relative", async () => {
    const x = await club();
    const runId = uuidv7();
    const messageId = uuidv7();
    await t.query(
      "admin",
      `INSERT INTO automation_runs (id, club_id, installation_id, occurrence_key, subject_type,
         subject_id, subject_person_id, status)
       VALUES ($1, $2, $3, 'k', 'person', $4, $4, 'done')`,
      [runId, x.club, x.joined, x.elsa],
    );
    await t.query(
      "admin",
      `INSERT INTO automation_messages (id, club_id, run_id, step, kind, title, body, "values", about_person_id)
       VALUES ($1, $2, $3, 0, 'subject', '{"sv":"Välkommen"}', '{"sv":"Hej"}', $4, $5)`,
      [
        messageId,
        x.club,
        runId,
        JSON.stringify({ titles: { sv: "Välkommen till Auto IF" } }),
        x.elsa,
      ],
    );
    const event = await publish(x.club, "automation.messages.created", {
      clubId: x.club,
      messageIds: [messageId],
    });
    await outbox.dispatch(t.db, event, [handler()]);
    expect(await noticesOf(x.anna)).toEqual([
      {
        type: "automation.message",
        about_person_ids: [x.elsa],
        params: { titles: { sv: "Välkommen till Auto IF" } },
      },
    ]);
    expect(await noticesOf(x.gunilla)).toEqual([]);
  });

  it("tell the club's automation managers when an installation is paused", async () => {
    const x = await club();
    const event = await publish(x.club, "automation.paused", {
      clubId: x.club,
      installationId: x.joined,
    });
    await outbox.dispatch(t.db, event, [handler()]);
    expect((await noticesOf(x.manager)).map((n) => n.type)).toEqual(["automation.paused"]);
  });
});
