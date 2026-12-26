// SPDX-License-Identifier: AGPL-3.0-only
// The operator console (P3.26 part B, ADR 0084): an operator reaches only
// what their capabilities cover; nothing about a member is ever shown; each
// action writes its reason, an audit event and, for a club, the club's own
// log; the last holder of `operators` cannot be removed; volunteers hold
// `support` only, also in the database.

import { createDatabase, isRlsViolation, operatorActions, sql } from "@laganda/db";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { emailInvitationToken } from "@laganda/server-kit/invitations";
import {
  type AuditPage,
  type InvitationList,
  type InvitationLookup,
  OPERATOR_PERMISSIONS,
  type OperatorActionPage,
  type OperatorList,
  type OpsApplets,
  type OpsClub,
  type OpsClubPage,
  type OpsJobs,
  type OpsOverview,
  uuidv7,
} from "@laganda/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { EndpointRegistry } from "../../platform/http/endpoint-registry.ts";
import { buildClub, buildPerson, type BuiltPerson } from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import {
  type CoreServices,
  createCoreServices,
  TEST_INVITATION_TOKEN_KEY,
} from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";
import { appletsDir, loadOfficialApplets, readOfficialApplets } from "../automations/index.ts";

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;
/** Every capability. */
let operator: BuiltPerson;
/** `support` only, after a signed agreement. */
let volunteer: BuiltPerson;

beforeAll(async () => {
  t = await createTestDatabase();
  s = createCoreServices(t.db);
  await loadOfficialApplets(t.db, readOfficialApplets(appletsDir()!));
  app = await createTestApp({
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    BILLING_ENABLED: "false",
    ...NO_RATE_LIMITS,
  });
  operator = await buildPerson(s);
  await addOperator(t, operator.id, { label: "Drift" });
  volunteer = await buildPerson(s);
  await addOperator(t, volunteer.id, {
    label: "Support",
    capabilities: ["support"],
    agreementSignedOn: "2026-12-01",
  });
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
  body?: unknown,
  token: Parameters<typeof devToken>[1] = {},
) {
  return app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url: `/api/v1${url}`,
      headers: { authorization: `Bearer ${await devToken(personId, { mfa: true, ...token })}` },
      ...(body === undefined ? {} : { payload: body as Record<string, unknown> }),
    });
}

const detail = (res: { json: () => unknown }) => (res.json() as { detail?: string }).detail;
const problem = (res: { json: () => unknown }) => (res.json() as { type?: string }).type;
const audited = async (action: string) =>
  (
    await t.query<{
      club_id: string | null;
      actor_kind: string;
      actor_person_id: string;
      resource_id: string | null;
    }>(
      "admin",
      `SELECT club_id, actor_kind, actor_person_id, resource_id FROM audit.events
       WHERE action = $1 ORDER BY id DESC LIMIT 1`,
      [action],
    )
  ).rows[0];
const recorded = async (action: string) =>
  (
    await t.query<{ club_id: string | null; reason: string | null; operator_person_id: string }>(
      "admin",
      `SELECT club_id, reason, operator_person_id FROM ops.operator_actions
       WHERE action = $1 ORDER BY id DESC LIMIT 1`,
      [action],
    )
  ).rows[0];

const login = (personId: string, email: string) =>
  t.query(
    "admin",
    `INSERT INTO accounts (person_id, email, email_verified_at, idp_subject)
     VALUES ($1, $2, now(), $3)
     ON CONFLICT (person_id) DO UPDATE SET email = excluded.email`,
    [personId, email, uuidv7()],
  );
async function withLogin(email: string): Promise<BuiltPerson> {
  const person = await buildPerson(s);
  await login(person.id, email);
  return person;
}

async function failJob(task: string, payload: object, error: string): Promise<string> {
  const { rows } = await t.query<{ id: string }>(
    "admin",
    "SELECT id FROM graphile_worker.add_job($1, $2::json)",
    [task, JSON.stringify(payload)],
  );
  await t.query(
    "admin",
    `UPDATE graphile_worker._private_jobs SET attempts = max_attempts, last_error = $2 WHERE id = $1`,
    [rows[0]!.id, error],
  );
  return rows[0]!.id;
}

