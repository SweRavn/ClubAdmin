// SPDX-License-Identifier: AGPL-3.0-only
// Automations through the HTTP API (P3.18, ADR 0066): the official applets
// are loaded once; a club installs "Välkommen till föreningen"; a run (as
// the worker adds it for member.joined) sends the member a message in the
// club's language with their name, read through their notice; "Testa"
// sends to the caller only; a run is skipped once the installation is
// turned off and paused when the installer loses the permission; a club's
// own applet refuses a person's name in a title, is offered and, once an
// operator approves it, listed for every club; another club's manager gets
// 404; the treasurer installs the cash desk reminder (issue #39).

import { createTestDatabase, type TestDatabase } from "@clubadmin/db/testing";
import type {
  Applet,
  AppletPage,
  AppletSummary,
  AutomationInstallation,
  AutomationMessage,
  AutomationRunPage,
  MyTaskPage,
} from "@clubadmin/shared";
import { uuidv7 } from "@clubadmin/shared";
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
  const added = await loadOfficialApplets(t.db, readOfficialApplets(appletsDir()!));
  expect(added).toBeGreaterThan(0);
  // A second load (the next start) adds nothing.
  expect(await loadOfficialApplets(t.db, readOfficialApplets(appletsDir()!))).toBe(0);
});
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

type Method = "GET" | "PUT" | "POST" | "PATCH" | "DELETE";

async function api(
  personId: string,
  method: Method,
  url: string,
  options: { body?: unknown; mfa?: boolean } = {},
) {
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: {
        authorization: `Bearer ${await devToken(personId, { mfa: options.mfa ?? false })}`,
      },
      ...(options.body !== undefined ? { payload: options.body as Record<string, unknown> } : {}),
    } satisfies InjectOptions);
}

async function automationsClub(): Promise<{ club: BuiltClub; member: BuiltPerson }> {
  const club = await buildClub(s);
  await subscribeToFeatures(t, [club.id], ["automations"]);
  const member = await buildPerson(s, { givenName: "Alva" });
  await s.memberships.addMember(club.ctx, member.id);
  return { club, member };
}

async function officialApplet(club: BuiltClub, key: string): Promise<Applet> {
  const page = (await api(club.manager.id, "GET", "/applets?limit=50")).json<AppletPage>();
  const summary = page.items.find((a: AppletSummary) => a.key === key);
  expect(summary?.publisher).toBeNull();
  const res = await api(club.manager.id, "GET", `/clubs/${club.id}/applets/${summary!.id}`);
  expect(res.statusCode).toBe(200);
  return res.json<Applet>();
}

/** A run for the member's joining, as the worker adds it. */
async function memberJoinedRun(
  club: BuiltClub,
  installationId: string,
  personId: string,
): Promise<string> {
  const id = uuidv7();
  await t.query(
    "admin",
    `INSERT INTO automation_runs (id, club_id, installation_id, occurrence_key, subject_type,
       subject_id, subject_person_id, context, next_step_at)
     VALUES ($1, $2, $3, $4, 'person', $5, $5, '{}', now())`,
    [id, club.id, installationId, `member.joined:${uuidv7()}`, personId],
  );
  return id;
}

async function runStatus(id: string) {
  const { rows } = await t.query<{ status: string; reason_code: string | null }>(
    "admin",
    "SELECT status, reason_code FROM automation_runs WHERE id = $1",
    [id],
  );
  return rows[0];
}

/** The notice the worker makes for a message (proof the reader was sent it). */
async function notice(club: BuiltClub, recipient: string, messageId: string): Promise<void> {
  await t.query(
    "admin",
    `INSERT INTO notifications (id, recipient_person_id, club_id, category, type, subject_type,
       subject_id, about_person_ids, params, dedupe_key)
     VALUES ($1, $2, $3, 'club', 'automation.message', 'automation_message', $4, $5, '{}', $6)`,
    [uuidv7(), recipient, club.id, messageId, [recipient], `automation.message:${messageId}`],
  );
}

