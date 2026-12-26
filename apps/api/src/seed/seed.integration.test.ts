// SPDX-License-Identifier: AGPL-3.0-only
// The demo scenario (docs/seed-data.md, docs/demodata) seeded through the
// domain services: structure (snapshot of a summary), determinism, every
// persona's relationships, the replayed history, reserved test data, the
// persona picker and protected identity with the real demo data. Also the
// minimal and load scenarios.

import type { OperatorAppointment } from "@laganda/db/admin";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { devToken, TEST_DEV_AUTH_KEY } from "../testing/oidc.ts";
import { summariseSeed } from "../testing/seed-summary.ts";
import { createCoreServices } from "../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../testing/test-app.ts";
import { type DemoData, loadDemoData } from "./demodata.ts";
import { type Scenario, seed } from "./runner.ts";
import { SeedClock } from "./time.ts";

const data: DemoData = loadDemoData();
const clock = new SeedClock();
const id = (key: string) => {
  const found = [...data.personas, ...data.clubs, ...data.groups].find((x) => x.key === key);
  if (!found) throw new Error(`unknown key ${key}`);
  return found.id;
};

async function seeded(
  scenario: Scenario,
  size?: number,
  billingEnabled = false,
): Promise<{ t: TestDatabase; ms: number }> {
  const t = await createTestDatabase();
  await t.query("admin", "INSERT INTO app_meta.seed_mode DEFAULT VALUES");
  const started = performance.now();
  await seed(
    {
      db: t.db,
      services: createCoreServices(t.db),
      clock,
      addPlatformOperator: async (personId: string, appointment?: OperatorAppointment) => {
        await addOperator(t, personId, appointment);
      },
      admin: async (sql) => {
        await t.query("admin", sql);
      },
      billingEnabled,
    },
    { scenario, data, ...(size ? { size } : {}) },
  );
  return { t, ms: performance.now() - started };
}

let first: TestDatabase;
let second: TestDatabase;

beforeAll(async () => {
  ({ t: first } = await seeded("demo"));
  // The second run with billing on: the same people and clubs, plus billing data.
  ({ t: second } = await seeded("demo", undefined, true));
}, 120_000);
afterAll(async () => {
  await first?.drop();
  await second?.drop();
});