describe("capabilities", () => {
  it("lets a volunteer with support open the first page and nothing else", async () => {
    const overview = await api(volunteer.id, "GET", "/ops/overview");
    expect(overview.statusCode, overview.body).toBe(200);
    expect(overview.json<OpsOverview>()).toMatchObject({
      capabilities: ["support"],
      issues: [],
      fine: [],
    });
    const club = await buildClub(s);
    const others = app.app
      .get(EndpointRegistry)
      .all()
      .filter((e) => "permission" in e.access && e.access.permission in OPERATOR_PERMISSIONS);
    expect(others.length).toBeGreaterThan(30);
    for (const e of others) {
      const url = e.fullPath
        .replace(":clubId", club.id)
        .replace(/:\w+/g, uuidv7())
        .replace("/api/v1", "");
      // Confirming a suspension names a suspension: one that does not exist is 404 to everyone.
      const res = await api(volunteer.id, e.method, url, e.method === "GET" ? undefined : {});
      expect(
        /suspensions/.test(url) ? [403, 404] : [403],
        `${e.method} ${url}: ${res.body}`,
      ).toContain(res.statusCode);
    }
  });

  it("needs a second factor, and a recent login for the serious actions", async () => {
    const noMfa = await api(operator.id, "GET", "/ops/clubs", undefined, { mfa: false });
    expect(noMfa.statusCode).toBe(403);
    expect(problem(noMfa)).toContain("mfa");
    const club = await buildClub(s);
    const old = { authAgeSeconds: 3600 };
    const reason = "The board asked for it";
    const explanation = "Your board asked for it";
    for (const [method, url, body] of [
      ["PUT", `/clubs/${club.id}/access-state`, { accessState: "suspended", reason, explanation }],
      [
        "POST",
        `/ops/clubs/${club.id}/manager-invitations`,
        { email: "a@example.test", reason, explanation },
      ],
      ["POST", "/ops/sessions/end", { email: "a@example.test", reason }],
      ["POST", `/ops/operators/${uuidv7()}/end`, { reason }],
    ] as const) {
      const res = await api(operator.id, method, url, body, old);
      expect(res.statusCode, `${url}: ${res.body}`).toBe(403);
      expect(problem(res)).toContain("reauthentication");
    }
  });

  it("is refused by the database too", async () => {
    const db = createDatabase({ url: t.url("app"), max: 1 });
    try {
      const as = (personId: string) =>
        ({ actorKind: "operator", personId, requestId: "test" }) as const;
      const clubs = (personId: string) =>
        db.withActor(as(personId), async (tx) => {
          await tx.execute(sql`SELECT set_config('app.lookup', 'ops_clubs', true)`);
          return (await tx.execute(sql`SELECT id FROM public.clubs`)).rows.length;
        });
      expect(await clubs(operator.id)).toBeGreaterThan(0);
      expect(await clubs(volunteer.id)).toBe(0);
      // Only holders of `operators` give capabilities.
      const more = db.withActor(as(volunteer.id), (tx) =>
        tx.execute(sql`
          INSERT INTO public.platform_operator_capabilities (person_id, capability)
          VALUES (${operator.id}, 'support')`),
      );
      await expect(more).rejects.toSatisfy(isRlsViolation);
      // Somebody who is no operator writes no action.
      const nobody = db.withActor(as(uuidv7()), (tx) =>
        operatorActions.record(tx, { action: "job.dropped", resourceType: "job", reason: "test" }),
      );
      await expect(nobody).rejects.toSatisfy(isRlsViolation);
    } finally {
      await db.close();
    }
  });
});

