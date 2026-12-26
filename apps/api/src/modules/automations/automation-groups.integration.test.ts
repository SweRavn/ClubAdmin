// SPDX-License-Identifier: AGPL-3.0-only
// Automations for one group and applets from files (P3.10, ADR 0066, #33,
// #34), through the HTTP API and the runner: a team's keeper installs the
// contribution reminder for their team only, and it never reaches anyone
// outside it; an applet that would is refused; the club sees and pauses it
// without taking it over; a leader who no longer leads the group loses it.
// A new leader without a check, a season's start and a grant's deadline
// become events. A file becomes a draft nobody can install before it has
// been read. The notification settings name what the clubs send.

import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import type {
  Applet,
  AppletManifest,
  AppletPage,
  AutomationInstallation,
  AutomationInstallationList,
  AutomationRunPage,
  GroupAppletList,
  NotificationSettingsResponse,
} from "@laganda/shared";
import { clubAppletPrefix, uuidv7 } from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { subscribeToFeatures } from "../../testing/billing.ts";
import {
  buildClub,
  buildPerson,
  type BuiltClub,
  type BuiltPerson,
} from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";
import { appletsDir, loadOfficialApplets, readOfficialApplets } from "./automations.catalogue.ts";
import { AutomationsRunner } from "./automations.runner.ts";
import { AutomationsTriggers } from "./automations.triggers.ts";

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;

beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  app = await createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    ...NO_RATE_LIMITS,
  });
  await loadOfficialApplets(t.db, readOfficialApplets(appletsDir()!));
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

type Method = "GET" | "PUT" | "POST" | "PATCH" | "DELETE";