describe("demo scenario", () => {
  it("has billing data only with billing on: SVK paid, IKN free, FIL in a trial ending in 10 days", async () => {
    const subscriptions = (t: TestDatabase) =>
      t
        .query<{ club: string; plan: string; status: string; trial_days: number | null }>(
          "admin",
          `SELECT c.slug AS club, p.key AS plan, s.status,
                  round(extract(epoch FROM s.trial_ends_at - now()) / 86400)::int AS trial_days
           FROM billing.subscriptions s JOIN billing.plans p ON p.id = s.plan_id
           JOIN clubs c ON c.id = s.club_id ORDER BY c.slug`,
        )
        .then((r) => r.rows);
    expect(await subscriptions(first)).toEqual([]);
    const withBilling = await subscriptions(second);
    const byClub = Object.fromEntries(withBilling.map((r) => [r.club, r]));
    expect(byClub[data.clubs.find((c) => c.key === "svk")!.slug]).toMatchObject({
      plan: "standard",
      status: "active",
    });
    expect(byClub[data.clubs.find((c) => c.key === "ikn")!.slug]).toMatchObject({
      plan: "free",
      status: "active",
    });
    expect(byClub[data.clubs.find((c) => c.key === "fil")!.slug]).toMatchObject({
      plan: "standard",
      status: "trial",
      trial_days: 10,
    });
  });

  it("creates exactly the clubs, groups and personas of docs/seed-data.md", async () => {
    expect(await summariseSeed(first, data)).toMatchSnapshot();
  });

  it("has two operators, one with support only, and a job that was given up on (P3.26)", async () => {
    const operators = await first.query<{ label: string; volunteer: boolean; n: number }>(
      "admin",
      `SELECT o.label, o.volunteer, (SELECT count(*)::int FROM platform_operator_capabilities c
         WHERE c.person_id = o.person_id) AS n FROM platform_operators o ORDER BY o.label`,
    );
    expect(operators.rows).toEqual([
      { label: "Drift", volunteer: false, n: 6 },
      { label: "Support (ideell)", volunteer: true, n: 1 },
    ]);
    const failed = await first.query(
      "admin",
      "SELECT task_identifier AS task FROM graphile_worker.jobs WHERE attempts >= max_attempts",
    );
    expect(failed.rows).toEqual([{ task: "members:purge_imports" }]);
  });

  it("has a security message that one club has not confirmed (P3.26)", async () => {
    const { rows } = await first.query(
      "admin",
      `SELECT c.name, mc.recipients, mc.reminded_at IS NOT NULL AS reminded,
         m.sent_clubs - m.confirmed_clubs AS left
       FROM platform_messages m
       JOIN platform_message_clubs mc ON mc.message_id = m.id AND mc.confirmed_at IS NULL
       JOIN clubs c ON c.id = mc.club_id`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ reminded: true, left: 1 });
  });

  it("has a tester who may switch the app to the test server (S.4)", async () => {
    const { rows } = await first.query("admin", "SELECT label, valid_to FROM test_server_users");
    expect(rows).toEqual([{ label: "Karin, lagvyn", valid_to: null }]);
  });

  it("is deterministic: identical IDs and summaries", async () => {
    expect(await summariseSeed(second, data)).toEqual(await summariseSeed(first, data));
    const ids = async (t: TestDatabase) =>
      (await t.query<{ id: string }>("admin", "SELECT id FROM people ORDER BY id")).rows.map(
        (r) => r.id,
      );
    expect(await ids(second)).toEqual(await ids(first));
    expect(await ids(first)).toEqual(
      expect.arrayContaining(data.personas.filter((p) => p.login !== "invited").map((p) => p.id)),
    );
  });

  it("matches every relationship in docs/demodata", async () => {
    const summary = (await summariseSeed(first, data)).personas as Record<
      string,
      { memberships: string[]; roles: string[]; groups: string[]; guardians: string[] }
    >;
    const r = data.relationships;
    const movedFrom = new Set(
      data.history.flatMap((h) => (h.action === "group.move" ? [`${h.person}/${h.from}`] : [])),
    );
    // Membership types changed later in history.json (P1.9).
    const retyped = new Map(
      data.history.flatMap((h) =>
        h.action === "membership.type" ? [[`${h.person}/${h.club}`, h.membershipType]] : [],
      ),
    );
    for (const m of r.memberships) {
      const type = retyped.get(`${m.person}/${m.club}`) ?? m.membershipType;
      expect(summary[m.person]!.memberships, `${m.person} in ${m.club}`).toContain(
        `${m.club}: ${m.status} (${type})`,
      );
    }
    // A confirmed suspension (P1.15 A3) ends the target's administrator roles.
    const suspended = new Set(r.administratorSuspensions.map((x) => `${x.target}/${x.club}`));
    for (const role of r.roles) {
      const ended = role.until || suspended.has(`${role.person}/${role.club}`);
      expect(summary[role.person]!.roles, `${role.person} ${role.role}`).toContain(
        `${role.club}: ${role.role}${ended ? " (ended)" : ""}`,
      );
    }
    for (const g of r.groupMemberships) {
      const ended = movedFrom.has(`${g.person}/${g.group}`);
      expect(summary[g.person]!.groups, `${g.person} in ${g.group}`).toContain(
        `${g.group}: ${g.function}${ended ? " (ended)" : ""}`,
      );
    }
    for (const g of r.guardianships.filter((x) => x.status === "active")) {
      // Guardianships a club manager ended (with a reason) stay as history.
      const status = g.ended ? "ended" : "active";
      expect(
        summary[g.ward]!.guardians.some((x) => x.startsWith(`${g.guardian}: ${g.kind} ${status}`)),
        `${g.guardian} of ${g.ward}`,
      ).toBe(true);
    }
    for (const c of data.clubs) {
      const founder = summary[c.foundedBy]!.memberships;
      expect(founder.some((m) => m.startsWith(`${c.key}: active`))).toBe(true);
    }
  });

  it("replays history with the right actors and past times", async () => {
    const change = async (table: string, recordId: string, column: string) =>
      (
        await first.query<{ actor: string | null; kind: string; days: number }>(
          "admin",
          `SELECT actor_person_id AS actor, actor_kind AS kind,
                  round(extract(epoch FROM now() - changed_at) / 86400)::int AS days
           FROM history.record_changes
           WHERE table_name = $1 AND record_id = $2 AND $3 = ANY (changed_columns) AND operation = 'UPDATE'
           ORDER BY changed_at DESC LIMIT 1`,
          [table, recordId, column],
        )
      ).rows[0];
    // Erik updated his own phone number two months ago.
    const phone = await change("public.people", id("erik"), "phone");
    expect(phone).toMatchObject({ actor: id("erik"), kind: "person" });
    expect(phone!.days).toBeGreaterThanOrEqual(58);
    expect(phone!.days).toBeLessThanOrEqual(62);

    // Anna accepted Peter's hand-over last year, which ended his manager role.
    const { rows: roles } = await first.query<{ id: string; valid_to: Date }>(
      "admin",
      "SELECT id, valid_to FROM club_role_assignments WHERE person_id = $1 AND club_id = $2 AND role = 'club_manager'",
      [id("peter"), id("svk")],
    );
    expect(roles).toHaveLength(1);
    const ended = await change("public.club_role_assignments", roles[0]!.id, "valid_to");
    expect(ended).toMatchObject({ actor: id("anna"), kind: "person" });
    expect(ended!.days).toBeGreaterThanOrEqual(364);
    expect(Math.abs(roles[0]!.valid_to.getTime() - clock.at("-1y").getTime())).toBeLessThan(
      86_400_000,
    );

    // Anna moved Elsa from Minivolley to F2017 half a year ago.
    const { rows: moved } = await first.query<{ id: string }>(
      "admin",
      "SELECT id FROM group_memberships WHERE person_id = $1 AND group_id = $2",
      [id("elsa"), id("svk-minivolley")],
    );
    expect(await change("public.group_memberships", moved[0]!.id, "valid_to")).toMatchObject({
      actor: id("anna"),
    });

    // Anna approved Johan's join request last year.
    const { rows: johan } = await first.query<{ id: string }>(
      "admin",
      "SELECT id FROM join_requests WHERE person_id = $1 AND club_id = $2 AND status = 'approved'",
      [id("johan"), id("svk")],
    );
    const approved = await change("public.join_requests", johan[0]!.id, "status");
    expect(approved).toMatchObject({ actor: id("anna") });
    expect(approved!.days).toBeGreaterThanOrEqual(364);

    // A system job expired an offer yesterday.
    const { rows: expired } = await first.query<{ id: string }>(
      "admin",
      "SELECT id FROM group_waitlist_entries WHERE status = 'expired'",
    );
    expect(expired).toHaveLength(1);
    expect(await change("public.group_waitlist_entries", expired[0]!.id, "status")).toMatchObject({
      actor: null,
      kind: "system_job",
      days: 1,
    });

    // Backdating relationships wrote no history of its own.
    const { rows: seedJobs } = await first.query<{ n: number }>(
      "admin",
      "SELECT count(*)::int AS n FROM history.record_changes WHERE request_id = 'job:seed:backdate'",
    );
    expect(seedJobs[0]!.n).toBe(0);
  });

  it("has answers and attendance (P1.5): Elsa's changed answer, Sara's correction, a guest, a call-up", async () => {
    const id = (key: string) => data.personas.find((p) => p.key === key)!.id;
    const { rows: elsa } = await first.query<{ status: string; responded_by_person_id: string }>(
      "admin",
      "SELECT status, responded_by_person_id FROM activity_responses WHERE person_id = $1",
      [id("elsa")],
    );
    expect(elsa).toEqual([{ status: "not_attending", responded_by_person_id: id("mikael") }]);
    const { rows: alva } = await first.query<{ status: string; recorded_by_person_id: string }>(
      "admin",
      `SELECT status, recorded_by_person_id FROM attendance_records
       WHERE person_id = $1 AND corrected_reason = 'Fel markering'`,
      [id("alva")],
    );
    expect(alva).toEqual([{ status: "present", recorded_by_person_id: id("sara") }]);
    const { rows: counts } = await first.query<{ guests: number; sessions: number; own: number }>(
      "admin",
      `SELECT (SELECT count(*) FROM attendance_records WHERE guest)::int AS guests,
              (SELECT count(DISTINCT activity_id) FROM attendance_records)::int AS sessions,
              (SELECT count(*) FROM activity_responses WHERE person_id IN ($1, $2)
                 AND responded_by_person_id = person_id)::int AS own`,
      [id("oskar"), id("liam")],
    );
    expect(counts[0]?.guests).toBe(1);
    expect(counts[0]?.sessions).toBeGreaterThan(40);
    expect(counts[0]?.own).toBe(2);
    // The P2012 match's call-up (#19): Oskar is called up, Liam is not.
    const { rows: called } = await first.query<{ person_id: string }>(
      "admin",
      `SELECT i.person_id FROM activity_invitees i
       JOIN activities a ON a.id = i.activity_id AND a.invitees_only
       WHERE i.person_id IN ($1, $2)`,
      [id("oskar"), id("liam")],
    );
    expect(called).toEqual([{ person_id: id("oskar") }]);
  });

  it("has events (P1.6): Höstcupen full with an offer run out, the party with Nadia", async () => {
    const { rows } = await first.query<{ title: string; status: string; n: number }>(
      "admin",
      `SELECT e.title, r.status, count(*)::int AS n FROM event_registrations r
       JOIN events e ON e.id = r.event_id GROUP BY e.title, r.status ORDER BY e.title, r.status`,
    );
    expect(rows).toEqual([
      { title: "Avslutningsfest", status: "confirmed", n: 1 },
      { title: "Höstcupen i Strandviken", status: "cancelled", n: 1 },
      { title: "Höstcupen i Strandviken", status: "confirmed", n: 5 },
      { title: "Höstcupen i Strandviken", status: "offered", n: 1 },
      { title: "Höstcupen i Strandviken", status: "waitlisted", n: 3 },
    ]);
    const { rows: offer } = await first.query<{ due: boolean }>(
      "admin",
      "SELECT offer_expires_at < now() AS due FROM event_registrations WHERE status = 'offered'",
    );
    expect(offer).toEqual([{ due: true }]);
    // Alva's allergy is sealed, also in record history.
    const { rows: plain } = await first.query<{ n: number }>(
      "admin",
      `SELECT (SELECT count(*) FROM event_registrations WHERE sensitive_answers LIKE '%Nötter%'
                 OR answers::text LIKE '%Nötter%')::int
            + (SELECT count(*) FROM history.record_changes WHERE concat(old_values, new_values) LIKE '%Nötter%')::int AS n`,
    );
    expect(plain[0]!.n).toBe(0);
  });

  it("uses reserved test data only", async () => {
    const { rows } = await first.query<{ email: string }>(
      "admin",
      `SELECT email FROM accounts UNION ALL SELECT email FROM guardian_invitations
       UNION ALL SELECT email FROM invitations WHERE email IS NOT NULL
       UNION ALL SELECT email FROM account_invitations`,
    );
    expect(rows.length).toBeGreaterThan(20);
    for (const { email } of rows) expect(email).toMatch(/\.test$/);
    const { rows: numbers } = await first.query<{ n: number }>(
      "admin",
      "SELECT count(*)::int AS n FROM people WHERE personal_identity_number IS NOT NULL",
    );
    expect(numbers[0]!.n).toBe(0);
  });
});