describe("the clubs", () => {
  it("lists them by name and state, with no member's data", async () => {
    const club = await buildClub(s);
    const member = await buildPerson(s);
    await s.memberships.addMember(club.ctx, member.id);
    const { rows: people } = await t.query<{ given_name: string; family_name: string }>(
      "admin",
      "SELECT given_name, family_name FROM people WHERE id = ANY ($1)",
      [[member.id, club.manager.id]],
    );
    const { rows: names } = await t.query<{ name: string }>(
      "admin",
      "UPDATE clubs SET name = 'Åmåls 100%_IF ' || id WHERE id = $1 RETURNING name",
      [club.id],
    );
    const list = await api(operator.id, "GET", `/ops/clubs?q=${encodeURIComponent("åmåls 100%_")}`);
    expect(list.statusCode, list.body).toBe(200);
    expect(list.json<OpsClubPage>().items).toMatchObject([
      { id: club.id, name: names[0]!.name, accessState: "active", numbers: null },
    ]);
    // An underscore is a letter, not a wildcard.
    const none = await api(operator.id, "GET", `/ops/clubs?q=${encodeURIComponent("100__")}`);
    expect(none.json<OpsClubPage>().items).toEqual([]);

    const page = await api(operator.id, "GET", `/ops/clubs/${club.id}`);
    expect(page.statusCode, page.body).toBe(200);
    expect(page.json<OpsClub>()).toMatchObject({
      managers: 1,
      managerInvitations: [],
      failedJobs: 0,
      actions: [],
    });
    for (const text of [list.body, page.body]) {
      for (const p of people) {
        expect(text).not.toContain(p.given_name);
        expect(text).not.toContain(p.family_name);
      }
      for (const id of [member.id, club.manager.id]) expect(text).not.toContain(id);
    }
    expect((await api(operator.id, "GET", `/ops/clubs/${uuidv7()}`)).statusCode).toBe(404);
  });

  it("pages by ID and filters the clubs without a manager", async () => {
    const first = await api(operator.id, "GET", "/ops/clubs?limit=1");
    const { items, nextCursor } = first.json<OpsClubPage>();
    expect(items).toHaveLength(1);
    const second = await api(operator.id, "GET", `/ops/clubs?limit=1&cursor=${nextCursor!}`);
    expect(second.json<OpsClubPage>().items[0]!.id < items[0]!.id).toBe(true);
    await t.query(
      "admin",
      `INSERT INTO ops.club_stats (club_id, measured_at, members, managers, storage_bytes)
       VALUES ($1, now(), 12, 0, 1000)`,
      [items[0]!.id],
    );
    const without = await api(operator.id, "GET", "/ops/clubs?noManager=1");
    expect(without.json<OpsClubPage>().items).toMatchObject([
      { id: items[0]!.id, numbers: { members: 12, managers: 0, storageBytes: 1000 } },
    ]);
  });

  it("suspends and reopens a club; the club reads the explanation, never the reason", async () => {
    const club = await buildClub(s);
    const reason = "Unpaid since the summer";
    const explanation = "The invoices are not paid. Write to us when they are.";
    const res = await api(operator.id, "PUT", `/clubs/${club.id}/access-state`, {
      accessState: "suspended",
      reason,
      explanation,
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(await audited("club.access_state.changed")).toMatchObject({
      club_id: club.id,
      actor_kind: "operator",
    });
    expect(await recorded("club.access_state.changed")).toMatchObject({ club_id: club.id, reason });
    const page = await api(operator.id, "GET", `/ops/clubs/${club.id}`);
    expect(page.json<OpsClub>()).toMatchObject({
      accessState: "suspended",
      actions: [{ action: "club.access_state.changed", operator: "Drift", reason, explanation }],
    });
    // The club's managers, in their log: also while the club is suspended.
    const log = await api(club.manager.id, "GET", `/clubs/${club.id}/audit-events`);
    expect(log.statusCode, log.body).toBe(200);
    expect(log.json<AuditPage>().items).toContainEqual(
      expect.objectContaining({ action: "club.access_state.changed", explanation }),
    );
    expect(log.body).not.toContain(reason);
    expect(log.body).not.toContain(operator.id);
    const back = await api(operator.id, "PUT", `/clubs/${club.id}/access-state`, {
      accessState: "active",
      reason: "Paid today",
      explanation: "Thank you, the invoices are paid",
    });
    expect(back.statusCode).toBe(200);
  });

  it("invites a manager when at most one is left, never the operator, and sends it again", async () => {
    const club = await buildClub(s);
    const url = `/ops/clubs/${club.id}/manager-invitations`;
    const reason = "Written request from the board, 2026-12-20";
    const explanation = "Your board asked for a new manager";
    const invite = (email: string) => api(operator.id, "POST", url, { email, reason, explanation });

    const own = `operator-${operator.id}@example.test`;
    await login(operator.id, own);
    const self = await invite(own.toUpperCase());
    expect(self.statusCode).toBe(409);
    expect(detail(self)).toBe("operator_not_self");

    // A known and an unknown address get the same answer.
    await withLogin("known@example.test");
    const known = await invite("known@example.test");
    const unknown = await invite("unknown@example.test");
    expect([known.statusCode, known.body]).toEqual([unknown.statusCode, unknown.body]);
    expect(known.statusCode, known.body).toBe(200);
    expect(await audited("club.manager.invited")).toMatchObject({ club_id: club.id });
    expect(await recorded("club.manager.invited")).toMatchObject({ club_id: club.id, reason });

    // The earlier one ended; the operator never sees an address.
    const page = (await api(operator.id, "GET", `/ops/clubs/${club.id}`)).json<OpsClub>();
    expect(page.managerInvitations).toHaveLength(1);
    expect(JSON.stringify(page)).not.toContain("example.test");
    const id = page.managerInvitations[0]!.id;
    const again = await api(operator.id, "POST", `${url}/${id}/resend`, { reason, explanation });
    expect(again.statusCode, again.body).toBe(200);
    expect(await recorded("invitation.resent")).toMatchObject({ club_id: club.id, reason });
    const other = await buildClub(s);
    const wrong = await api(
      operator.id,
      "POST",
      `/ops/clubs/${other.id}/manager-invitations/${id}/resend`,
      { reason, explanation },
    );
    expect(wrong.statusCode).toBe(404);

    // The club's list says nothing about which operator sent it.
    const seen = await api(club.manager.id, "GET", `/clubs/${club.id}/invitations`);
    expect(seen.statusCode, seen.body).toBe(200);
    expect(seen.body).not.toContain(operator.id);

    const second = await buildPerson(s);
    await s.memberships.addMember(club.ctx, second.id);
    await t.query(
      "admin",
      `INSERT INTO club_role_assignments (club_id, person_id, role_id, role)
       SELECT club_id, $2, role_id, role FROM club_role_assignments
       WHERE club_id = $1 AND role = 'club_manager' AND valid_to IS NULL LIMIT 1`,
      [club.id, second.id],
    );
    const two = await invite("third@example.test");
    expect(two.statusCode).toBe(409);
    expect(detail(two)).toBe("club_has_manager");
  });

  describe("an invitation to a club that still has a manager", () => {
    const reason = "Written request from the board, 2026-12-20";
    const explanation = "Your board asked for a new manager";
    const tokenOf = (id: string) => emailInvitationToken(TEST_INVITATION_TOKEN_KEY, id);
    const events = async (type: string, invitationId: string) =>
      (
        await t.query<{ payload: Record<string, string> }>(
          "admin",
          "SELECT payload FROM outbox.events WHERE type = $1 AND payload ->> 'invitationId' = $2",
          [type, invitationId],
        )
      ).rows.map((r) => r.payload);
    /** Moved back in time, with the days it is valid. */
    const sentDaysAgo = (id: string, days: number) =>
      t.query(
        "admin",
        `UPDATE invitations SET created_at = created_at - make_interval(days => $2),
           expires_at = expires_at - make_interval(days => $2) WHERE id = $1`,
        [id, days],
      );
    async function invited(clubId: string) {
      const person = await buildPerson(s);
      const res = await api(operator.id, "POST", `/ops/clubs/${clubId}/manager-invitations`, {
        email: person.email,
        reason,
        explanation,
      });
      expect(res.statusCode, res.body).toBe(200);
      const club = (await api(operator.id, "GET", `/ops/clubs/${clubId}`)).json<OpsClub>();
      const invitation = club.managerInvitations.find((i) => i.byOperator)!;
      const accept = () =>
        api(person.id, "POST", "/invitations/accept", { token: tokenOf(invitation.id) });
      return { person, invitation, accept };
    }
    async function lookup(id: string) {
      const res = await app.app
        .getHttpAdapter()
        .getInstance()
        .inject({ method: "GET", url: `/api/v1/invitations/lookup?token=${tokenOf(id)}` });
      return { status: res.statusCode, body: res.json<InvitationLookup>() };
    }
    /** As if the last manager's role had ended. */
    const loseManagers = async (clubId: string) => {
      const c = await t.connect("admin");
      try {
        await c.query("SET session_replication_role = replica");
        await c.query(
          "UPDATE club_role_assignments SET valid_to = now() WHERE club_id = $1 AND valid_to IS NULL",
          [clubId],
        );
      } finally {
        await c.end();
      }
    };

    it("opens after a week, and the managers are told when it is sent and accepted", async () => {
      const club = await buildClub(s);
      const { person, invitation, accept } = await invited(club.id);
      expect(await events("club.manager.invited", invitation.id)).toEqual([
        { clubId: club.id, invitationId: invitation.id },
      ]);
      expect(invitation.acceptableFrom).toMatch(/^\d{4}-\d\d-\d\d$/);
      expect((await lookup(invitation.id)).body.acceptableFrom).toBe(invitation.acceptableFrom);

      const early = await accept();
      expect(early.statusCode).toBe(409);
      expect(detail(early)).toBe("invitation_not_yet");
      // Seven whole days, not the seventh.
      await sentDaysAgo(invitation.id, 7);
      expect(detail(await accept())).toBe("invitation_not_yet");
      expect(await events("club.manager.invitation_accepted", invitation.id)).toEqual([]);

      await sentDaysAgo(invitation.id, 1);
      expect((await lookup(invitation.id)).body.acceptableFrom).toBeNull();
      const late = await accept();
      expect(late.statusCode, late.body).toBe(200);
      expect(await events("club.manager.invitation_accepted", invitation.id)).toEqual([
        { clubId: club.id, invitationId: invitation.id, personId: person.id },
      ]);
    });

    it("the manager sees it, without the operator, and ends it", async () => {
      const club = await buildClub(s);
      const { invitation, accept } = await invited(club.id);
      const list = await api(club.manager.id, "GET", `/clubs/${club.id}/invitations`);
      expect(list.json<InvitationList>().items).toMatchObject([
        { id: invitation.id, byOperator: true, createdBy: null, state: "active" },
      ]);
      const revoked = await api(
        club.manager.id,
        "POST",
        `/clubs/${club.id}/invitations/${invitation.id}/revoke`,
      );
      expect(revoked.statusCode, revoked.body).toBe(200);
      await sentDaysAgo(invitation.id, 8);
      expect(detail(await accept())).toBe("invitation_invalid");
      expect((await lookup(invitation.id)).status).toBe(409);
    });

    it("opens at once in a club without a manager", async () => {
      const club = await buildClub(s);
      await loseManagers(club.id);
      const { invitation, accept } = await invited(club.id);
      expect(invitation.acceptableFrom).toBeNull();
      expect((await lookup(invitation.id)).body.acceptableFrom).toBeNull();
      const res = await accept();
      expect(res.statusCode, res.body).toBe(200);
    });

    it("says that a manager has been active since, never who or when", async () => {
      const club = await buildClub(s);
      const member = await buildPerson(s);
      await s.memberships.addMember(club.ctx, member.id);
      await api(club.manager.id, "GET", "/me");
      const { invitation } = await invited(club.id);
      const active = async () =>
        (await api(operator.id, "GET", `/ops/clubs/${club.id}`)).json<OpsClub>()
          .managerInvitations[0]!.managerActive;
      expect(invitation.managerActive).toBe(false);
      await api(member.id, "GET", "/me");
      expect(await active()).toBe(false);
      expect((await api(club.manager.id, "GET", "/me")).statusCode).toBe(200);
      expect(await active()).toBe(true);
      const { rows } = await t.query<{ n: number }>(
        "admin",
        `SELECT count(*)::int AS n FROM history.record_changes
         WHERE record_id = $1 AND actor_person_id = $2`,
        [invitation.id, club.manager.id],
      );
      expect(rows).toEqual([{ n: 0 }]);
    });

    it("is something to look at on the first page, and a filter among the clubs", async () => {
      const club = await buildClub(s);
      const { invitation } = await invited(club.id);
      const count = async () =>
        (await api(operator.id, "GET", "/ops/overview"))
          .json<OpsOverview>()
          .issues.find((i) => i.issue === "operator_invitations")?.count ?? 0;
      const listed = async () =>
        (await api(operator.id, "GET", "/ops/clubs?invited=1&limit=100"))
          .json<OpsClubPage>()
          .items.map((c) => c.id);
      const before = await count();
      expect(before).toBeGreaterThan(0);
      expect(await listed()).toContain(club.id);
      await api(club.manager.id, "POST", `/clubs/${club.id}/invitations/${invitation.id}/revoke`);
      expect(await count()).toBe(before - 1);
      expect(await listed()).not.toContain(club.id);
      const seen = await api(volunteer.id, "GET", "/ops/overview");
      expect(seen.body).not.toContain("operator_invitations");
    });

    it("is the only way in: appointing directly needs a club without a manager", async () => {
      const club = await buildClub(s);
      const member = await buildPerson(s);
      await s.memberships.addMember(club.ctx, member.id);
      const appoint = (personId: string) =>
        api(operator.id, "POST", `/ops/clubs/${club.id}/managers`, {
          personId,
          reason,
          explanation,
        });
      expect(detail(await appoint(member.id))).toBe("club_has_manager");
      await s.memberships.addMember(club.ctx, operator.id);
      await loseManagers(club.id);
      expect(detail(await appoint(operator.id))).toBe("operator_not_self");
      const res = await appoint(member.id);
      expect(res.statusCode, res.body).toBe(201);
    });
  });

  it("wants both texts, for everything that touches a club", async () => {
    const club = await buildClub(s);
    for (const texts of [
      { reason: "  ", explanation: "Your board asked" },
      { reason: "The board asked" },
      { reason: "The board asked", explanation: "  " },
    ]) {
      const res = await api(operator.id, "POST", `/ops/clubs/${club.id}/manager-invitations`, {
        email: "a@example.test",
        ...texts,
      });
      expect(res.statusCode, JSON.stringify(texts)).toBe(400);
    }
    // Two people confirm a suspension, and the club's own can be the second:
    // the operators' part of it has no page yet (part D).
    const EXCEPT = ["club.administrators.confirm_suspension"];
    const missing = app.app
      .get(EndpointRegistry)
      .all()
      .filter(
        (e) =>
          e.method !== "GET" &&
          "permission" in e.access &&
          e.access.permission in OPERATOR_PERMISSIONS &&
          !EXCEPT.includes(e.access.permission) &&
          /:clubId|:invoiceId/.test(e.fullPath),
      )
      .map((e) => {
        const fields = Object.keys(
          (e.request?.body as { shape?: object } | undefined)?.shape ?? {},
        );
        return { path: `${e.method} ${e.fullPath}`, fields };
      });
    expect(missing.length).toBeGreaterThan(4);
    for (const { path, fields } of missing) {
      expect(fields, path).toContain("explanation");
      expect(
        fields.some((f) => f === "reason" || f === "internalReason"),
        path,
      ).toBe(true);
    }
  });
});

describe("a person's sessions", () => {
  it("ends them by login address, with the same answer for an unknown one", async () => {
    const person = await withLogin("lost.phone@example.test");
    const sid = uuidv7();
    expect((await api(person.id, "GET", "/me/clubs", undefined, { sid })).statusCode).toBe(200);
    const reason = "Lost phone, called from the club's number";
    const known = await api(operator.id, "POST", "/ops/sessions/end", {
      email: "Lost.Phone@example.test",
      reason,
    });
    const unknown = await api(operator.id, "POST", "/ops/sessions/end", {
      email: "nobody@example.test",
      reason,
    });
    expect(known.statusCode, known.body).toBe(200);
    expect([known.statusCode, known.body]).toEqual([unknown.statusCode, unknown.body]);
    expect(await recorded("account.sessions.ended")).toMatchObject({ reason, club_id: null });
    const { rows } = await t.query<{ n: number }>(
      "admin",
      `SELECT count(*)::int AS n FROM audit.events e JOIN accounts a ON a.id = e.resource_id
       WHERE e.action = 'account.sessions.ended' AND a.person_id = $1`,
      [person.id],
    );
    expect(rows[0]!.n).toBe(1);
  });
});

describe("jobs", () => {
  it("shows failed jobs by cause, never the error or the payload; runs again and drops", async () => {
    const club = await buildClub(s);
    const secret = "anna.lindqvist@example.test";
    const first = await failJob("noop", { clubId: club.id }, `connect ECONNREFUSED ${secret}`);
    const second = await failJob("noop", { clubId: club.id }, "connect ECONNREFUSED 10.0.0.1");
    await failJob("noop", {}, `Error: strange ${secret}`);
    const jobs = await api(operator.id, "GET", "/ops/jobs");
    expect(jobs.statusCode, jobs.body).toBe(200);
    expect(jobs.body).not.toContain(secret);
    expect(jobs.body).not.toContain(club.id);
    expect(jobs.json<OpsJobs>().failed).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ task: "noop", cause: "connection", count: 2, clubs: 1 }),
        expect.objectContaining({ task: "noop", cause: "other", count: 1, clubs: 0 }),
      ]),
    );
    const page = await api(operator.id, "GET", `/ops/clubs/${club.id}`);
    expect(page.json<OpsClub>().failedJobs).toBe(2);

    const reason = "The storage answers again";
    const key = { task: "noop", event: null, cause: "connection" };
    const retried = await api(operator.id, "POST", "/ops/jobs/retry", { ...key, reason });
    expect(retried.statusCode, retried.body).toBe(200);
    expect(retried.json()).toEqual({ count: 2 });
    const { rows } = await t.query<{ attempts: number }>(
      "admin",
      "SELECT attempts FROM graphile_worker._private_jobs WHERE id = ANY ($1)",
      [[first, second]],
    );
    expect(rows).toEqual([{ attempts: 0 }, { attempts: 0 }]);
    expect(await audited("job.retried")).toMatchObject({ actor_person_id: operator.id });
    const nothing = await api(operator.id, "POST", "/ops/jobs/retry", { ...key, reason });
    expect(nothing.statusCode).toBe(409);
    expect(detail(nothing)).toBe("nothing_failed");

    const dropped = await api(operator.id, "POST", "/ops/jobs/drop", {
      task: "noop",
      event: null,
      cause: "other",
      reason,
    });
    expect(dropped.json()).toEqual({ count: 1 });
    expect(await recorded("job.dropped")).toMatchObject({ reason });
    expect((await api(operator.id, "GET", "/ops/jobs")).json<OpsJobs>().failed).toEqual([]);
  });

  it("puts an event that failed for good back in line", async () => {
    const club = await buildClub(s);
    const { rows } = await t.query<{ id: string }>(
      "admin",
      `UPDATE outbox.events SET status = 'failed' WHERE id = (
         SELECT id FROM outbox.events WHERE club_id = $1 LIMIT 1) RETURNING id`,
      [club.id],
    );
    const eventId = rows[0]!.id;
    await failJob("outbox:dispatch", { eventId }, "Failed query: select 1");
    const [failed] = (await api(operator.id, "GET", "/ops/jobs")).json<OpsJobs>().failed;
    expect(failed).toMatchObject({ task: "outbox:dispatch", cause: "database", clubs: 1 });
    expect(failed!.event).not.toBeNull();
    const res = await api(operator.id, "POST", "/ops/jobs/retry", {
      task: failed!.task,
      event: failed!.event,
      cause: failed!.cause,
      reason: "The migration is in place",
    });
    expect(res.json(), res.body).toEqual({ count: 1 });
    const { rows: after } = await t.query<{ status: string }>(
      "admin",
      "SELECT status FROM outbox.events WHERE id = $1",
      [eventId],
    );
    expect(after[0]!.status).toBe("pending");
  });

  it("sends the last week's failed emails again", async () => {
    const person = await buildPerson(s);
    await t.query(
      "admin",
      `WITH n AS (
         INSERT INTO notifications (recipient_person_id, category, type, subject_type, dedupe_key)
         VALUES ($1, 'account', 'test', 'account', 'ops-console') RETURNING id)
       INSERT INTO notification_deliveries (notification_id, channel, status, attempts, error_code)
       SELECT id, 'email', 'failed', 5, 'smtp_error' FROM n`,
      [person.id],
    );
    const { messages } = (await api(operator.id, "GET", "/ops/jobs")).json<OpsJobs>();
    expect(messages).toMatchObject([{ channel: "email", code: "smtp_error", count: 1 }]);
    const res = await api(operator.id, "POST", "/ops/messages/retry", {
      channel: "email",
      code: "smtp_error",
      reason: "The mail server is back",
    });
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ count: 1 });
    const { rows } = await t.query(
      "admin",
      `SELECT d.status, d.attempts, d.error_code FROM notification_deliveries d
       JOIN notifications n ON n.id = d.notification_id WHERE n.recipient_person_id = $1`,
      [person.id],
    );
    expect(rows).toEqual([{ status: "queued", attempts: 0, error_code: null }]);
  });
});