async function install(club: BuiltClub, applet: Applet): Promise<AutomationInstallation> {
  const res = await api(club.manager.id, "POST", `/clubs/${club.id}/automations`, {
    body: { appletVersionId: applet.versions.at(-1)!.id },
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<AutomationInstallation>();
}

describe("an official applet installed by a club", () => {
  it("welcomes a new member by name in the club's language, readable through their notice", async () => {
    const { club, member } = await automationsClub();
    const applet = await officialApplet(club, "clubadmin.welcome-club");
    const installation = await install(club, applet);
    expect(installation.applet.official).toBe(true);
    expect(installation.runAs?.id).toBe(club.manager.id);

    const list = await api(club.manager.id, "GET", `/clubs/${club.id}/automations`);
    expect(list.json<{ items: AutomationInstallation[] }>().items.map((i) => i.id)).toEqual([
      installation.id,
    ]);

    const runId = await memberJoinedRun(club, installation.id, member.id);
    // The runner's pass finds due runs across clubs.
    expect(await app.app.get(AutomationsRunner).runDue()).toBeGreaterThanOrEqual(1);
    expect(await runStatus(runId)).toEqual({ status: "done", reason_code: null });

    const { rows } = await t.query<{ id: string; kind: string; about_person_id: string }>(
      "admin",
      "SELECT id, kind, about_person_id FROM automation_messages WHERE run_id = $1",
      [runId],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ kind: "subject", about_person_id: member.id });
    const messageId = rows[0]!.id;

    // The outbox event the worker turns into notices, caused by the run.
    const { rows: events } = await t.query<{ caused_by: string }>(
      "admin",
      `SELECT caused_by FROM outbox.events
       WHERE type = 'automation.messages.created' AND payload->>'clubId' = $1`,
      [club.id],
    );
    expect(events.map((e) => e.caused_by)).toEqual([`automation:${runId}`]);

    // Not readable without the notice; then in the reader's language.
    const url = `/me/automation-messages/${club.id}/${messageId}`;
    expect((await api(member.id, "GET", `${url}?locale=sv`)).statusCode).toBe(404);
    await notice(club, member.id, messageId);
    const sv = await api(member.id, "GET", `${url}?locale=sv`);
    expect(sv.statusCode, sv.body).toBe(200);
    const message = sv.json<AutomationMessage>();
    expect(message.title).toContain(club.name);
    expect(message.body).toContain("Alva");
    // The reader themself is not "about" anyone.
    expect(message.about).toBeNull();
    const en = (await api(member.id, "GET", `${url}?locale=en`)).json<AutomationMessage>();
    expect(en.body).toMatch(/^Welcome to /);
    // Someone else (the manager has no notice) gets 404.
    expect((await api(club.manager.id, "GET", `${url}?locale=sv`)).statusCode).toBe(404);

    const runs = await api(
      club.manager.id,
      "GET",
      `/clubs/${club.id}/automations/${installation.id}/runs`,
    );
    expect(runs.json<AutomationRunPage>().items).toEqual([
      expect.objectContaining({ id: runId, status: "done", recipients: 1 }),
    ]);

    // The same occurrence never runs twice.
    await expect(
      t.query(
        "admin",
        `INSERT INTO automation_runs (club_id, installation_id, occurrence_key, subject_type,
           subject_id, next_step_at)
         SELECT club_id, installation_id, occurrence_key, subject_type, subject_id, now()
         FROM automation_runs WHERE id = $1`,
        [runId],
      ),
    ).rejects.toThrow(/automation_runs_occurrence_unique/);
  });

  it("tests by sending to the caller only, and previews without writing", async () => {
    const { club } = await automationsClub();
    const installation = await install(club, await officialApplet(club, "clubadmin.welcome-club"));
    // The letter's document goes with the test letter too.
    const document = uuidv7();
    await t.query(
      "admin",
      `WITH au AS (INSERT INTO audiences (club_id) VALUES ($1) RETURNING id),
       f AS (INSERT INTO document_folders (club_id, name, audience_id)
             SELECT $1, 'Välkommen', id FROM au RETURNING id)
       INSERT INTO documents (id, club_id, folder_id, name) SELECT $2, $1, id, 'Stadgar.pdf' FROM f`,
      [club.id, document],
    );
    const chosen = await api(
      club.manager.id,
      "PATCH",
      `/clubs/${club.id}/automations/${installation.id}`,
      { body: { parameters: { ...installation.parameters, documents: [document] } } },
    );
    expect(chosen.statusCode, chosen.body).toBe(200);
    const preview = await api(
      club.manager.id,
      "POST",
      `/clubs/${club.id}/automations/${installation.id}/preview`,
      { body: { locale: "en" } },
    );
    expect(preview.statusCode, preview.body).toBe(200);
    const steps = preview.json<{ steps: { action: string; body: string | null }[] }>().steps;
    expect(steps.find((step) => step.action === "message")?.body).toMatch(/^Welcome to /);
    const test = await api(
      club.manager.id,
      "POST",
      `/clubs/${club.id}/automations/${installation.id}/test`,
      { body: {} },
    );
    expect(test.statusCode, test.body).toBe(200);
    expect(test.json<{ sent: number }>().sent).toBe(1);
    const { rows } = await t.query<{ about_person_id: string; document_ids: string[] }>(
      "admin",
      `SELECT m.about_person_id, m.document_ids FROM automation_messages m
       JOIN automation_runs r ON r.id = m.run_id WHERE r.installation_id = $1`,
      [installation.id],
    );
    expect(rows).toEqual([{ about_person_id: club.manager.id, document_ids: [document] }]);
  });

  it("gives the registrar a task about the new board member in Mina uppgifter", async () => {
    const { club, member } = await automationsClub();
    const board = await s.groups.createGroup(club.ctx, { name: "Styrelsen", kind: "board" });
    const { rows } = await t.query<{ id: string }>(
      "admin",
      "SELECT id FROM roles WHERE club_id = $1 AND template_key = 'registrar'",
      [club.id],
    );
    const applet = await officialApplet(club, "clubadmin.new-board-member");
    const res = await api(club.manager.id, "POST", `/clubs/${club.id}/automations`, {
      body: {
        appletVersionId: applet.versions.at(-1)!.id,
        parameters: { board: board.id, registrar: rows[0]!.id },
      },
    });
    expect(res.statusCode, res.body).toBe(201);
    await s.memberships.addToGroup(club.ctx, board.id, member.id, "member");
    const runId = uuidv7();
    await t.query(
      "admin",
      `INSERT INTO automation_runs (id, club_id, installation_id, occurrence_key, subject_type,
         subject_id, subject_person_id, context, next_step_at)
       VALUES ($1, $2, $3, $4, 'person', $5, $5, $6, now())`,
      [
        runId,
        club.id,
        res.json<AutomationInstallation>().id,
        `group.member.added:${uuidv7()}`,
        member.id,
        JSON.stringify({ groupId: board.id }),
      ],
    );
    await app.app.get(AutomationsRunner).runOne(club.id, runId);
    expect((await runStatus(runId))?.status).toBe("done");

    const tasks = (await api(club.manager.id, "GET", "/me/tasks")).json<MyTaskPage>().items;
    const task = tasks.find((x) => x.title === "Uppdatera firmatecknare och bankbehörigheter");
    expect(task?.about?.id).toBe(member.id);
    expect(task?.person?.id).toBe(club.manager.id);
  });

  it("skips runs while turned off, and pauses when the installer loses the permission", async () => {
    const { club, member } = await automationsClub();
    const installation = await install(club, await officialApplet(club, "clubadmin.welcome-club"));
    const off = await api(
      club.manager.id,
      "PATCH",
      `/clubs/${club.id}/automations/${installation.id}`,
      { body: { enabled: false } },
    );
    expect(off.statusCode, off.body).toBe(200);
    const skipped = await memberJoinedRun(club, installation.id, member.id);
    await app.app.get(AutomationsRunner).runOne(club.id, skipped);
    expect((await runStatus(skipped))?.status).toBe("skipped");

    await api(club.manager.id, "PATCH", `/clubs/${club.id}/automations/${installation.id}`, {
      body: { enabled: true },
    });
    // The installer no longer holds club.automations.manage (as if their
    // role ended): the run is skipped and the installation paused.
    await t.query(
      "admin",
      "UPDATE automation_installations SET run_as_person_id = $1 WHERE id = $2",
      [member.id, installation.id],
    );
    const lapsed = await memberJoinedRun(club, installation.id, member.id);
    await app.app.get(AutomationsRunner).runOne(club.id, lapsed);
    expect(await runStatus(lapsed)).toEqual({
      status: "skipped",
      reason_code: "permission_lapsed",
    });
    const { rows } = await t.query<{ enabled: boolean; paused_reason: string }>(
      "admin",
      "SELECT enabled, paused_reason FROM automation_installations WHERE id = $1",
      [installation.id],
    );
    expect(rows[0]).toEqual({ enabled: false, paused_reason: "permission_lapsed" });
  });

  it("is not found from another club", async () => {
    const { club } = await automationsClub();
    const { club: other } = await automationsClub();
    const installation = await install(club, await officialApplet(club, "clubadmin.welcome-club"));
    for (const url of [
      `/clubs/${other.id}/automations/${installation.id}`,
      `/clubs/${other.id}/automations/${installation.id}/runs`,
    ]) {
      expect((await api(other.manager.id, "GET", url)).statusCode).toBe(404);
    }
    expect((await api(other.manager.id, "GET", `/clubs/${club.id}/automations`)).statusCode).toBe(
      404,
    );
  });
});

describe("the cash desk reminder (issue #39)", () => {
  it("is installed by the treasurer; the club manager and a team's keeper may not", async () => {
    const { club } = await automationsClub();
    const applet = await officialApplet(club, "clubadmin.cash-desk-contribution-reminder");
    const treasurer = await buildPerson(s);
    const keeper = await buildPerson(s);
    const team = await s.groups.createGroup(club.ctx, { name: "P2015", kind: "team" });
    for (const p of [treasurer, keeper]) await s.memberships.addMember(club.ctx, p.id);
    await s.roles.assignRole(club.ctx, treasurer.id, "treasurer");
    await s.memberships.addGroupMember(club.ctx, team.id, keeper.id, "team_manager");
    const body = { appletVersionId: applet.versions.at(-1)!.id };
    // The club manager does not keep the desks (club.cash_desks.manage).
    const byManager = await api(club.manager.id, "POST", `/clubs/${club.id}/automations`, { body });
    expect(byManager.statusCode, byManager.body).toBe(403);
    // A keeper through a group role holds neither club permission.
    const byKeeper = await api(keeper.id, "POST", `/clubs/${club.id}/automations`, { body });
    expect(byKeeper.statusCode, byKeeper.body).toBe(403);
    const res = await api(treasurer.id, "POST", `/clubs/${club.id}/automations`, { body });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json<AutomationInstallation>().runAs?.id).toBe(treasurer.id);
  });
});