describe("with the API", () => {
  let app: TestApp;

  beforeAll(async () => {
    app = await createTestApp(
      {
        NODE_ENV: "development",
        DATABASE_URL: first.url("app"),
        // The first database was seeded without billing data: with billing on
        // (the CI's second run) every club would lack its entitlements.
        BILLING_ENABLED: "false",
        DEV_AUTH: "true",
        DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
        ...NO_RATE_LIMITS,
      },
      [],
    );
  });
  afterAll(async () => {
    await app?.close();
  });

  const get = async (personKey: string, url: string) =>
    app.app
      .getHttpAdapter()
      .getInstance()
      .inject({
        method: "GET",
        url,
        headers: { authorization: `Bearer ${await devToken(id(personKey))}` },
      });

  it("lists the personas with descriptions in the DEV_AUTH picker", async () => {
    const res = await app.app
      .getHttpAdapter()
      .getInstance()
      .inject({ method: "GET", url: "/api/v1/dev/personas" });
    const { personas } = res.json<{
      personas: { person: { id: string }; description: string | null; hasAccount: boolean }[];
    }>();
    for (const p of data.personas.filter((x) => x.login !== "invited")) {
      const listed = personas.find((x) => x.person.id === p.id);
      expect(listed?.description, p.key).toBe(p.description);
      expect(listed?.hasAccount, p.key).toBe(p.login === "account");
    }
  });

  const roster = async (viewer: string, group: string) =>
    (await get(viewer, `/api/v1/groups/${id(group)}/members`)).json<{
      items: { person: { id: string; protected: boolean } }[];
      totalCount: number;
    }>();
  const entry = async (viewer: string, group: string, person: string) =>
    (await roster(viewer, group)).items.find((i) => i.person.id === person);

  it("shows F2017's whole waiting list to its owner and the club manager (P2.7b)", async () => {
    const queued = (await get("erik", `/api/v1/groups/${id("svk-f2017")}/waitlist`)).json<{
      items: { person: { id: string }; status: string }[];
    }>();
    const open = queued.items.filter((e) => e.status === "waiting" || e.status === "offered");
    // Five waiting (Viktor among them) and Wilma's outstanding offer.
    expect(open).toHaveLength(6);
    expect(open.map((e) => e.person.id)).toEqual(
      expect.arrayContaining([id("viktor"), id("wilma")]),
    );
    const managers = (await get("sara", `/api/v1/groups/${id("svk-f2017")}/waitlist`)).json<{
      items: unknown[];
    }>();
    expect(managers.items).toHaveLength(queued.items.length);
  });

  it("hides Nadia from other members, shows her with the icon to leaders, managers and Samira", async () => {
    const nadia = id("nadia");
    const asMaja = await roster("maja", "ikn-f2015");
    expect(asMaja.items.map((i) => i.person.id)).not.toContain(nadia);
    expect(asMaja.totalCount).toBe(asMaja.items.length + 1);
    for (const viewer of ["erik", "karin", "samira"]) {
      expect((await entry(viewer, "ikn-f2015", nadia))?.person.protected, viewer).toBe(true);
    }
  });

  it("applies the club-level flag Anna set on a Herr senior player", async () => {
    const { rows } = await first.query<{ person_id: string }>(
      "admin",
      "SELECT person_id FROM club_profiles WHERE club_id = $1 AND protected_identity_club",
      [id("svk")],
    );
    expect(rows).toHaveLength(1);
    const flagged = rows[0]!.person_id;
    expect((await entry("johan", "svk-herr", flagged))?.person.protected).toBe(true);
    expect((await entry("anna", "svk-herr", flagged))?.person.protected).toBe(true);
    expect(await entry("lars", "svk-herr", flagged)).toBeUndefined();
  });

  // P1.2 acceptance: the registers of the demo clubs.
  it("lets Johan find Elsa and list F2017 without photo consent; Peter sees IKN's limited list", async () => {
    type Page = {
      access: string;
      items: { person: { id: string }; birthDate?: unknown; phone?: unknown }[];
    };
    const register = async (viewer: string, club: string, query: string) =>
      (await get(viewer, `/api/v1/clubs/${id(club)}/members?limit=200${query}`)).json<Page>();
    const ids = (page: Page) => page.items.map((i) => i.person.id);

    const els = await register("johan", "svk", "&q=els");
    expect(els.access).toBe("full");
    expect(ids(els)).toContain(id("elsa"));
    const noPhoto = await register(
      "johan",
      "svk",
      `&groupId=${id("svk-f2017")}&missingConsent=photo_publication`,
    );
    expect(ids(noPhoto)).toContain(id("alva"));
    expect(ids(noPhoto)).not.toContain(id("elsa"));
    // Lars's membership in SVK is paused, Ola's ended.
    expect(ids(await register("johan", "svk", "&status=paused"))).toEqual([id("lars")]);
    expect(ids(await register("johan", "svk", "&status=left"))).toContain(id("ola"));

    const peter = await register("peter", "ikn", "");
    expect(peter.access).toBe("limited");
    expect(ids(peter)).not.toContain(id("nadia"));
    expect(peter.items.every((i) => i.birthDate === undefined && i.phone === undefined)).toBe(true);
  });

  // P3.19: the federations' news, as the inbox shows it.
  it("has watches: SVK's inbox with RF and the volleyball feed, one forwarded; IKN, FIL", async () => {
    type Page = {
      items: {
        title: string;
        source: { name: { sv?: string } };
        readAt: string | null;
        handledAt: string | null;
        forwardedAnnouncementId: string | null;
        publishedAt: string | null;
      }[];
    };
    const inbox = async (viewer: string, club: string, state = "all") =>
      (
        await get(viewer, `/api/v1/clubs/${id(club)}/watches/items?limit=50&state=${state}`)
      ).json<Page>().items;
    const svk = await inbox("sara", "svk");
    // Three of RF's, five of the feed's six (one matches none of its keywords).
    expect(svk).toHaveLength(8);
    expect(new Set(svk.map((i) => i.source.name.sv))).toEqual(
      new Set(["Riksidrottsförbundet", "Svenska Volleybollförbundet"]),
    );
    expect(svk.map((i) => i.title)).not.toContain(
      "Förbundsmötet 2027: motioner senast den 31 januari",
    );
    const times = svk.map((i) => Date.parse(i.publishedAt ?? ""));
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(svk.filter((i) => i.readAt === null)).toHaveLength(4);
    const forwarded = svk.filter((i) => i.forwardedAnnouncementId !== null);
    expect(forwarded.map((i) => i.title)).toEqual(["Anmälan öppen till domarutbildning steg 1"]);
    expect(forwarded[0]!.handledAt).not.toBeNull();
    const draft = await get(
      "anna",
      `/api/v1/clubs/${id("svk")}/announcements/${forwarded[0]!.forwardedAnnouncementId}`,
    );
    expect(draft.json<{ announcement: { status: string } }>().announcement.status).toBe("draft");
    const unread = await get("sara", `/api/v1/clubs/${id("svk")}/watches/items/unread-count`);
    expect(unread.json<{ count: number }>().count).toBe(4);

    expect((await inbox("goran", "ikn")).map((i) => i.title)).toEqual([
      "Ändrade regler för LOK-stöd från den 1 juli",
      "Idrottslyftet 2027: nu kan föreningar söka",
    ]);
    expect(await inbox("kari", "fil")).toHaveLength(3);
    // Due in an hour: the API's job does not fetch the seeded sources at once.
    const { rows } = await first.query<{ due: boolean }>(
      "admin",
      `SELECT bool_and(next_fetch_at > now() + interval '50 minutes' AND last_success_at IS NOT NULL)
         AS due FROM watch_sources WHERE followers > 0`,
    );
    expect(rows[0]!.due).toBe(true);
  });

  // P3.8: SVK F2017's, IKN P2012's and FIL J2014's cash desks.
  it("has cash desks: F2017 with a receipt, an explanation and a contribution; IKN reconciled; FIL in NOK", async () => {
    type Desk = {
      desk: { id: string; balanceMinor: number; heldMinor: number; currency: string };
      openContributions: { id: string; paid: number; open: number; cancelled: number }[];
      canManage: boolean;
      lastReconciliation: { throughDate: string; differenceMinor: number } | null;
    };
    const desk = async (viewer: string, club: string, group: string) =>
      get(viewer, `/api/v1/clubs/${id(club)}/groups/${id(group)}/cash-desk`);
    const svk = (await desk("sara", "svk", "svk-f2017")).json<Desk>();
    // 500 kr moved to Volleybollsektionen's own desk (P3.20).
    expect(svk.desk).toMatchObject({ balanceMinor: 415_000, heldMinor: 60_000, currency: "SEK" });
    expect(svk.canManage).toBe(true);
    expect(svk.openContributions).toHaveLength(1);
    expect(svk.openContributions[0]).toMatchObject({ paid: 2, open: 1, cancelled: 1 });
    for (const reader of ["erik", "johan"]) {
      const read = await desk(reader, "svk", "svk-f2017");
      expect(read.statusCode, reader).toBe(200);
      expect(read.json<Desk>().canManage, reader).toBe(false);
    }
    // A player's view: the families' summary only.
    expect((await desk("maja", "svk", "svk-f2017")).statusCode).toBe(404);
    const summary = await get(
      "maja",
      `/api/v1/clubs/${id("svk")}/groups/${id("svk-f2017")}/cash-desk/summary`,
    );
    expect(summary.statusCode).toBe(200);
    const entries = (
      await get("erik", `/api/v1/clubs/${id("svk")}/cash-desks/${svk.desk.id}/entries`)
    ).json<{ items: { kind: string; receiptStatus: string; voucherId: string | null }[] }>().items;
    expect(entries.map((e) => e.kind).sort()).toEqual(
      [
        "contribution",
        "contribution",
        "cost",
        "cost",
        "deposit",
        "deposit",
        "opening",
        // To Volleybollsektionen's desk (P3.20).
        "transfer_out",
      ].sort(),
    );
    expect(
      entries
        .filter((e) => e.kind === "cost")
        .map((e) => e.receiptStatus)
        .sort(),
    ).toEqual(["attached", "explained"]);
    const { rows } = await first.query<{ series: string; centres: number }>(
      "admin",
      `SELECT s.code AS series, count(l.cost_centre_id)::int AS centres
       FROM cash_desk_entries e
       JOIN accounting_vouchers v ON v.id = e.voucher_id
       JOIN accounting_series s ON s.id = v.series_id
       JOIN accounting_voucher_lines l ON l.voucher_id = v.id
       WHERE e.desk_id = $1 GROUP BY s.code ORDER BY s.code`,
      [svk.desk.id],
    );
    expect(rows.map((r) => r.series)).toEqual(["B", "K"]);
    expect(rows.every((r) => r.centres > 0)).toBe(true);

    const ikn = (await desk("ahmed", "ikn", "ikn-p2012")).json<Desk>();
    expect(ikn.desk.balanceMinor).toBe(450_000);
    expect(ikn.canManage).toBe(true);
    expect(ikn.lastReconciliation?.differenceMinor).toBe(0);
    const fil = (await desk("kari", "fil", "fil-j2014")).json<Desk>();
    expect(fil.desk).toMatchObject({ balanceMinor: 120_000, currency: "NOK" });
  });

  // P3.10: SVK's budget in two versions and next year's draft; IKN's proposal; FIL has none.
  it("has budgets: SVK's adopted and revised, F2017's lines in next year's draft, IKN's proposal", async () => {
    type Budgets = { items: { id: string; name: string; versions: { status: string }[] }[] };
    const year = new Date().getUTCFullYear();
    const of = async (viewer: string, club: string) =>
      (await get(viewer, `/api/v1/clubs/${id(club)}/budgets`)).json<Budgets>().items;
    const svk = await of("mikael", "svk");
    expect(svk.map((b) => [b.name, b.versions.map((v) => v.status)])).toEqual([
      [`Budget ${year + 1}`, ["draft"]],
      [`Budget ${year}`, ["adopted", "superseded"]],
    ]);
    const team = await get("erik", `/api/v1/groups/${id("svk-f2017")}/budget`);
    expect(team.statusCode).toBe(200);
    const view = team.json<{
      followUp: { firstAdopted: unknown; totals: { income: Record<string, number> } };
      canManage: boolean;
    }>();
    expect(view.canManage).toBe(false);
    expect(view.followUp.firstAdopted).not.toBeNull();
    expect(view.followUp.totals.income).toMatchObject({
      budgetMinor: 7_600_000,
      firstAdoptedMinor: 7_400_000,
    });
    expect(view.followUp.totals.income.outcomeMinor).toBeGreaterThan(0);
    const ikn = await of("peter", "ikn");
    expect(ikn.map((b) => [b.name, b.versions.map((v) => v.status)])).toEqual([
      [`Budget ${year + 1}`, ["proposed"]],
    ]);
    expect(await of("kari", "fil")).toEqual([]);
  });

  // P3.9: claims paid out, duties bought out and a credit.
  it("has payouts: UB-1 sent in SVK, Anna's claim waiting in IKN, FIL's paid; buy-outs and a credit", async () => {
    type Batches = {
      items: { id: string; label: string; status: string; totalMinor: number; currency: string }[];
    };
    const batches = async (viewer: string, club: string) =>
      (await get(viewer, `/api/v1/clubs/${id(club)}/payout-batches`)).json<Batches>().items;
    expect(await batches("sara", "svk")).toMatchObject([
      { label: "UB-1", status: "sent", totalMinor: 82_900, currency: "SEK" },
    ]);
    expect(await batches("kari", "fil")).toMatchObject([
      { label: "UB-1", status: "paid", totalMinor: 34_900, currency: "NOK" },
    ]);
    expect(await batches("peter", "ikn")).toEqual([]);
    const waiting = (
      await get("peter", `/api/v1/clubs/${id("ikn")}/expense-claims?status=approved`)
    ).json<{ items: { claimant: { id: string } | null }[] }>().items;
    expect(waiting.map((c) => c.claimant?.id)).toEqual([id("anna")]);

    // Made-up accounts, sealed: only the last digits are kept readable.
    const accounts = await first.query<{ digits: string; sealed: boolean }>(
      "admin",
      `SELECT last_digits AS digits, number_encrypted NOT LIKE '%1200048%' AS sealed
       FROM expense_payout_accounts WHERE club_id = $1`,
      [id("ikn")],
    );
    expect(accounts.rows).toEqual([{ digits: "0048", sealed: true }]);

    const quotas = async (viewer: string) =>
      (await get(viewer, `/api/v1/me/duties?clubId=${id("svk")}`)).json<{
        quotas: { player: { id: string } | null; boughtOut: number; buyouts: unknown[] }[];
      }>().quotas;
    expect((await quotas("anna")).find((q) => q.player?.id === id("elsa"))).toMatchObject({
      boughtOut: 1,
    });
    expect((await quotas("erik")).find((q) => q.player?.id === id("maja"))).toMatchObject({
      boughtOut: 0,
      buyouts: [{ status: "open", amountMinor: 25_000 }],
    });
    const credits = (await get("sara", `/api/v1/clubs/${id("svk")}/fee-credits`)).json<{
      items: { payer: { id: string } | null; remainingMinor: number; source: string }[];
    }>().items;
    expect(credits).toMatchObject([
      { payer: { id: id("mikael") }, remainingMinor: 5_000, source: "overpayment" },
    ]);
  });

  // P3.20: SVK's sections and collection; IKN keeps its sport sections, the other clubs stay flat.
  it("has sections: Volleybollsektionen with its teams, a channel and a desk; the collection Ungdomslag", async () => {
    const { rows } = await first.query<{ id: string; name: string }>(
      "admin",
      `SELECT id, name FROM groups WHERE club_id = $1 AND kind IN ('section', 'collection')`,
      [id("svk")],
    );
    const named = (name: string) => rows.find((r) => r.name === name)!.id;
    const section = named("Volleybollsektionen");
    const tree = (await get("mats", `/api/v1/groups/${section}/tree?limit=50`)).json<{
      items: { name: string; depth: number }[];
    }>().items;
    expect(tree.map((g) => `${g.depth} ${g.name}`).sort()).toEqual(
      [
        "1 Herr senior",
        "1 Volleyboll ungdom",
        "2 Minivolley",
        `2 F${new Date().getUTCFullYear() - 9}`,
      ].sort(),
    );
    // Reach is not insight: Erik (F2017) is reached, the leaders see who.
    const reached = await get("mats", `/api/v1/groups/${section}/reached-members?limit=200`);
    expect(reached.statusCode).toBe(200);
    expect((await get("erik", `/api/v1/groups/${section}/reached-members`)).statusCode).toBe(403);
    const chats = (await get("erik", `/api/v1/clubs/${id("svk")}/groups/${section}/chats`)).json<{
      items: { id: string }[];
    }>().items;
    expect(chats).toHaveLength(1);
    const desk = (
      await get("sara", `/api/v1/clubs/${id("svk")}/groups/${section}/cash-desk`)
    ).json<{ desk: { balanceMinor: number } }>();
    expect(desk.desk.balanceMinor).toBe(50_000);
    const collection = (
      await get("anna", `/api/v1/groups/${named("Ungdomslag")}/collection`)
    ).json<{ rule: { kinds: string[] } | null; groups: { id: string }[] }>();
    expect(collection.rule?.kinds).toEqual(["team"]);
    expect(collection.groups.map((g) => g.id)).toEqual([id("svk-f2017")]);
  });

  it("hides Samira (protected guardian) from a coach, not from the club manager", async () => {
    const guardians = async (viewer: string) =>
      (await get(viewer, `/api/v1/people/${id("nadia")}?clubId=${id("ikn")}`)).json<{
        guardians: { person: { id: string; protected: boolean } }[];
      }>().guardians;
    expect((await guardians("erik")).map((g) => g.person.id)).not.toContain(id("samira"));
    expect(
      (await guardians("karin")).find((g) => g.person.id === id("samira"))?.person.protected,
    ).toBe(true);
  });
});