describe("the first page", () => {
  it("says what is wrong from the stored numbers, and that the worker has stopped", async () => {
    const before = (await api(operator.id, "GET", "/ops/overview")).json<OpsOverview>();
    expect(before.issues.map((i) => i.issue)).toContain("status_old");
    await t.query(
      "admin",
      `INSERT INTO ops.system_status (measured_at, vacuum_backlog, transaction_id_age,
         statements_slower, statements_more_pages, failed_jobs, failed_emails,
         clubs_without_manager, database_bytes, disk_free_bytes, disk_total_bytes)
       VALUES (now(), 0.4, 1000, 0, 0, 3, 0, 1, 5000000, 5, 100)`,
    );
    await t.query(
      "admin",
      `INSERT INTO ops.job_runs (task, schedule, every_seconds, known_since, last_run_at, last_ok)
       VALUES ('late:job', '7 * * * *', 3600, now() - interval '3 days', now() - interval '1 day', true),
              ('fine:job', '7 * * * *', 3600, now() - interval '3 days', now(), true)`,
    );
    const { issues, fine, billingEnabled } = (
      await api(operator.id, "GET", "/ops/overview")
    ).json<OpsOverview>();
    expect(billingEnabled).toBe(false);
    expect(issues).toEqual(
      expect.arrayContaining([
        { issue: "jobs_failed", kind: "problem", count: 3 },
        { issue: "jobs_late", kind: "problem", count: 1 },
        { issue: "clubs_without_manager", kind: "problem", count: 1 },
        { issue: "disk", kind: "problem", count: null },
      ]),
    );
    expect(fine).toEqual(
      expect.arrayContaining(["status_old", "vacuum", "emails_failed", "creation_requests"]),
    );
    // Billing is off: neither wrong nor fine.
    expect(JSON.stringify([issues, fine])).not.toContain("invoices");
    const jobs = (await api(operator.id, "GET", "/ops/jobs")).json<OpsJobs>();
    expect(jobs.scheduled).toMatchObject([
      { task: "fine:job", late: false },
      { task: "late:job", late: true },
    ]);
  });

  it("answers the applets and the database report without a value or a name", async () => {
    const applets = await api(operator.id, "GET", "/ops/applets");
    expect(applets.statusCode, applets.body).toBe(200);
    expect(applets.json<OpsApplets>().items[0]).toMatchObject({
      publisherName: null,
      blocked: false,
      numbers: null,
    });
    const empty = await api(operator.id, "GET", "/ops/database-report");
    expect(empty.statusCode, empty.body).toBe(200);
    expect(empty.json()).toMatchObject({ period: null, statements: [] });
    await t.query(
      "admin",
      `INSERT INTO ops.index_stats (day, index_name, table_name, scans, size_bytes)
       VALUES (current_date, 'public.people_pkey', 'public.people', 3, 100)`,
    );
    const report = await api(operator.id, "GET", "/ops/database-report?days=30");
    expect(report.statusCode, report.body).toBe(200);
    expect(report.json()).toMatchObject({ period: { days: 1 }, unusedIndexes: [] });
  });
});