describe("a club's own applet", () => {
  const manifest = (title: string) => ({
    schemaVersion: 1,
    key: `club.welcome-${uuidv7().slice(-8)}`,
    version: "1.0.0",
    name: { sv: "Hälsning", en: "Greeting" },
    description: { sv: "Hälsar nya medlemmar.", en: "Greets new members." },
    trigger: { key: "member.joined" },
    steps: [
      {
        action: "message",
        to: "subject",
        title: { sv: title, en: title },
        body: { sv: "Hej {person_givenName}!", en: "Hi {person_givenName}!" },
      },
    ],
  });

  it("refuses a person's name in a title and the reserved prefix", async () => {
    const { club } = await automationsClub();
    const named = await api(club.manager.id, "POST", `/clubs/${club.id}/applets`, {
      body: { manifest: manifest("Hej {person_givenName}") },
    });
    expect(named.statusCode).toBe(400);
    const reserved = await api(club.manager.id, "POST", `/clubs/${club.id}/applets`, {
      body: { manifest: { ...manifest("Hej"), key: "clubadmin.mine" } },
    });
    expect(reserved.statusCode).toBe(409);
  });

  it("is offered, approved by an operator and then listed for every club", async () => {
    const { club } = await automationsClub();
    const { club: other } = await automationsClub();
    const created = await api(club.manager.id, "POST", `/clubs/${club.id}/applets`, {
      body: { manifest: manifest("Välkommen till {club_name}") },
    });
    expect(created.statusCode, created.body).toBe(201);
    const applet = created.json<Applet>();
    expect(applet.status).toBe("private");
    // Its own club installs it while private; others do not see it.
    await install(club, applet);
    expect(
      (await api(other.manager.id, "GET", `/clubs/${other.id}/applets/${applet.id}`)).statusCode,
    ).toBe(404);
    // The key is taken, even though other clubs cannot read the applet.
    const again = await api(other.manager.id, "POST", `/clubs/${other.id}/applets`, {
      body: { manifest: { ...manifest("Hej"), key: applet.key } },
    });
    expect(again.statusCode).toBe(409);

    const submitted = await api(
      club.manager.id,
      "POST",
      `/clubs/${club.id}/applets/${applet.id}/submit`,
      { body: {} },
    );
    expect(submitted.statusCode, submitted.body).toBe(204);

    const operator = await buildPerson(s);
    await t.query("admin", "INSERT INTO platform_operators (person_id) VALUES ($1)", [operator.id]);
    const queue = await api(operator.id, "GET", "/ops/applet-reviews", { mfa: true });
    expect(queue.statusCode, queue.body).toBe(200);
    expect(queue.json<{ items: AppletSummary[] }>().items.map((a) => a.id)).toContain(applet.id);
    const reviewed = await api(operator.id, "POST", `/ops/applet-reviews/${applet.id}/decision`, {
      body: { decision: "approve" },
      mfa: true,
    });
    expect(reviewed.statusCode, reviewed.body).toBe(204);

    const listed = (await api(other.manager.id, "GET", "/applets?limit=50")).json<AppletPage>();
    const entry = listed.items.find((a) => a.id === applet.id);
    expect(entry?.publisher).toEqual({ clubId: club.id, name: club.name });
    expect(entry?.status).toBe("approved");

    // Another club installs it; once blocked, every installation is paused.
    const theirs = await install(
      other,
      (
        await api(other.manager.id, "GET", `/clubs/${other.id}/applets/${applet.id}`)
      ).json<Applet>(),
    );
    const blocked = await api(operator.id, "POST", `/ops/applet-reviews/${applet.id}/decision`, {
      body: { decision: "block", note: "Sends too much." },
      mfa: true,
    });
    expect(blocked.statusCode, blocked.body).toBe(204);
    const { rows } = await t.query<{ enabled: boolean; paused_reason: string }>(
      "admin",
      "SELECT enabled, paused_reason FROM automation_installations WHERE id = $1",
      [theirs.id],
    );
    expect(rows[0]).toEqual({ enabled: false, paused_reason: "blocked" });
    // Blocked applets are no longer listed.
    const after = (await api(other.manager.id, "GET", "/applets?limit=50")).json<AppletPage>();
    expect(after.items.map((a) => a.id)).not.toContain(applet.id);
  });
});