async function api(personId: string, method: Method, url: string, body?: unknown) {
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(personId)}` },
      ...(body !== undefined ? { payload: body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
}

interface Built {
  club: BuiltClub;
  team: string;
  other: string;
  keeper: BuiltPerson;
  player: BuiltPerson;
  outsider: BuiltPerson;
}

/** A club with two teams: a keeper (team manager) and a player in one, a player in the other. */
async function clubWithTeams(): Promise<Built> {
  const club = await buildClub(s);
  await subscribeToFeatures(t, [club.id], ["automations"]);
  const [keeper, player, outsider] = [
    await buildPerson(s),
    await buildPerson(s),
    await buildPerson(s),
  ];
  const team = await s.groups.createGroup(club.ctx, { name: "F2017", kind: "team" });
  const other = await s.groups.createGroup(club.ctx, { name: "P2016", kind: "team" });
  for (const p of [keeper, player, outsider]) await s.memberships.addMember(club.ctx, p.id);
  await s.memberships.addGroupMember(club.ctx, team.id, keeper.id, "team_manager");
  await s.memberships.addToGroup(club.ctx, team.id, player.id, "member");
  await s.memberships.addToGroup(club.ctx, other.id, outsider.id, "member");
  return { club, team: team.id, other: other.id, keeper, player, outsider };
}

async function run(
  b: Built,
  installationId: string,
  personId: string | null,
  context: Record<string, unknown>,
): Promise<{ status: string; reason_code: string | null }> {
  const id = uuidv7();
  await t.query(
    "admin",
    `INSERT INTO automation_runs (id, club_id, installation_id, occurrence_key, subject_type,
       subject_id, subject_person_id, context, next_step_at)
     VALUES ($1, $2, $3, $4, 'person', $5, $5, $6, now())`,
    [id, b.club.id, installationId, `test:${id}`, personId, JSON.stringify(context)],
  );
  await app.app.get(AutomationsRunner).runOne(b.club.id, id);
  const { rows } = await t.query<{ status: string; reason_code: string | null }>(
    "admin",
    "SELECT status, reason_code FROM automation_runs WHERE id = $1",
    [id],
  );
  return rows[0]!;
}

const events = async (type: string, clubId: string) =>
  (
    await t.query<{ payload: Record<string, unknown> }>(
      "admin",
      "SELECT payload FROM outbox.events WHERE type = $1 AND payload->>'clubId' = $2 ORDER BY id",
      [type, clubId],
    )
  ).rows.map((r) => r.payload);

const STEP = {
  action: "message",
  to: "subject",
  title: { sv: "Välkommen till {group_name}" },
  body: { sv: "Hej {person_givenName}!" },
};

const manifest = (over: Partial<Record<keyof AppletManifest, unknown>> = {}) => ({
  schemaVersion: 1,
  key: "someoneelse.greeting",
  version: "1.0.0",
  name: { sv: "Hälsning", en: "Greeting" },
  description: { sv: "Hälsar nya i gruppen.", en: "Greets newcomers." },
  trigger: { key: "group.member.added" },
  steps: [STEP],
  ...over,
});

async function ownApplet(b: Built, over: Parameters<typeof manifest>[0]): Promise<Applet> {
  const res = await api(b.club.manager.id, "POST", `/clubs/${b.club.id}/applets`, {
    manifest: manifest({ key: `test.applet-${uuidv7().slice(-10)}`, ...over }),
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<Applet>();
}

describe("an automation for one group", () => {
  it("is installed by the team's keeper and stays within the team", async () => {
    const b = await clubWithTeams();
    const offered = await api(b.keeper.id, "GET", `/groups/${b.team}/applets`);
    expect(offered.statusCode, offered.body).toBe(200);
    const items = offered.json<GroupAppletList>().items;
    const reminder = items.find((a) => a.key === "laganda.cash-desk-contribution-reminder")!;
    expect(reminder).toBeDefined();
    // Nothing the club alone may have: grants, checks, new members, news.
    expect(items.map((a) => a.key)).not.toContain("laganda.grant-deadline-reminder");
    expect(items.map((a) => a.key)).not.toContain("laganda.welcome-club");

    const res = await api(b.keeper.id, "POST", `/groups/${b.team}/automations`, {
      appletVersionId: reminder.versionId,
    });
    expect(res.statusCode, res.body).toBe(201);
    const installed = res.json<AutomationInstallation>();
    expect(installed.group).toEqual({ id: b.team, name: "F2017" });
    // The group left open is the group itself.
    expect(installed.parameters.group).toBe(b.team);
    expect(installed.runAs?.id).toBe(b.keeper.id);

    // Another team in the settings is refused, and so is the other team's page.
    const wrong = await api(b.keeper.id, "PATCH", `/groups/${b.team}/automations/${installed.id}`, {
      parameters: { ...installed.parameters, group: b.other },
    });
    expect(wrong.statusCode, wrong.body).toBe(400);
    expect((await api(b.keeper.id, "GET", `/groups/${b.other}/automations`)).statusCode).toBe(403);
    expect(
      (await api(b.club.manager.id, "GET", `/groups/${b.other}/automations/${installed.id}`))
        .statusCode,
    ).toBe(404);

    expect(await run(b, installed.id, b.player.id, { groupId: b.team })).toEqual({
      status: "done",
      reason_code: null,
    });
    // Neither the other team's happenings nor its people, whatever the run says.
    for (const [person, group] of [
      [b.outsider.id, b.other],
      [b.outsider.id, b.team],
    ] as const) {
      expect((await run(b, installed.id, person, { groupId: group })).status).toBe("skipped");
    }
    const { rows } = await t.query<{ about_person_id: string }>(
      "admin",
      `SELECT m.about_person_id FROM automation_messages m JOIN automation_runs r ON r.id = m.run_id
       WHERE r.installation_id = $1`,
      [installed.id],
    );
    expect(rows).toEqual([{ about_person_id: b.player.id }]);
  });

  it("is refused where it would reach beyond the group", async () => {
    const b = await clubWithTeams();
    const role = (
      await t.query<{ id: string }>(
        "admin",
        "SELECT id FROM roles WHERE club_id = $1 AND template_key = 'registrar'",
        [b.club.id],
      )
    ).rows[0]!.id;
    const text = { sv: "Text" };
    const bad: Parameters<typeof manifest>[0][] = [
      { trigger: { key: "member.joined" }, steps: [{ ...STEP, title: text }] },
      { steps: [{ action: "notify", to: { role }, title: text, body: text }] },
      { steps: [{ action: "announcement", audience: "club", title: text, body: text }] },
      {
        steps: [{ action: "announcement", audience: { group: b.other }, title: text, body: text }],
      },
      {
        steps: [
          {
            action: "announcement",
            audience: { group: "trigger" },
            title: text,
            body: text,
            send: true,
          },
        ],
      },
      { steps: [{ action: "notify", to: { groupOwners: b.other }, title: text, body: text }] },
      { conditions: [{ kind: "in_group", group: b.other }] },
      { conditions: [{ kind: "has_role", role }] },
    ];
    const refused: number[] = [];
    for (const over of bad) {
      const applet = await ownApplet(b, over);
      const res = await api(b.club.manager.id, "POST", `/clubs/${b.club.id}/automations`, {
        appletVersionId: applet.versions[0]!.id,
        groupId: b.team,
      });
      refused.push(res.statusCode);
      expect(res.body).toContain("automation_group_scope");
    }
    expect(refused).toEqual(bad.map(() => 400));
    // A group of another club is not found.
    const applet = await ownApplet(b, {});
    const foreign = await clubWithTeams();
    const res = await api(b.club.manager.id, "POST", `/clubs/${b.club.id}/automations`, {
      appletVersionId: applet.versions[0]!.id,
      groupId: foreign.team,
    });
    expect(res.statusCode).toBe(404);
  });

  it("covers the teams of a section, and prepares announcements without sending them", async () => {
    const b = await clubWithTeams();
    const section = await s.groups.createGroup(b.club.ctx, { name: "Fotboll", kind: "section" });
    await t.query("admin", "UPDATE groups SET parent_group_id = $1 WHERE id = $2", [
      section.id,
      b.team,
    ]);
    const applet = await ownApplet(b, {
      steps: [
        {
          action: "announcement",
          audience: { group: "trigger" },
          title: { sv: "Ny i {group_name}" },
          body: { sv: "Vi har fått en ny lagkamrat." },
        },
      ],
    });
    const res = await api(b.club.manager.id, "POST", `/clubs/${b.club.id}/automations`, {
      appletVersionId: applet.versions[0]!.id,
      groupId: section.id,
    });
    expect(res.statusCode, res.body).toBe(201);
    const id = res.json<AutomationInstallation>().id;
    expect((await run(b, id, b.player.id, { groupId: b.team })).status).toBe("done");
    expect((await run(b, id, b.outsider.id, { groupId: b.other })).status).toBe("skipped");
    const { rows } = await t.query<{ group_id: string; sent: boolean }>(
      "admin",
      "SELECT group_id, sent_at IS NOT NULL AS sent FROM announcements WHERE club_id = $1",
      [b.club.id],
    );
    expect(rows).toEqual([{ group_id: b.team, sent: false }]);
  });

  it("is linked from the group for those who may, not for players", async () => {
    const b = await clubWithTeams();
    const link = async (personId: string) =>
      (await api(personId, "GET", `/groups/${b.team}`)).json<{ canManageAutomations?: boolean }>()
        .canManageAutomations;
    expect(await link(b.keeper.id)).toBe(true);
    expect(await link(b.club.manager.id)).toBe(true);
    expect(await link(b.player.id)).toBe(false);
  });

  it("is seen and paused by the club, which does not take it over", async () => {
    const b = await clubWithTeams();
    const reminder = (await api(b.keeper.id, "GET", `/groups/${b.team}/applets`))
      .json<GroupAppletList>()
      .items.find((a) => a.key === "laganda.cash-desk-contribution-reminder")!;
    const id = (
      await api(b.keeper.id, "POST", `/groups/${b.team}/automations`, {
        appletVersionId: reminder.versionId,
      })
    ).json<AutomationInstallation>().id;
    const list = await api(b.club.manager.id, "GET", `/clubs/${b.club.id}/automations`);
    expect(list.json<AutomationInstallationList>().items).toEqual([
      expect.objectContaining({ id, group: { id: b.team, name: "F2017" } }),
    ]);
    // The club manager keeps no cash desk: turning it on or changing it is
    // refused, turning it off is not, and the keeper stays the installer.
    const url = `/clubs/${b.club.id}/automations/${id}`;
    expect((await api(b.club.manager.id, "PATCH", url, { name: "Annat" })).statusCode).toBe(403);
    const off = await api(b.club.manager.id, "PATCH", url, { enabled: false });
    expect(off.statusCode, off.body).toBe(200);
    expect(off.json<AutomationInstallation>()).toMatchObject({
      enabled: false,
      runAs: { id: b.keeper.id },
    });
    expect((await api(b.club.manager.id, "PATCH", url, { enabled: true })).statusCode).toBe(403);
    const on = await api(b.keeper.id, "PATCH", `/groups/${b.team}/automations/${id}`, {
      enabled: true,
    });
    expect(on.statusCode, on.body).toBe(200);

    // The keeper no longer keeps the team: the next run pauses it.
    await t.query(
      "admin",
      "UPDATE group_memberships SET valid_to = now() WHERE person_id = $1 AND group_id = $2",
      [b.keeper.id, b.team],
    );
    expect(await run(b, id, b.player.id, { groupId: b.team })).toEqual({
      status: "skipped",
      reason_code: "permission_lapsed",
    });
  });

  it("has its own limit, not the club's", async () => {
    const b = await clubWithTeams();
    const applet = await ownApplet(b, {});
    const body = { appletVersionId: applet.versions[0]!.id };
    const codes: number[] = [];
    for (let i = 0; i < 11; i++)
      codes.push(
        (await api(b.keeper.id, "POST", `/groups/${b.team}/automations`, body)).statusCode,
      );
    expect(codes).toEqual([...Array<number>(10).fill(201), 409]);
    const club = await api(b.club.manager.id, "POST", `/clubs/${b.club.id}/automations`, body);
    expect(club.statusCode, club.body).toBe(201);
  });
});

describe("leaders without a check, and grant deadlines (#33)", () => {
  it("are told once, as IDs, only where an automation wants to know", async () => {
    const b = await clubWithTeams();
    const triggers = app.app.get(AutomationsTriggers);
    const applet = await ownApplet(b, {
      trigger: { key: "background_check.missing_before_season", offsetDays: 30 },
      steps: [
        {
          action: "notify",
          to: { groupOwners: "trigger" },
          title: { sv: "Utdrag saknas i {group_name}" },
          body: { sv: "Säsongen börjar {date}." },
        },
      ],
    });
    const { rows } = await t.query<{ id: string }>(
      "admin",
      `INSERT INTO seasons (club_id, name, starts_on, ends_on)
       VALUES ($1, '2027', (now() AT TIME ZONE 'Europe/Stockholm')::date + 30, '2030-12-31') RETURNING id`,
      [b.club.id],
    );
    await triggers.publishDates();
    expect(await events("background_check.missing_before_season", b.club.id)).toEqual([]);

    const res = await api(b.club.manager.id, "POST", `/clubs/${b.club.id}/automations`, {
      appletVersionId: applet.versions[0]!.id,
      groupId: b.team,
    });
    expect(res.statusCode, res.body).toBe(201);
    await triggers.publishDates();
    await triggers.publishDates();
    const [event, ...more] = await events("background_check.missing_before_season", b.club.id);
    expect(more).toEqual([]);
    expect(event).toMatchObject({
      seasonId: rows[0]!.id,
      days: 30,
      leaders: [{ groupId: b.team, personId: b.keeper.id }],
    });

    const membership = async (personId: string) =>
      (
        await t.query<{ id: string }>(
          "admin",
          "SELECT id FROM group_memberships WHERE person_id = $1 AND valid_to IS NULL",
          [personId],
        )
      ).rows[0]!.id;
    expect(await triggers.leaderAdded(b.club.id, await membership(b.keeper.id))).toBe(true);
    // A player's role needs no check.
    expect(await triggers.leaderAdded(b.club.id, await membership(b.player.id))).toBe(false);
    expect(await events("group.leader.added_without_check", b.club.id)).toEqual([
      {
        clubId: b.club.id,
        groupId: b.team,
        personId: b.keeper.id,
        membershipId: await membership(b.keeper.id),
      },
    ]);

    // The team's own leaders see that it ran, not about whom.
    const id = res.json<AutomationInstallation>().id;
    await run(b, id, b.keeper.id, { groupId: b.team, date: "2027-01-10" });
    const log = await api(b.club.manager.id, "GET", `/groups/${b.team}/automations/${id}/runs`);
    expect(log.statusCode, log.body).toBe(200);
    expect(log.json<AutomationRunPage>().items).toHaveLength(1);
  });
});

describe("the official applets (#33)", () => {
  const install = async (b: Built, key: string, parameters: Record<string, unknown>) => {
    const { rows } = await t.query<{ id: string; role: string }>(
      "admin",
      `SELECT v.id, (SELECT id FROM roles WHERE club_id = $2 AND template_key = 'treasurer') AS role
       FROM applet_versions v JOIN applets a ON a.id = v.applet_id WHERE a.key = $1`,
      [key, b.club.id],
    );
    const res = await api(b.club.manager.id, "POST", `/clubs/${b.club.id}/automations`, {
      appletVersionId: rows[0]!.id,
      parameters: {
        ...parameters,
        [key.includes("grant") ? "applicant" : "registrar"]: rows[0]!.role,
      },
    });
    expect(res.statusCode, res.body).toBe(201);
    return { id: res.json<AutomationInstallation>().id, role: rows[0]!.role };
  };

  it("can be installed by a manager whose permission comes from another one", async () => {
    // club.background_checks.read is held by no role by name.
    await install(await clubWithTeams(), "laganda.background-check-expiring", {});
  });

  it("remind the treasurer of a grant's last day, by its name", async () => {
    const b = await clubWithTeams();
    await t.query(
      "admin",
      "INSERT INTO club_plugins (club_id, plugin_id, enabled) VALUES ($1, 'se.rf.lok', true)",
      [b.club.id],
    );
    await s.roles.assignRole(b.club.ctx, b.keeper.id, "treasurer");
    const triggers = app.app.get(AutomationsTriggers);
    const { id } = await install(b, "laganda.grant-deadline-reminder", { days: 14 });
    // LOK's spring period 2026 is due 25 August.
    await triggers.publishDates(new Date("2026-08-12T10:00:00Z"));
    expect(await events("grant.deadline.upcoming", b.club.id)).toEqual([]);
    await triggers.publishDates(new Date("2026-08-11T08:00:00Z"));
    await triggers.publishDates(new Date("2026-08-11T14:00:00Z"));
    const context = {
      pluginId: "se.rf.lok",
      scheme: "lok",
      period: "2026-1",
      deadline: "2026-08-25",
      days: 14,
    };
    expect(await events("grant.deadline.upcoming", b.club.id)).toEqual([
      { clubId: b.club.id, ...context },
    ]);
    const { pluginId, scheme, deadline } = context;
    expect(
      await run(b, id, null, { pluginId, scheme, offsetDays: 14, date: deadline }),
    ).toMatchObject({ status: "done" });
    const { rows } = await t.query<{ text: string }>(
      "admin",
      "SELECT m::text AS text FROM automation_messages m WHERE club_id = $1",
      [b.club.id],
    );
    expect(rows.map((r) => r.text).join()).toContain("LOK");
  });
});

describe("an applet from a file (#34)", () => {
  it("is a draft nobody can use before it has been read and approved", async () => {
    const b = await clubWithTeams();
    const url = `/clubs/${b.club.id}/applets`;
    const bigger = manifest({
      description: { sv: "Hälsar nya i gruppen." },
      steps: [{ ...STEP, body: { sv: "Hej! https://example.org/x" } }],
    });
    const res = await api(b.club.manager.id, "POST", `${url}/import`, { manifest: bigger });
    expect(res.statusCode, res.body).toBe(201);
    const applet = res.json<Applet>();
    // The club's own key, never the file's.
    expect(applet).toMatchObject({
      key: `${clubAppletPrefix(b.club.id)}.greeting`,
      status: "private",
      needsReview: true,
      publisher: { clubId: b.club.id },
    });
    const body = { appletVersionId: applet.versions[0]!.id };
    const install = await api(b.club.manager.id, "POST", `/clubs/${b.club.id}/automations`, body);
    expect(install.statusCode).toBe(409);
    expect(install.body).toContain("applet_unreviewed");
    expect((await api(b.keeper.id, "POST", `/groups/${b.team}/automations`, body)).statusCode).toBe(
      409,
    );
    expect(
      (await api(b.keeper.id, "GET", `/groups/${b.team}/applets`))
        .json<GroupAppletList>()
        .items.map((a) => a.id),
    ).not.toContain(applet.id);
    expect(
      (await api(b.club.manager.id, "POST", `${url}/${applet.id}/submit`, {})).statusCode,
    ).toBe(409);

    // The same file again is numbered; an official key in a file is not kept.
    const again = await api(b.club.manager.id, "POST", `${url}/import`, {
      manifest: { ...bigger, key: "laganda.greeting" },
    });
    expect(again.json<Applet>().key).toBe(`${clubAppletPrefix(b.club.id)}.greeting-2`);

    const approval = { versionId: applet.versions[0]!.id };
    expect(
      (
        await api(b.club.manager.id, "POST", `${url}/${applet.id}/approval`, {
          versionId: uuidv7(),
        })
      ).statusCode,
    ).toBe(409);
    const ok = await api(b.club.manager.id, "POST", `${url}/${applet.id}/approval`, approval);
    expect(ok.statusCode, ok.body).toBe(204);
    expect((await api(b.keeper.id, "POST", `/groups/${b.team}/automations`, body)).statusCode).toBe(
      201,
    );
    const { rows } = await t.query<{ action: string }>(
      "admin",
      "SELECT action FROM audit.events WHERE resource_id = $1 ORDER BY id",
      [applet.id],
    );
    expect(rows.map((r) => r.action)).toEqual(["applet.imported", "applet.import_reviewed"]);

    const file = await api(
      b.club.manager.id,
      "GET",
      `${url}/${applet.id}/versions/${applet.versions[0]!.id}/manifest`,
    );
    expect(file.statusCode, file.body).toBe(200);
    expect(file.headers["content-disposition"]).toContain(".greeting-1.0.0.json");
    expect(file.json<AppletManifest>().steps).toHaveLength(1);
  });

  it("is refused when it is not an applet, too large, points at another club or needs more", async () => {
    const b = await clubWithTeams();
    const url = `/clubs/${b.club.id}/applets/import`;
    const send = async (m: unknown) =>
      (await api(b.club.manager.id, "POST", url, { manifest: m })).statusCode;
    expect(await send({ hello: "world" })).toBe(400);
    expect(await send(manifest({ trigger: { key: "no.such.trigger" } }))).toBe(400);
    expect(
      await send(
        manifest({
          steps: [{ ...STEP, title: { sv: "Hej {person_givenName}" } }],
        }),
      ),
    ).toBe(400);
    const parameters = [
      { key: "x", kind: "text", label: { sv: "X" }, default: { sv: "x".repeat(200_000) } },
    ];
    expect(await send(manifest({ parameters }))).toBe(400);
    const foreign = await clubWithTeams();
    const pointing = await api(b.club.manager.id, "POST", url, {
      manifest: manifest({ trigger: { key: "group.member.added", group: foreign.team } }),
    });
    expect(pointing.statusCode).toBe(400);
    expect(pointing.body).toContain("applet_foreign_ids");

    // Money: the club manager reads and stores it, but may not approve it.
    const res = await api(b.club.manager.id, "POST", url, {
      manifest: manifest({ trigger: { key: "cash_desk.contribution_paid" } }),
    });
    expect(res.statusCode, res.body).toBe(201);
    const applet = res.json<Applet>();
    const approval = await api(
      b.club.manager.id,
      "POST",
      `/clubs/${b.club.id}/applets/${applet.id}/approval`,
      { versionId: applet.versions[0]!.id },
    );
    expect(approval.statusCode).toBe(403);
    // Another club neither sees nor approves it.
    for (const [method, path, body] of [
      ["GET", `/clubs/${foreign.club.id}/applets/${applet.id}`, undefined],
      [
        "GET",
        `/clubs/${foreign.club.id}/applets/${applet.id}/versions/${applet.versions[0]!.id}/manifest`,
        undefined,
      ],
      [
        "POST",
        `/clubs/${foreign.club.id}/applets/${applet.id}/approval`,
        { versionId: applet.versions[0]!.id },
      ],
    ] as const) {
      expect((await api(foreign.club.manager.id, method, path, body)).statusCode).toBe(404);
    }
  });
});

describe("what the club sends, in the notification settings (#34)", () => {
  it("names the enabled automations that write to the reader, a group's in the group only", async () => {
    const b = await clubWithTeams();
    const settings = async (person: string) => {
      const res = await api(person, "GET", "/me/notification-settings");
      expect(res.statusCode, res.body).toBe(200);
      return res.json<NotificationSettingsResponse>().fromClubs;
    };
    expect(await settings(b.player.id)).toEqual([]);
    const page = (await api(b.club.manager.id, "GET", "/applets?limit=50")).json<AppletPage>();
    const welcome = page.items.find((a) => a.key === "laganda.welcome-club")!;
    const version = (
      await api(b.club.manager.id, "GET", `/clubs/${b.club.id}/applets/${welcome.id}`)
    ).json<Applet>().versions[0]!.id;
    await api(b.club.manager.id, "POST", `/clubs/${b.club.id}/automations`, {
      appletVersionId: version,
      name: "Välkomstbrev",
    });
    const own = await ownApplet(b, {});
    await api(b.keeper.id, "POST", `/groups/${b.team}/automations`, {
      appletVersionId: own.versions[0]!.id,
      name: "Välkommen till laget",
    });
    const club = { id: b.club.id, name: b.club.name };
    expect(await settings(b.player.id)).toEqual([
      {
        club,
        automations: [
          { name: "Välkommen till laget", group: "F2017" },
          { name: "Välkomstbrev", group: null },
        ],
      },
    ]);
    expect(await settings(b.outsider.id)).toEqual([
      { club, automations: [{ name: "Välkomstbrev", group: null }] },
    ]);
  });
});