describe("minimal and load scenarios", () => {
  it("minimal: one club, one group, three people", async () => {
    const { t } = await seeded("minimal");
    try {
      const count = async (table: string) =>
        (await t.query<{ n: number }>("admin", `SELECT count(*)::int AS n FROM ${table}`)).rows[0]!
          .n;
      expect(await count("clubs")).toBe(1);
      expect(await count("groups")).toBe(1);
      expect(await count("people")).toBe(3);
      expect(await count("guardianships")).toBe(1);
    } finally {
      await t.drop();
    }
  });

  it("load --size 2: two clubs of 200 people and the large club of 10,000 members", async () => {
    const { t } = await seeded("load", 2);
    try {
      const { rows } = await t.query<{
        clubs: number;
        people: number;
        members: number;
        managers: number;
      }>(
        "admin",
        `SELECT (SELECT count(*) FROM clubs)::int AS clubs, (SELECT count(*) FROM people)::int AS people,
                (SELECT count(*) FROM club_memberships)::int AS members,
                (SELECT count(*) FROM club_role_assignments WHERE role = 'club_manager')::int AS managers`,
      );
      expect(rows[0]).toEqual({ clubs: 3, people: 10_400, members: 10_320, managers: 3 });
      const { rows: p15 } = await t.query<{ marks: number; answers: number }>(
        "admin",
        `SELECT (SELECT count(*) FROM attendance_records)::int AS marks,
                (SELECT count(*) FROM activity_responses)::int AS answers`,
      );
      expect(p15[0]?.marks).toBeGreaterThan(0);
      expect(p15[0]?.answers).toBeGreaterThan(0);
    } finally {
      await t.drop();
    }
    // Seeding 10,000 members takes its time on a shared CI runner; this test
    // checks what is seeded, not how fast (the demo scenario has its budget).
  }, 90_000);
});