describe("the operators", () => {
  const list = async () =>
    (await api(operator.id, "GET", "/ops/operators")).json<OperatorList>().items;

  it("are appointed by login address; a volunteer only for support, after an agreement", async () => {
    await withLogin("new.operator@example.test");
    const reason = "Takes over billing";
    const appoint = (body: object) =>
      api(operator.id, "POST", "/ops/operators", {
        email: "new.operator@example.test",
        label: "Fakturor",
        volunteer: false,
        agreementSignedOn: null,
        capabilities: ["billing"],
        reason,
        ...body,
      });
    const unknown = await appoint({ email: "stranger@example.test" });
    expect(detail(unknown)).toBe("operator_no_account");
    expect((await appoint({ volunteer: true, capabilities: ["support"] })).statusCode).toBe(400);
    const tooMuch = { volunteer: true, agreementSignedOn: "2026-12-01" };
    expect((await appoint(tooMuch)).statusCode).toBe(400);
    const done = await appoint({});
    expect(done.statusCode, done.body).toBe(200);
    expect(detail(await appoint({}))).toBe("operator_exists");
    expect(await recorded("platform.operator.added")).toMatchObject({ reason });

    const added = (await list()).find((o) => o.label === "Fakturor")!;
    expect(added).toMatchObject({ capabilities: ["billing"], volunteer: false, me: false });
    const changed = await api(operator.id, "PUT", `/ops/operators/${added.id}/capabilities`, {
      capabilities: ["billing", "messages"],
      reason,
    });
    expect(changed.statusCode, changed.body).toBe(200);
    expect((await list()).find((o) => o.id === added.id)!.capabilities).toEqual([
      "billing",
      "messages",
    ]);
    const ended = await api(operator.id, "POST", `/ops/operators/${added.id}/end`, { reason });
    expect(ended.statusCode, ended.body).toBe(200);
    expect((await list()).find((o) => o.id === added.id)).toBeUndefined();
    expect(await audited("platform.operator.ended")).toMatchObject({ resource_id: added.id });
  });

  it("keeps a volunteer to support, also in the database", async () => {
    const support = (await list()).find((o) => o.label === "Support")!;
    expect(support).toMatchObject({ volunteer: true, agreementSignedOn: "2026-12-01" });
    const res = await api(operator.id, "PUT", `/ops/operators/${support.id}/capabilities`, {
      capabilities: ["support", "clubs"],
      reason: "Helps with clubs too",
    });
    expect(detail(res)).toBe("operator_volunteer");
    await expect(
      t.query(
        "admin",
        "INSERT INTO platform_operator_capabilities (person_id, capability) VALUES ($1, 'clubs')",
        [volunteer.id],
      ),
    ).rejects.toThrow("volunteer");
  });

  it("never removes the last who can appoint, also when two go at the same time", async () => {
    const me = (await list()).find((o) => o.me)!;
    const reason = "Leaving";
    const end = await api(operator.id, "POST", `/ops/operators/${me.id}/end`, { reason });
    expect(end.statusCode).toBe(409);
    expect(detail(end)).toBe("last_operator");
    const less = await api(operator.id, "PUT", `/ops/operators/${me.id}/capabilities`, {
      capabilities: ["clubs"],
      reason,
    });
    expect(detail(less)).toBe("last_operator");

    const colleague = await buildPerson(s);
    const colleagueId = await addOperator(t, colleague.id, { label: "Kollega" });
    const both = await Promise.all([
      api(operator.id, "POST", `/ops/operators/${colleagueId}/end`, { reason }),
      api(colleague.id, "POST", `/ops/operators/${me.id}/end`, { reason }),
    ]);
    const { rows } = await t.query<{ n: number }>(
      "admin",
      `SELECT count(*)::int AS n FROM platform_operator_capabilities
       WHERE capability = 'operators' AND valid_to IS NULL`,
    );
    expect(rows[0]!.n, both.map((r) => r.body).join()).toBe(1);
    if ((await api(operator.id, "GET", "/ops/operators")).statusCode === 200) return;
    // The colleague won: the rest of the file has its operator back.
    await addOperator(t, operator.id, { label: "Drift" });
  });

  it("ends their own access with a record of it, and it stops at once", async () => {
    const leaving = await buildPerson(s);
    const id = await addOperator(t, leaving.id, { label: "Slutar" });
    const res = await api(leaving.id, "POST", `/ops/operators/${id}/end`, { reason: "Moving on" });
    expect(res.statusCode, res.body).toBe(200);
    expect(await recorded("platform.operator.ended")).toMatchObject({
      operator_person_id: leaving.id,
      reason: "Moving on",
    });
    expect((await api(leaving.id, "GET", "/ops/overview")).statusCode).toBe(403);
    const log = await api(operator.id, "GET", "/ops/operator-actions");
    expect(log.json<OperatorActionPage>().items[0]).toMatchObject({
      action: "platform.operator.ended",
      operator: "Slutar",
      reason: "Moving on",
    });
  });
});
