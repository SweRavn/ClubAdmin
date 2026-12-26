// SPDX-License-Identifier: AGPL-3.0-only
// Authorization and person visibility end to end through the HTTP API, on
// the "matrix" scenario (testing/scenarios.ts): the permission matrix for
// every permission endpoint, tenant isolation, protected identity, guardians
// acting on behalf of a ward and cache invalidation. The performance budgets are
// in authorization.performance.integration.test.ts, which runs by itself.

import {
  authorizationCacheHandler,
  type CacheVersions,
  outbox,
  type OutboxHandler,
  sql,
} from "@laganda/db";
import { addOperator, createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { createKeyring, generateKeyBase64, parseMasterKeys } from "@laganda/server-kit/crypto";
import {
  ON_BEHALF_OF_HEADER,
  PersonParamsSchema,
  relationshipSetKey,
  uuidv7,
  z,
} from "@laganda/shared";
import { Body, Controller, Module } from "@nestjs/common";
import type { InjectOptions } from "fastify";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { Endpoint } from "../../platform/http/endpoint.ts";
import { EndpointRegistry } from "../../platform/http/endpoint-registry.ts";
import { subscribeToFeatures } from "../../testing/billing.ts";
import { actor, buildPerson } from "../../testing/builders.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "../../testing/oidc.ts";
import {
  buildMatrixScenario,
  grantSupportAccess,
  MATRIX_PERSONAS,
  type MatrixPersona,
  type MatrixScenario,
} from "../../testing/scenarios.ts";
import { type CoreServices, createCoreServices } from "../../testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "../../testing/test-app.ts";
import { PeopleModule, PeopleService } from "../people/index.ts";
import { AuthorizationService } from "./authorization.service.ts";
import { PersonPresenter } from "./presenters/person.presenter.ts";
import {
  CurrentAuthorization,
  type RequestAuthorization,
  resourceOf,
} from "./request-authorization.ts";

const PhoneBody = z.object({ phone: z.string() });
/** Club A's treasurer role (P1.15 A2 rows). */
let treasurerRoleA = "";
/** Team T's cash desk (P3.8), sharing its summary with the families. */
let cashDeskId = "";
let bookingPlaceId = "";
let bookingSpaceId = "";
let bookingRequestId = "";
let bookingId = "";
/** A post of the coach in team T on the public page (P3.11 part B), with a picture. */
let publicPostId = "";
let publicPictureId = "";
/** What the member has asked about their data (P3.31). */
let privacyCaseId = "";
/** A date `offset` days from today, as the matrix scenario's series uses (P1.14 rows). */
const matrixDay = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const isoWeekdayOf = (date: string) => new Date(`${date}T00:00:00Z`).getUTCDay() || 7;

/** A write endpoint for the on-behalf-of test (write endpoints come with P1.x). */
@Controller("test-authz")
class OnBehalfController {
  private readonly people: PeopleService;

  constructor(people: PeopleService) {
    this.people = people;
  }

  @Endpoint({
    method: "POST",
    path: "people/:personId/phone",
    summary: "Test: update a phone number",
    access: { permission: "person.profile.update", resource: "person" },
    request: { params: PersonParamsSchema, body: PhoneBody },
    response: z.object({ ok: z.boolean() }),
    status: 200,
  })
  async update(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: z.infer<typeof PhoneBody>,
  ): Promise<{ ok: boolean }> {
    const { personId } = resourceOf(authz, "person");
    await this.people.updateProfile(authz.context, personId, { phone: body.phone });
    return { ok: true };
  }
}

@Module({ imports: [PeopleModule], controllers: [OnBehalfController] })
class OnBehalfModule {}

const VALKEY_URL = process.env.VALKEY_URL ?? "redis://127.0.0.1:6379";

let t: TestDatabase;
let s: CoreServices;
let app: TestApp;
let valkey: Redis;
let m: MatrixScenario;
let cacheHandler: OutboxHandler;

beforeAll(async () => {
  t = await createTestDatabase();
  // One set of keys for the app and the services (sealed questions, P3.31).
  const keys = { masterKeys: `test:${generateKeyBase64()}`, blindIndexKey: generateKeyBase64() };
  s = createCoreServices(t.db, {
    encryption: new FieldEncryption(
      createKeyring({
        masterKeys: parseMasterKeys(keys.masterKeys),
        blindIndexKey: keys.blindIndexKey,
      }),
    ),
  });
  valkey = new Redis(VALKEY_URL, { lazyConnect: true });
  await valkey.connect();
  const versions: CacheVersions = {
    bump: async (keys) => {
      for (const key of keys) await valkey.incr(key);
    },
  };
  cacheHandler = authorizationCacheHandler(versions);
  app = await createTestApp(
    {
      NODE_ENV: "development",
      DATABASE_URL: t.url("app"),
      ENCRYPTION_MASTER_KEYS: keys.masterKeys,
      BLIND_INDEX_KEY: keys.blindIndexKey,
      VALKEY_URL,
      DEV_AUTH: "true",
      DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
      CALENDAR_TOKEN_KEY: "calendar-token-key-for-tests-0123456789",
      // Upload and download links are signed offline (P2.2); nothing is stored.
      S3_ENDPOINT: "http://127.0.0.1:9",
      S3_PUBLIC_ENDPOINT: "https://s3.laganda.test",
      S3_REGION: "garage",
      S3_ACCESS_KEY_ID: "GKtest",
      S3_SECRET_ACCESS_KEY: "test-secret",
      // The matrix and the benchmark send many requests from one address.
      ...NO_RATE_LIMITS,
    },
    [OnBehalfModule],
  );
  m = await buildMatrixScenario(s, t);
  const { rows: roleRows } = await t.query<{ id: string; template_key: string }>(
    "admin",
    "SELECT id, template_key FROM public.roles WHERE club_id = $1 AND scope = 'club'",
    [m.clubA.id],
  );
  treasurerRoleA = roleRows.find((r) => r.template_key === "treasurer")!.id;
  const { rows: deskRows } = await t.query<{ id: string }>(
    "admin",
    `INSERT INTO public.cash_desks (club_id, group_id, name, holding, currency, shares_summary)
     VALUES ($1, $2, 'F2016', 'club_account', 'SEK', true) RETURNING id`,
    [m.clubA.id, m.team.id],
  );
  cashDeskId = deskRows[0]!.id;
  // Calendar feeds need the entitlement when CI runs with billing on (P1.11).
  await subscribeToFeatures(
    t,
    [m.clubA.id, m.clubB.id],
    [
      "accounting",
      "calendar_feeds",
      "chat",
      "documents",
      "finance",
      "payments",
      "member_fees",
      "automations",
      "public_pages",
      "facility_booking",
    ],
  );
  // Public club pages (P3.11 part B): what the coach has published.
  await t.query(
    "admin",
    `INSERT INTO public.club_public_sites (club_id, turned_on_at, blocks, group_items)
     VALUES ($1, now(), '[{"key":"news","shown":true}]', '{blog}')
     ON CONFLICT (club_id) DO UPDATE SET group_items = EXCLUDED.group_items`,
    [m.clubA.id],
  );
  await t.query(
    "admin",
    `INSERT INTO public.group_public_settings (club_id, group_id, slug, items)
     VALUES ($1, $2, 'team-t', '{blog}')
     ON CONFLICT (group_id) DO UPDATE SET items = EXCLUDED.items`,
    [m.clubA.id, m.team.id],
  );
  const { rows: postRows } = await t.query<{ id: string }>(
    "admin",
    `INSERT INTO public.public_posts (id, club_id, group_id, kind, title, body, author_person_id,
       status, published_at, slug)
     VALUES (uuidv7(), $1, $2, 'blog', 'Matrix', 'Matrix', $3, 'published', now(), 'matrix')
     RETURNING id`,
    [m.clubA.id, m.team.id, m.coach.id],
  );
  publicPostId = postRows[0]!.id;
  const { rows: pictureRows } = await t.query<{ id: string }>(
    "admin",
    `INSERT INTO public.public_pictures (id, club_id, purpose, post_id, content_type, size, status,
       held_reason, held_at, recognisable, alt, width, height)
     VALUES (uuidv7(), $1, 'post', $2, 'image/jpeg', 1000, 'ready', 'needs_approval', now(),
       'nobody', 'Matrix', 1600, 800) RETURNING id`,
    [m.clubA.id, publicPostId],
  );
  publicPictureId = pictureRows[0]!.id;
  // Facility booking (P3.15): a place and a request of the team, withdrawn.
  const { setup } = await s.bookings.updateSetup(m.clubA.ctx, m.locationId, {
    active: true,
    unitCount: 1,
    slotMinutes: 30,
    maxDaysAhead: 400,
    minHoursBefore: 0,
    bufferMinutes: 0,
    freeCancelDays: 7,
    directFor: "none",
    directWeekdays: [],
    membersMayRent: true,
    spaces: [{ name: "Hela", units: [1] }],
    hours: { weekly: [], dates: [] },
    confirm: true,
  });
  bookingPlaceId = setup.placeId!;
  bookingSpaceId = setup.spaces[0]!.id;
  const booking = await s.bookings.requestForGroup(
    m.clubA.ctx,
    m.team.id,
    {
      spaceId: bookingSpaceId,
      purpose: "training",
      date: "2030-05-01",
      startTime: "18:00",
      endTime: "19:00",
    },
    { decide: true },
  );
  bookingRequestId = booking.request.id;
  bookingId = booking.bookings[0]!.id;
  // A question about personal data (P3.31), which the member asked.
  const question = await s.privacyCases.ask(actor(m.member.id, m.clubA.id), m.member.id, {
    kind: "question",
    aboutContact: false,
    text: "Matrix",
  });
  privacyCaseId = question.id;
  await s.bookings.cancel(m.clubA.ctx, bookingRequestId, { decide: true });
  await dispatchPending();
});
afterAll(async () => {
  await app?.close();
  valkey?.disconnect();
  await t?.drop();
});

/** Runs the outbox handlers for all pending events, as the worker would. */
async function dispatchPending(): Promise<void> {
  const { rows } = await t.query<{ id: string }>(
    "admin",
    "SELECT id FROM outbox.events WHERE status <> 'done' ORDER BY created_at, id",
  );
  for (const { id } of rows) await outbox.dispatch(t.db, id, [cacheHandler]);
}

const inject = (options: InjectOptions) => app.app.getHttpAdapter().getInstance().inject(options);

async function get(
  personId: string,
  url: string,
  options: { mfa?: boolean; headers?: Record<string, string> } = {},
) {
  const token = await devToken(personId, { mfa: options.mfa ?? false });
  return inject({
    method: "GET",
    url,
    headers: { authorization: `Bearer ${token}`, ...options.headers },
  });
}

const personaId = (persona: MatrixPersona): string => m[persona].id;
/** An ID nothing has (the policy refuses before the service looks). */
const SOME_ID = "01900000-0000-7000-8000-000000000000";

describe("permission matrix", () => {
  const ALL_OK = Object.fromEntries(MATRIX_PERSONAS.map((p) => [p, 200])) as Record<
    MatrixPersona,
    number
  >;
  const INSIDERS = { ...ALL_OK, outsider: 404, operator: 404 };
  const ROSTER = { ...INSIDERS, relative: 403 };
  const PROFILE = { ...INSIDERS, relative: 404 };

  // Operator-only endpoints with a second factor: these tokens have none, so
  // the operator gets 403 (mfa-required), people of the club 403, others 404.
  const OPERATOR_CLUB = {
    ...Object.fromEntries(MATRIX_PERSONAS.map((p) => [p, 403])),
    outsider: 404,
  } as Record<MatrixPersona, number>;
  const ALL_FORBIDDEN = Object.fromEntries(MATRIX_PERSONAS.map((p) => [p, 403])) as Record<
    MatrixPersona,
    number
  >;
  const ALL_NOT_FOUND = Object.fromEntries(MATRIX_PERSONAS.map((p) => [p, 404])) as Record<
    MatrixPersona,
    number
  >;
  // Club insiders without the permission: 403; outsiders and the operator (no grant): 404.
  const CLUB_FORBIDDEN = { ...ALL_FORBIDDEN, outsider: 404, operator: 404 };
  /**
   * A club document for the whole club (P2.4): members, leaders and the
   * guardians whose link receives messages (not the relative's).
   */
  const CLUB_AUDIENCE = { ...INSIDERS, relative: 404 };
  /** Managers and registrars get `status`, other insiders 403. */
  const ADMINS = (status: number) => ({ ...CLUB_FORBIDDEN, manager: status, registrar: status });
  /** Team T's folder: its audience and those who manage it read it; others get 404 (P2.2). */
  const FOLDER_READERS = {
    ...ALL_NOT_FOUND,
    manager: 200,
    owner: 200,
    coach: 200,
    member: 200,
    parent: 200,
  };
  /** Those who manage team T's folder get `status`; its other readers 403. */
  const FOLDER_MANAGERS = (status: number) => ({
    ...ALL_NOT_FOUND,
    member: 403,
    parent: 403,
    manager: status,
    owner: status,
    coach: status,
  });
  /** Those who manage team T's activities get `status`, other insiders 403. */
  const BOOKING_TIME = (date: string) => ({
    spaceId: bookingSpaceId,
    date,
    startTime: "18:00",
    endTime: "19:00",
  });
  const TEAM_MANAGERS = (status: number) => ({
    ...CLUB_FORBIDDEN,
    manager: status,
    owner: status,
    coach: status,
  });
  /** Those who publish for team T get `status`; to everyone else its post is not there (P3.11). */
  const POST_READERS = (status: number) => ({
    ...ALL_NOT_FOUND,
    manager: status,
    owner: status,
    coach: status,
  });
  /** Managers and registrars 200; others who see the activity 403, everyone else 404 (P1.9). */
  const ACTIVITY_READERS_FORBIDDEN = {
    ...ALL_NOT_FOUND,
    manager: 200,
    registrar: 200,
    owner: 403,
    coach: 403,
    member: 403,
    parent: 403,
    relative: 403,
  };
  const EVENT_READERS_FORBIDDEN = ACTIVITY_READERS_FORBIDDEN;
  /** The closed chat "Matrix": its members and the owner who manages it; nobody else sees it. */
  const CHAT_READERS = { ...ALL_NOT_FOUND, owner: 200, coach: 200, member: 200, parent: 200 };
  /** Writing in "Matrix": its members get `status`; the owner (not in it) 403. */
  const CHAT_WRITERS = (status: number) => ({
    ...ALL_NOT_FOUND,
    owner: 403,
    coach: status,
    member: status,
    parent: status,
  });
  const RANGE = `from=${encodeURIComponent(new Date().toISOString())}&to=${encodeURIComponent(
    new Date(Date.now() + 120 * 86_400_000).toISOString(),
  )}`;

  /**
   * Every endpoint with a permission (and the own-data reads) must be listed
   * here. Billing endpoints are tested when the app has them (BILLING_ENABLED).
   */
  const MATRIX: Record<
    string,
    {
      url: () => string;
      expected: Record<MatrixPersona, number>;
      /** A function when it needs the scenario (built in beforeAll). */
      body?: Record<string, unknown> | (() => Record<string, unknown>);
    }
  > = {
    "GET /api/v1/me/clubs": { url: () => "/api/v1/me/clubs", expected: ALL_OK },
    "GET /api/v1/me/wards": { url: () => "/api/v1/me/wards", expected: ALL_OK },
    "GET /api/v1/me/groups": { url: () => "/api/v1/me/groups", expected: ALL_OK },
    "GET /api/v1/clubs/:clubId": { url: () => `/api/v1/clubs/${m.clubA.id}`, expected: INSIDERS },
    "GET /api/v1/clubs/:clubId/groups": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups`,
      expected: INSIDERS,
    },
    "GET /api/v1/groups/:groupId": { url: () => `/api/v1/groups/${m.team.id}`, expected: INSIDERS },
    // Groups (P1.6b): club managers, and owners for groups under theirs.
    // Creating under a parent that does not exist: allowed callers get the
    // service's 400 (the flows: groups.integration.test.ts). The spare group
    // is archived, restored by club managers only, then deleted.
    "POST /api/v1/clubs/:clubId/groups": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups`,
      expected: { ...CLUB_FORBIDDEN, manager: 400, owner: 400 },
      body: () => ({ name: "Matrix team", kind: "team", parentGroupId: uuidv7() }),
    },
    "PATCH /api/v1/groups/:groupId": {
      url: () => `/api/v1/groups/${m.team.id}`,
      expected: { ...CLUB_FORBIDDEN, manager: 200, owner: 200 },
      body: { capacity: 30 },
    },
    "POST /api/v1/groups/:groupId/archive": {
      url: () => `/api/v1/groups/${m.spareGroup.id}/archive`,
      expected: { ...CLUB_FORBIDDEN, manager: 200, owner: 200 },
    },
    "POST /api/v1/groups/:groupId/restore": {
      url: () => `/api/v1/groups/${m.spareGroup.id}/restore`,
      expected: { ...CLUB_FORBIDDEN, manager: 200, owner: 403 },
    },
    "DELETE /api/v1/groups/:groupId": {
      url: () => `/api/v1/groups/${m.spareGroup.id}`,
      // After the manager deletes it, the group is gone for everyone.
      expected: { ...ALL_NOT_FOUND, manager: 204 },
    },
    "PATCH /api/v1/clubs/:clubId/settings": {
      url: () => `/api/v1/clubs/${m.clubA.id}/settings`,
      // club.settings.update needs a second factor: even the manager gets 403 here.
      expected: CLUB_FORBIDDEN,
      body: { timeZone: "Europe/Stockholm" },
    },
    // The guide for new clubs (ADR 0087): without a second factor.
    "GET /api/v1/clubs/:clubId/setup": {
      url: () => `/api/v1/clubs/${m.clubA.id}/setup`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    "PATCH /api/v1/clubs/:clubId/setup": {
      url: () => `/api/v1/clubs/${m.clubA.id}/setup`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
      body: { done: "language" },
    },
    "PUT /api/v1/clubs/:clubId/phone-numbers": {
      url: () => `/api/v1/clubs/${m.clubA.id}/phone-numbers`,
      expected: CLUB_FORBIDDEN,
      body: { numbers: [] },
    },
    "GET /api/v1/me/waitlists": { url: () => "/api/v1/me/waitlists", expected: ALL_OK },
    "GET /api/v1/me/notifications": { url: () => "/api/v1/me/notifications", expected: ALL_OK },
    "GET /api/v1/me/notifications/unread-count": {
      url: () => "/api/v1/me/notifications/unread-count",
      expected: ALL_OK,
    },
    "GET /api/v1/me/notification-settings": {
      url: () => "/api/v1/me/notification-settings",
      expected: ALL_OK,
    },
    "GET /api/v1/me/message-automations": {
      url: () => "/api/v1/me/message-automations",
      expected: ALL_OK,
    },
    "GET /api/v1/me/push-devices": { url: () => "/api/v1/me/push-devices", expected: ALL_OK },
    // Clothing sizes and jersey numbers (P2.11): the team's leaders (and
    // club managers, owners up the chain); the club's list for those holding
    // club.sizes.read (club managers, the kit manager).
    "GET /api/v1/groups/:groupId/sizes": {
      url: () => `/api/v1/groups/${m.team.id}/sizes`,
      expected: TEAM_MANAGERS(200),
    },
    "GET /api/v1/groups/:groupId/sizes/export": {
      url: () => `/api/v1/groups/${m.team.id}/sizes/export`,
      expected: TEAM_MANAGERS(200),
    },
    "GET /api/v1/clubs/:clubId/sizes": {
      url: () => `/api/v1/clubs/${m.clubA.id}/sizes`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    "GET /api/v1/clubs/:clubId/sizes/export": {
      url: () => `/api/v1/clubs/${m.clubA.id}/sizes/export`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    // Dietary needs (P3.4): the team's leaders and owners (not the club
    // manager: no club-wide list); the export needs MFA, which no matrix
    // token has (403 for those allowed). The matrix event serves no food:
    // its organisers get 409, the kitchen list 403 (MFA first).
    "GET /api/v1/groups/:groupId/dietary": {
      url: () => `/api/v1/groups/${m.team.id}/dietary`,
      expected: { ...CLUB_FORBIDDEN, owner: 200, coach: 200 },
    },
    "GET /api/v1/groups/:groupId/dietary/export": {
      url: () => `/api/v1/groups/${m.team.id}/dietary/export`,
      expected: CLUB_FORBIDDEN,
    },
    "GET /api/v1/events/:eventId/dietary": {
      url: () => `/api/v1/events/${m.eventId}/dietary`,
      expected: TEAM_MANAGERS(409),
    },
    "GET /api/v1/events/:eventId/dietary/export": {
      url: () => `/api/v1/events/${m.eventId}/dietary/export`,
      expected: TEAM_MANAGERS(403),
    },
    // Profile pictures (P3.3): club managers and registrars take a member's
    // picture away in the club, a group's leaders (and owners) in their group;
    // the member has none, so those allowed get 404.
    "POST /api/v1/clubs/:clubId/people/:personId/picture/remove": {
      url: () => `/api/v1/clubs/${m.clubA.id}/people/${m.member.id}/picture/remove`,
      expected: ADMINS(404),
      body: { reason: "offensive" },
    },
    "POST /api/v1/groups/:groupId/members/:personId/picture/remove": {
      url: () => `/api/v1/groups/${m.team.id}/members/${m.member.id}/picture/remove`,
      expected: { ...TEAM_MANAGERS(404), registrar: 404 },
      body: { reason: "not_a_portrait" },
    },
    "PATCH /api/v1/groups/:groupId/memberships/:membershipId": {
      url: () => `/api/v1/groups/${m.team.id}/memberships/${m.memberMembershipId}`,
      expected: TEAM_MANAGERS(200),
      body: { jerseyNumber: 7 },
    },
    "GET /api/v1/groups/:groupId/members": {
      url: () => `/api/v1/groups/${m.team.id}/members`,
      expected: ROSTER,
    },
    // Sections and collections (P3.20): S is a section. Moving T under S
    // again (a no-op) needs the right to place it there and where it is;
    // the tree is for those who see the group; the collection endpoints
    // answer 409 for a section once allowed; the reached members are for
    // the section's owner and those who read every group's members (not
    // the coach of a team below, nor the reached); its money for the
    // club's desk readers (none of these personas).
    "POST /api/v1/groups/:groupId/move": {
      url: () => `/api/v1/groups/${m.team.id}/move`,
      expected: { ...CLUB_FORBIDDEN, manager: 200, owner: 200 },
      body: () => ({ parentGroupId: m.section.id }),
    },
    "GET /api/v1/groups/:groupId/tree": {
      url: () => `/api/v1/groups/${m.section.id}/tree`,
      expected: INSIDERS,
    },
    "GET /api/v1/groups/:groupId/collection": {
      url: () => `/api/v1/groups/${m.section.id}/collection`,
      expected: Object.fromEntries(
        Object.entries(INSIDERS).map(([p, status]) => [p, status === 200 ? 409 : status]),
      ) as Record<MatrixPersona, number>,
    },
    "PUT /api/v1/groups/:groupId/collection": {
      url: () => `/api/v1/groups/${m.section.id}/collection`,
      expected: { ...CLUB_FORBIDDEN, manager: 409, owner: 409 },
      body: () => ({ groupIds: [m.team.id] }),
    },
    "GET /api/v1/groups/:groupId/reached-members": {
      url: () => `/api/v1/groups/${m.section.id}/reached-members`,
      expected: { ...CLUB_FORBIDDEN, manager: 200, registrar: 200, owner: 200 },
    },
    "GET /api/v1/groups/:groupId/money-summary": {
      url: () => `/api/v1/groups/${m.section.id}/money-summary`,
      expected: CLUB_FORBIDDEN,
    },
    "GET /api/v1/people/:personId": {
      url: () => `/api/v1/people/${m.child.id}?clubId=${m.clubA.id}`,
      expected: PROFILE,
    },
    // Operators only, with a second factor (these tokens have none): see backups.integration.test.ts.
    "GET /api/v1/ops/backup-status": {
      url: () => "/api/v1/ops/backup-status",
      expected: Object.fromEntries(MATRIX_PERSONAS.map((p) => [p, 403])) as Record<
        MatrixPersona,
        number
      >,
    },
    // Plugins (P2.7): operators list the installation's; a club's plugins
    // need club.plugins.manage with a second factor (403 for the club's
    // people, as no matrix token has one); background-check types are for
    // the club's managers and registrars.
    // Automations (P3.18): the catalogue is for everyone logged in; a club's
    // applets and automations for its managers (insiders without the
    // permission 403, others 404); offered applets are reviewed by
    // operators with a second factor (none here). IDs nobody has are 404.
    "GET /api/v1/automations/triggers": {
      url: () => "/api/v1/automations/triggers",
      expected: ALL_OK,
    },
    "GET /api/v1/applets": { url: () => "/api/v1/applets", expected: ALL_OK },
    "GET /api/v1/clubs/:clubId/applets": {
      url: () => `/api/v1/clubs/${m.clubA.id}/applets`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    "GET /api/v1/clubs/:clubId/applets/:appletId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/applets/${SOME_ID}`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
    },
    "POST /api/v1/clubs/:clubId/applets": {
      url: () => `/api/v1/clubs/${m.clubA.id}/applets`,
      expected: { ...CLUB_FORBIDDEN, manager: 400 },
      body: { manifest: { schemaVersion: 1 } },
    },
    "POST /api/v1/clubs/:clubId/applets/:appletId/versions": {
      url: () => `/api/v1/clubs/${m.clubA.id}/applets/${SOME_ID}/versions`,
      expected: { ...CLUB_FORBIDDEN, manager: 400 },
      body: { manifest: { schemaVersion: 1 } },
    },
    "POST /api/v1/clubs/:clubId/applets/:appletId/submit": {
      url: () => `/api/v1/clubs/${m.clubA.id}/applets/${SOME_ID}/submit`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
      body: {},
    },
    "POST /api/v1/clubs/:clubId/applets/:appletId/withdraw": {
      url: () => `/api/v1/clubs/${m.clubA.id}/applets/${SOME_ID}/withdraw`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
      body: {},
    },
    "GET /api/v1/clubs/:clubId/automations": {
      url: () => `/api/v1/clubs/${m.clubA.id}/automations`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    "GET /api/v1/clubs/:clubId/automations/:automationId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/automations/${SOME_ID}`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
    },
    "POST /api/v1/clubs/:clubId/automations": {
      url: () => `/api/v1/clubs/${m.clubA.id}/automations`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
      body: { appletVersionId: SOME_ID },
    },
    "PATCH /api/v1/clubs/:clubId/automations/:automationId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/automations/${SOME_ID}`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
      body: { enabled: false },
    },
    "DELETE /api/v1/clubs/:clubId/automations/:automationId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/automations/${SOME_ID}`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
    },
    "POST /api/v1/clubs/:clubId/automations/:automationId/preview": {
      url: () => `/api/v1/clubs/${m.clubA.id}/automations/${SOME_ID}/preview`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
      body: {},
    },
    "POST /api/v1/clubs/:clubId/automations/:automationId/test": {
      url: () => `/api/v1/clubs/${m.clubA.id}/automations/${SOME_ID}/test`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
      body: {},
    },
    "GET /api/v1/clubs/:clubId/automations/:automationId/runs": {
      url: () => `/api/v1/clubs/${m.clubA.id}/automations/${SOME_ID}/runs`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
    },
    "POST /api/v1/clubs/:clubId/automations/:automationId/runs/:runId/confirm": {
      url: () => `/api/v1/clubs/${m.clubA.id}/automations/${SOME_ID}/runs/${SOME_ID}/confirm`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
      body: {},
    },
    // Applets as files and one group's automations (P3.10): the group's
    // leaders and the club's managers.
    "GET /api/v1/clubs/:clubId/applets/:appletId/versions/:versionId/manifest": {
      url: () => `/api/v1/clubs/${m.clubA.id}/applets/${SOME_ID}/versions/${SOME_ID}/manifest`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
    },
    "POST /api/v1/clubs/:clubId/applets/import": {
      url: () => `/api/v1/clubs/${m.clubA.id}/applets/import`,
      expected: { ...CLUB_FORBIDDEN, manager: 400 },
      body: { manifest: { schemaVersion: 1 } },
    },
    "POST /api/v1/clubs/:clubId/applets/:appletId/approval": {
      url: () => `/api/v1/clubs/${m.clubA.id}/applets/${SOME_ID}/approval`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
      body: { versionId: SOME_ID },
    },
    "GET /api/v1/groups/:groupId/applets": {
      url: () => `/api/v1/groups/${m.team.id}/applets`,
      expected: { ...CLUB_FORBIDDEN, manager: 200, coach: 200 },
    },
    "GET /api/v1/groups/:groupId/automations": {
      url: () => `/api/v1/groups/${m.team.id}/automations`,
      expected: { ...CLUB_FORBIDDEN, manager: 200, coach: 200 },
    },
    "POST /api/v1/groups/:groupId/automations": {
      url: () => `/api/v1/groups/${m.team.id}/automations`,
      expected: { ...CLUB_FORBIDDEN, manager: 404, coach: 404 },
      body: { appletVersionId: SOME_ID },
    },
    "GET /api/v1/groups/:groupId/automations/:automationId": {
      url: () => `/api/v1/groups/${m.team.id}/automations/${SOME_ID}`,
      expected: { ...CLUB_FORBIDDEN, manager: 404, coach: 404 },
    },
    "PATCH /api/v1/groups/:groupId/automations/:automationId": {
      url: () => `/api/v1/groups/${m.team.id}/automations/${SOME_ID}`,
      expected: { ...CLUB_FORBIDDEN, manager: 404, coach: 404 },
      body: { enabled: false },
    },
    "DELETE /api/v1/groups/:groupId/automations/:automationId": {
      url: () => `/api/v1/groups/${m.team.id}/automations/${SOME_ID}`,
      expected: { ...CLUB_FORBIDDEN, manager: 404, coach: 404 },
    },
    "POST /api/v1/groups/:groupId/automations/:automationId/test": {
      url: () => `/api/v1/groups/${m.team.id}/automations/${SOME_ID}/test`,
      expected: { ...CLUB_FORBIDDEN, manager: 404, coach: 404 },
      body: {},
    },
    "GET /api/v1/groups/:groupId/automations/:automationId/runs": {
      url: () => `/api/v1/groups/${m.team.id}/automations/${SOME_ID}/runs`,
      expected: { ...CLUB_FORBIDDEN, manager: 404, coach: 404 },
    },
    "POST /api/v1/groups/:groupId/automations/:automationId/runs/:runId/confirm": {
      url: () => `/api/v1/groups/${m.team.id}/automations/${SOME_ID}/runs/${SOME_ID}/confirm`,
      expected: { ...CLUB_FORBIDDEN, manager: 404, coach: 404 },
      body: {},
    },
    "GET /api/v1/ops/shared-content-reports": {
      url: () => "/api/v1/ops/shared-content-reports",
      expected: ALL_FORBIDDEN,
    },
    "GET /api/v1/ops/shared-content-reports/:reportId": {
      url: () => `/api/v1/ops/shared-content-reports/${SOME_ID}`,
      expected: ALL_FORBIDDEN,
    },
    "POST /api/v1/ops/shared-content-reports/:reportId/decision": {
      url: () => `/api/v1/ops/shared-content-reports/${SOME_ID}/decision`,
      expected: ALL_FORBIDDEN,
      body: { decision: "keep", reason: "Därför" },
    },
    "GET /api/v1/ops/applet-reviews": {
      url: () => "/api/v1/ops/applet-reviews",
      expected: ALL_FORBIDDEN,
    },
    "GET /api/v1/ops/applet-reviews/:appletId": {
      url: () => `/api/v1/ops/applet-reviews/${SOME_ID}`,
      expected: ALL_FORBIDDEN,
    },
    "POST /api/v1/ops/applet-reviews/:appletId/decision": {
      url: () => `/api/v1/ops/applet-reviews/${SOME_ID}/decision`,
      expected: ALL_FORBIDDEN,
      body: { decision: "approve" },
    },
    // Watches (P3.19): the club's sources, watches and inbox for its board
    // and communications roles (the manager here; insiders without the
    // permission 403, others 404); the operators' source list needs a
    // second factor (none here). IDs nobody has are 404.
    "GET /api/v1/clubs/:clubId/watch-sources": {
      url: () => `/api/v1/clubs/${m.clubA.id}/watch-sources`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    "GET /api/v1/clubs/:clubId/watches": {
      url: () => `/api/v1/clubs/${m.clubA.id}/watches`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    "POST /api/v1/clubs/:clubId/watches": {
      url: () => `/api/v1/clubs/${m.clubA.id}/watches`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
      body: { sourceId: SOME_ID },
    },
    "PATCH /api/v1/clubs/:clubId/watches/:watchId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/watches/${SOME_ID}`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
      body: { keywords: [] },
    },
    "DELETE /api/v1/clubs/:clubId/watches/:watchId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/watches/${SOME_ID}`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
    },
    "GET /api/v1/clubs/:clubId/watches/items": {
      url: () => `/api/v1/clubs/${m.clubA.id}/watches/items`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    "GET /api/v1/clubs/:clubId/watches/items/unread-count": {
      url: () => `/api/v1/clubs/${m.clubA.id}/watches/items/unread-count`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    "POST /api/v1/clubs/:clubId/watches/items/:itemId/read": {
      url: () => `/api/v1/clubs/${m.clubA.id}/watches/items/${SOME_ID}/read`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
      body: {},
    },
    "POST /api/v1/clubs/:clubId/watches/items/:itemId/handled": {
      url: () => `/api/v1/clubs/${m.clubA.id}/watches/items/${SOME_ID}/handled`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
      body: {},
    },
    "POST /api/v1/clubs/:clubId/watches/items/:itemId/forward": {
      url: () => `/api/v1/clubs/${m.clubA.id}/watches/items/${SOME_ID}/forward`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
      body: {},
    },
    "GET /api/v1/ops/suspicious-networks": {
      url: () => "/api/v1/ops/suspicious-networks",
      expected: ALL_FORBIDDEN,
    },
    "POST /api/v1/ops/suspicious-networks": {
      url: () => "/api/v1/ops/suspicious-networks",
      expected: ALL_FORBIDDEN,
      body: { network: "192.0.2.0/24" },
    },
    "DELETE /api/v1/ops/suspicious-networks/:networkId": {
      url: () => `/api/v1/ops/suspicious-networks/${SOME_ID}`,
      expected: ALL_FORBIDDEN,
    },
    // The hosting organisation (operators with a second factor; none here).
    "GET /api/v1/ops/hosting": { url: () => "/api/v1/ops/hosting", expected: ALL_FORBIDDEN },
    "PUT /api/v1/ops/hosting": {
      url: () => "/api/v1/ops/hosting",
      expected: ALL_FORBIDDEN,
      body: { name: "a", url: null, texts: { sv: null, en: null, nb: null } },
    },
    "POST /api/v1/ops/hosting/logo/uploads": {
      url: () => "/api/v1/ops/hosting/logo/uploads",
      expected: ALL_FORBIDDEN,
      body: { contentType: "image/png", size: 10 },
    },
    "POST /api/v1/ops/hosting/logo/uploads/:logoId/complete": {
      url: () => `/api/v1/ops/hosting/logo/uploads/${SOME_ID}/complete`,
      expected: ALL_FORBIDDEN,
    },
    "DELETE /api/v1/ops/hosting/logo": {
      url: () => "/api/v1/ops/hosting/logo",
      expected: ALL_FORBIDDEN,
    },
    // The operator console (P3.26): a second factor is missing here; which
    // capability opens what is in ops-console.integration.test.ts.
    "GET /api/v1/ops/overview": {
      url: () => `/api/v1/ops/overview`,
      expected: ALL_FORBIDDEN,
    },
    "GET /api/v1/ops/clubs": {
      url: () => `/api/v1/ops/clubs`,
      expected: ALL_FORBIDDEN,
    },
    "GET /api/v1/ops/clubs/:clubId": {
      url: () => `/api/v1/ops/clubs/${m.clubA.id}`,
      expected: ALL_FORBIDDEN,
    },
    "POST /api/v1/ops/clubs/:clubId/manager-invitations": {
      url: () => `/api/v1/ops/clubs/${m.clubA.id}/manager-invitations`,
      expected: OPERATOR_CLUB,
      body: {
        email: "new.manager@example.test",
        reason: "Matrix check",
        explanation: "Matrix check",
      },
    },
    "POST /api/v1/ops/clubs/:clubId/manager-invitations/:invitationId/resend": {
      url: () => `/api/v1/ops/clubs/${m.clubA.id}/manager-invitations/${SOME_ID}/resend`,
      expected: OPERATOR_CLUB,
      body: { reason: "Matrix check", explanation: "Matrix check" },
    },
    "POST /api/v1/ops/sessions/end": {
      url: () => `/api/v1/ops/sessions/end`,
      expected: ALL_FORBIDDEN,
      body: { email: "somebody@example.test", reason: "Matrix check" },
    },
    "GET /api/v1/ops/jobs": {
      url: () => `/api/v1/ops/jobs`,
      expected: ALL_FORBIDDEN,
    },
    "POST /api/v1/ops/jobs/retry": {
      url: () => `/api/v1/ops/jobs/retry`,
      expected: ALL_FORBIDDEN,
      body: { task: "noop", event: null, cause: "other", reason: "Matrix check" },
    },
    "POST /api/v1/ops/jobs/drop": {
      url: () => `/api/v1/ops/jobs/drop`,
      expected: ALL_FORBIDDEN,
      body: { task: "noop", event: null, cause: "other", reason: "Matrix check" },
    },
    "POST /api/v1/ops/messages/retry": {
      url: () => `/api/v1/ops/messages/retry`,
      expected: ALL_FORBIDDEN,
      body: { channel: "email", code: "smtp_error", reason: "Matrix check" },
    },
    "GET /api/v1/ops/applets": {
      url: () => `/api/v1/ops/applets`,
      expected: ALL_FORBIDDEN,
    },
    "GET /api/v1/ops/database-report": {
      url: () => `/api/v1/ops/database-report`,
      expected: ALL_FORBIDDEN,
    },
    "GET /api/v1/ops/operators": {
      url: () => `/api/v1/ops/operators`,
      expected: ALL_FORBIDDEN,
    },
    "GET /api/v1/ops/operator-actions": {
      url: () => `/api/v1/ops/operator-actions`,
      expected: ALL_FORBIDDEN,
    },
    "POST /api/v1/ops/operators": {
      url: () => `/api/v1/ops/operators`,
      expected: ALL_FORBIDDEN,
      body: {
        email: "somebody@example.test",
        label: "Matrix",
        volunteer: false,
        agreementSignedOn: null,
        capabilities: ["support"],
        reason: "Matrix check",
      },
    },
    "PUT /api/v1/ops/operators/:operatorId/capabilities": {
      url: () => `/api/v1/ops/operators/${SOME_ID}/capabilities`,
      expected: ALL_FORBIDDEN,
      body: { capabilities: ["support"], reason: "Matrix check" },
    },
    "POST /api/v1/ops/operators/:operatorId/end": {
      url: () => `/api/v1/ops/operators/${SOME_ID}/end`,
      expected: ALL_FORBIDDEN,
      body: { reason: "Matrix check" },
    },
    // Messages to the clubs (part C). The reader has not got this one.
    "GET /api/v1/ops/platform-messages": {
      url: () => `/api/v1/ops/platform-messages`,
      expected: ALL_FORBIDDEN,
    },
    "POST /api/v1/ops/platform-messages": {
      url: () => `/api/v1/ops/platform-messages`,
      expected: ALL_FORBIDDEN,
      body: {
        kind: "operations",
        audience: "managers",
        allClubs: true,
        texts: { sv: { title: "T", body: "B" } },
      },
    },
    "GET /api/v1/ops/platform-message-clubs": {
      url: () => `/api/v1/ops/platform-message-clubs?q=te`,
      expected: ALL_FORBIDDEN,
    },
    "GET /api/v1/ops/platform-messages/:messageId": {
      url: () => `/api/v1/ops/platform-messages/${SOME_ID}`,
      expected: ALL_FORBIDDEN,
    },
    "PUT /api/v1/ops/platform-messages/:messageId": {
      url: () => `/api/v1/ops/platform-messages/${SOME_ID}`,
      expected: ALL_FORBIDDEN,
      body: {
        kind: "operations",
        audience: "managers",
        allClubs: true,
        texts: { sv: { title: "T", body: "B" } },
      },
    },
    "DELETE /api/v1/ops/platform-messages/:messageId": {
      url: () => `/api/v1/ops/platform-messages/${SOME_ID}`,
      expected: ALL_FORBIDDEN,
    },
    "PUT /api/v1/ops/platform-messages/:messageId/clubs": {
      url: () => `/api/v1/ops/platform-messages/${SOME_ID}/clubs`,
      expected: ALL_FORBIDDEN,
      body: { clubIds: [] },
    },
    "POST /api/v1/ops/platform-messages/:messageId/send": {
      url: () => `/api/v1/ops/platform-messages/${SOME_ID}/send`,
      expected: ALL_FORBIDDEN,
      body: { version: 1, clubs: 1, people: 1, reason: "Matrix check" },
    },
    "POST /api/v1/ops/platform-messages/:messageId/approve": {
      url: () => `/api/v1/ops/platform-messages/${SOME_ID}/approve`,
      expected: ALL_FORBIDDEN,
      body: { version: 1, clubs: 1, people: 1, reason: "Matrix check" },
    },
    "GET /api/v1/ops/platform-messages/:messageId/unconfirmed": {
      url: () => `/api/v1/ops/platform-messages/${SOME_ID}/unconfirmed`,
      expected: ALL_FORBIDDEN,
    },
    // Support (P3.26 part D): club managers write (access needs a second factor, which
    // these tokens lack); operators with `support` and a second factor answer.
    "GET /api/v1/clubs/:clubId/support-cases": {
      url: () => `/api/v1/clubs/${m.clubA.id}/support-cases`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    "POST /api/v1/clubs/:clubId/support-cases": {
      url: () => `/api/v1/clubs/${m.clubA.id}/support-cases`,
      // Through the permission: this test's app has no key to seal the text with.
      expected: { ...CLUB_FORBIDDEN, manager: 503 },
      body: { subject: "Matrix", body: "Matrix check" },
    },
    "GET /api/v1/clubs/:clubId/support-cases/:caseId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/support-cases/${SOME_ID}`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
    },
    "POST /api/v1/clubs/:clubId/support-cases/:caseId/messages": {
      url: () => `/api/v1/clubs/${m.clubA.id}/support-cases/${SOME_ID}/messages`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
      body: { body: "Matrix check" },
    },
    "POST /api/v1/clubs/:clubId/support-cases/:caseId/close": {
      url: () => `/api/v1/clubs/${m.clubA.id}/support-cases/${SOME_ID}/close`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
    },
    "PUT /api/v1/clubs/:clubId/support-cases/:caseId/access": {
      url: () => `/api/v1/clubs/${m.clubA.id}/support-cases/${SOME_ID}/access`,
      expected: CLUB_FORBIDDEN,
      body: { hours: 24 },
    },
    "DELETE /api/v1/clubs/:clubId/support-cases/:caseId/access": {
      url: () => `/api/v1/clubs/${m.clubA.id}/support-cases/${SOME_ID}/access`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
    },
    "GET /api/v1/ops/support/cases": {
      url: () => `/api/v1/ops/support/cases`,
      expected: ALL_FORBIDDEN,
    },
    "GET /api/v1/ops/support/cases/:caseId": {
      url: () => `/api/v1/ops/support/cases/${SOME_ID}`,
      expected: ALL_FORBIDDEN,
    },
    "POST /api/v1/ops/support/cases/:caseId/take": {
      url: () => `/api/v1/ops/support/cases/${SOME_ID}/take`,
      expected: ALL_FORBIDDEN,
      body: { reason: "Matrix check", explanation: "Matrix check" },
    },
    "POST /api/v1/ops/support/cases/:caseId/messages": {
      url: () => `/api/v1/ops/support/cases/${SOME_ID}/messages`,
      expected: ALL_FORBIDDEN,
      body: { body: "Matrix", reason: "Matrix check", explanation: "Matrix check" },
    },
    "POST /api/v1/ops/support/cases/:caseId/notes": {
      url: () => `/api/v1/ops/support/cases/${SOME_ID}/notes`,
      expected: ALL_FORBIDDEN,
      body: { body: "Matrix check" },
    },
    "POST /api/v1/ops/support/cases/:caseId/close": {
      url: () => `/api/v1/ops/support/cases/${SOME_ID}/close`,
      expected: ALL_FORBIDDEN,
      body: { reason: "Matrix check", explanation: "Matrix check" },
    },
    "GET /api/v1/ops/support/cases/:caseId/access/settings": {
      url: () => `/api/v1/ops/support/cases/${SOME_ID}/access/settings`,
      expected: ALL_FORBIDDEN,
    },
    "GET /api/v1/ops/support/cases/:caseId/access/groups": {
      url: () => `/api/v1/ops/support/cases/${SOME_ID}/access/groups`,
      expected: ALL_FORBIDDEN,
    },
    "GET /api/v1/ops/support/cases/:caseId/access/roles": {
      url: () => `/api/v1/ops/support/cases/${SOME_ID}/access/roles`,
      expected: ALL_FORBIDDEN,
    },
    "GET /api/v1/ops/support/cases/:caseId/access/members": {
      url: () => `/api/v1/ops/support/cases/${SOME_ID}/access/members`,
      expected: ALL_FORBIDDEN,
    },
    "GET /api/v1/ops/administrator-suspensions": {
      url: () => `/api/v1/ops/administrator-suspensions`,
      expected: ALL_FORBIDDEN,
    },
    "POST /api/v1/ops/clubs/:clubId/administrator-suspensions/:suspensionId/confirm": {
      url: () => `/api/v1/ops/clubs/${m.clubA.id}/administrator-suspensions/${SOME_ID}/confirm`,
      expected: ALL_FORBIDDEN,
      body: { reason: "Matrix check", explanation: "Matrix check" },
    },
    // Who may switch the app to the test server (S.4).
    "GET /api/v1/ops/test-users": {
      url: () => `/api/v1/ops/test-users`,
      expected: ALL_FORBIDDEN,
    },
    "POST /api/v1/ops/test-users": {
      url: () => `/api/v1/ops/test-users`,
      expected: ALL_FORBIDDEN,
      body: { email: "matrix@example.test", label: "Matrix", reason: "Matrix check" },
    },
    "POST /api/v1/ops/test-users/:testUserId/end": {
      url: () => `/api/v1/ops/test-users/${SOME_ID}/end`,
      expected: ALL_FORBIDDEN,
      body: { reason: "Matrix check" },
    },
    "GET /api/v1/ops/watch-sources": {
      url: () => "/api/v1/ops/watch-sources",
      expected: ALL_FORBIDDEN,
    },
    "POST /api/v1/ops/watch-sources": {
      url: () => "/api/v1/ops/watch-sources",
      expected: ALL_FORBIDDEN,
      body: {
        url: "https://news.example.org/feed",
        country: "SE",
        name: { sv: "a", en: "a", nb: "a" },
      },
    },
    "PATCH /api/v1/ops/watch-sources/:sourceId": {
      url: () => `/api/v1/ops/watch-sources/${SOME_ID}`,
      expected: ALL_FORBIDDEN,
      body: { enabled: false },
    },
    "GET /api/v1/ops/plugins": {
      url: () => "/api/v1/ops/plugins",
      expected: ALL_FORBIDDEN,
    },
    "GET /api/v1/clubs/:clubId/plugins": {
      url: () => `/api/v1/clubs/${m.clubA.id}/plugins`,
      expected: CLUB_FORBIDDEN,
    },
    "PUT /api/v1/clubs/:clubId/plugins/:pluginId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/plugins/se.test.matrix`,
      expected: CLUB_FORBIDDEN,
      body: { enabled: true },
    },
    "GET /api/v1/clubs/:clubId/background-checks/types": {
      url: () => `/api/v1/clubs/${m.clubA.id}/background-checks/types`,
      expected: ADMINS(200),
    },
    // Background checks (P2.8): the follow-up for managers and registrars;
    // ticking off and deleting need a second factor (403 for everyone here).
    // Club A is Swedish: the extract is the person's to order, so a request
    // the club starts is refused (400).
    "GET /api/v1/clubs/:clubId/background-checks/overview": {
      url: () => `/api/v1/clubs/${m.clubA.id}/background-checks/overview`,
      expected: ADMINS(200),
    },
    "GET /api/v1/clubs/:clubId/background-checks/requirements": {
      url: () => `/api/v1/clubs/${m.clubA.id}/background-checks/requirements`,
      expected: ADMINS(200),
    },
    "PUT /api/v1/clubs/:clubId/background-checks/requirements": {
      url: () => `/api/v1/clubs/${m.clubA.id}/background-checks/requirements`,
      expected: ADMINS(204),
      body: { clubRequirements: [] },
    },
    "POST /api/v1/clubs/:clubId/background-checks/records": {
      url: () => `/api/v1/clubs/${m.clubA.id}/background-checks/records`,
      expected: CLUB_FORBIDDEN,
      body: () => ({
        personId: m.member.id,
        pluginId: "se.rf.registerutdrag",
        checkType: "extract",
        issuedOn: "2026-01-01",
      }),
    },
    "DELETE /api/v1/clubs/:clubId/background-checks/records/:recordId": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/background-checks/records/0199a000-0000-7000-8099-000000000001`,
      expected: CLUB_FORBIDDEN,
    },
    "POST /api/v1/clubs/:clubId/background-checks/requests": {
      url: () => `/api/v1/clubs/${m.clubA.id}/background-checks/requests`,
      expected: ADMINS(400),
      body: () => ({
        personId: m.member.id,
        pluginId: "se.rf.registerutdrag",
        checkType: "extract",
      }),
    },
    // Programmes and templates (P2.9): team T's template and programme are
    // for those who plan its activities (manager, owner, coach); reading a
    // programme follows reading its group's activities.
    "GET /api/v1/clubs/:clubId/programme-templates": {
      url: () => `/api/v1/clubs/${m.clubA.id}/programme-templates`,
      expected: TEAM_MANAGERS(200),
    },
    "POST /api/v1/clubs/:clubId/programme-templates": {
      url: () => `/api/v1/clubs/${m.clubA.id}/programme-templates`,
      expected: TEAM_MANAGERS(201),
      body: () => ({ name: "Matrix", groupId: m.team.id, source: { activityId: m.activityId } }),
    },
    "GET /api/v1/clubs/:clubId/programme-templates/:templateId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/programme-templates/${m.templateId}`,
      expected: TEAM_MANAGERS(200),
    },
    "PATCH /api/v1/clubs/:clubId/programme-templates/:templateId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/programme-templates/${m.templateId}`,
      expected: TEAM_MANAGERS(204),
      body: { name: "Matrix day" },
    },
    "DELETE /api/v1/clubs/:clubId/programme-templates/:templateId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/programme-templates/${m.disposableTemplateId}`,
      expected: TEAM_MANAGERS(204),
    },
    "POST /api/v1/clubs/:clubId/programme-templates/:templateId/preview": {
      url: () => `/api/v1/clubs/${m.clubA.id}/programme-templates/${m.templateId}/preview`,
      expected: TEAM_MANAGERS(200),
      body: () => ({ firstDay: matrixDay(50) }),
    },
    "POST /api/v1/clubs/:clubId/programme-templates/:templateId/apply": {
      url: () => `/api/v1/clubs/${m.clubA.id}/programme-templates/${m.templateId}/apply`,
      expected: TEAM_MANAGERS(201),
      body: () => ({ firstDay: matrixDay(51) }),
    },
    "GET /api/v1/clubs/:clubId/programmes": {
      url: () => `/api/v1/clubs/${m.clubA.id}/programmes`,
      expected: ADMINS(200),
    },
    "GET /api/v1/groups/:groupId/programmes": {
      url: () => `/api/v1/groups/${m.team.id}/programmes`,
      expected: INSIDERS,
    },
    "GET /api/v1/clubs/:clubId/programmes/:programmeId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/programmes/${m.programmeId}`,
      expected: INSIDERS,
    },
    "GET /api/v1/clubs/:clubId/programmes/:programmeId/timeline": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/programmes/${m.programmeId}/timeline?day=${matrixDay(40)}`,
      expected: INSIDERS,
    },
    "POST /api/v1/clubs/:clubId/programmes/:programmeId/copy/preview": {
      url: () => `/api/v1/clubs/${m.clubA.id}/programmes/${m.programmeId}/copy/preview`,
      expected: TEAM_MANAGERS(200),
      body: () => ({ firstDay: matrixDay(52) }),
    },
    "POST /api/v1/clubs/:clubId/programmes/:programmeId/copy": {
      url: () => `/api/v1/clubs/${m.clubA.id}/programmes/${m.programmeId}/copy`,
      expected: TEAM_MANAGERS(201),
      body: () => ({ firstDay: matrixDay(53) }),
    },
    "DELETE /api/v1/clubs/:clubId/programmes/:programmeId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/programmes/${m.disposableProgrammeId}`,
      // The manager removes it; for everyone after that it no longer exists.
      expected: { ...ALL_NOT_FOUND, manager: 204 },
    },
    "GET /api/v1/me/programmes": {
      url: () => `/api/v1/me/programmes?clubId=${m.clubA.id}`,
      expected: ALL_OK,
    },
    // Grant reports (P2.7 part B): managers, registrars and treasurers read
    // them; registrars lock and export. Club A has no grant plugin enabled
    // (409 plugin_disabled for a period's report; the report ID is unknown).
    "GET /api/v1/clubs/:clubId/grants/schemes": {
      url: () => `/api/v1/clubs/${m.clubA.id}/grants/schemes`,
      expected: ADMINS(200),
    },
    "GET /api/v1/clubs/:clubId/grants/report": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/grants/report?pluginId=se.rf.lok&scheme=lok&period=2026-1`,
      expected: ADMINS(409),
    },
    "POST /api/v1/clubs/:clubId/grants/reports/:reportId/lock": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/grants/reports/01900000-0000-7000-8000-000000000000/lock`,
      expected: { ...CLUB_FORBIDDEN, registrar: 404 },
      body: {},
    },
    "POST /api/v1/clubs/:clubId/grants/reports/:reportId/export": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/grants/reports/01900000-0000-7000-8000-000000000000/export`,
      expected: { ...CLUB_FORBIDDEN, registrar: 404 },
      body: { format: "csv" },
    },
    "GET /api/v1/clubs/:clubId/entitlements": {
      url: () => `/api/v1/clubs/${m.clubA.id}/entitlements`,
      expected: INSIDERS,
    },
    "PUT /api/v1/clubs/:clubId/access-state": {
      url: () => `/api/v1/clubs/${m.clubA.id}/access-state`,
      expected: OPERATOR_CLUB,
      body: { accessState: "active", reason: "Matrix check", explanation: "Matrix check" },
    },
    "GET /api/v1/billing/plans": { url: () => "/api/v1/billing/plans", expected: ALL_FORBIDDEN },
    "GET /api/v1/clubs/:clubId/subscription": {
      url: () => `/api/v1/clubs/${m.clubA.id}/subscription`,
      // Club managers (and treasurers) read it; the operator needs a second factor.
      expected: { ...OPERATOR_CLUB, manager: 200 },
    },
    "PUT /api/v1/clubs/:clubId/subscription": {
      url: () => `/api/v1/clubs/${m.clubA.id}/subscription`,
      expected: OPERATOR_CLUB,
      body: { planKey: "standard", reason: "Matrix check", explanation: "Matrix check" },
    },
    "PUT /api/v1/clubs/:clubId/subscription/status": {
      url: () => `/api/v1/clubs/${m.clubA.id}/subscription/status`,
      expected: OPERATOR_CLUB,
      body: { status: "active", reason: "Matrix check", explanation: "Matrix check" },
    },
    // Billing (P1.13): club managers and treasurers; choosing and the
    // details need a second factor (these tokens have none: 403).
    "GET /api/v1/clubs/:clubId/billing/plans": {
      url: () => `/api/v1/clubs/${m.clubA.id}/billing/plans`,
      expected: { ...OPERATOR_CLUB, manager: 200 },
    },
    "PUT /api/v1/clubs/:clubId/subscription/selection": {
      url: () => `/api/v1/clubs/${m.clubA.id}/subscription/selection`,
      expected: CLUB_FORBIDDEN,
      body: { planKey: "standard" },
    },
    "POST /api/v1/clubs/:clubId/subscription/cancel": {
      url: () => `/api/v1/clubs/${m.clubA.id}/subscription/cancel`,
      expected: CLUB_FORBIDDEN,
      body: {},
    },
    "POST /api/v1/clubs/:clubId/subscription/resume": {
      url: () => `/api/v1/clubs/${m.clubA.id}/subscription/resume`,
      expected: CLUB_FORBIDDEN,
      body: {},
    },
    "PUT /api/v1/clubs/:clubId/subscription/trial": {
      url: () => `/api/v1/clubs/${m.clubA.id}/subscription/trial`,
      expected: OPERATOR_CLUB,
      body: {
        trialEndsAt: new Date(Date.now() + 86_400_000).toISOString(),
        reason: "Matrix check",
        explanation: "Matrix check",
      },
    },
    "GET /api/v1/clubs/:clubId/billing/account": {
      url: () => `/api/v1/clubs/${m.clubA.id}/billing/account`,
      expected: { ...OPERATOR_CLUB, manager: 200 },
    },
    "PUT /api/v1/clubs/:clubId/billing/account": {
      url: () => `/api/v1/clubs/${m.clubA.id}/billing/account`,
      expected: CLUB_FORBIDDEN,
      body: {
        legalName: "Matrix IF",
        address: { street: "Gatan 1", postalCode: "111 11", city: "Stockholm", country: "SE" },
        invoiceEmail: "kassor@matrix.invalid",
      },
    },
    "POST /api/v1/clubs/:clubId/billing/payment-method": {
      url: () => `/api/v1/clubs/${m.clubA.id}/billing/payment-method`,
      expected: CLUB_FORBIDDEN,
      body: { method: "invoice" },
    },
    "GET /api/v1/clubs/:clubId/invoices": {
      url: () => `/api/v1/clubs/${m.clubA.id}/invoices`,
      expected: { ...OPERATOR_CLUB, manager: 200 },
    },
    "GET /api/v1/clubs/:clubId/invoices/:invoiceId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/invoices/${uuidv7()}`,
      expected: { ...OPERATOR_CLUB, manager: 404 },
    },
    "GET /api/v1/clubs/:clubId/invoices/:invoiceId/pdf": {
      url: () => `/api/v1/clubs/${m.clubA.id}/invoices/${uuidv7()}/pdf`,
      expected: { ...OPERATOR_CLUB, manager: 404 },
    },
    "POST /api/v1/clubs/:clubId/invoices/:invoiceId/pay": {
      url: () => `/api/v1/clubs/${m.clubA.id}/invoices/${uuidv7()}/pay`,
      // No card provider in the matrix: 409 for those who may (payment_method_unavailable).
      expected: { ...OPERATOR_CLUB, manager: 409 },
      body: {},
    },
    // Operators only (platform, with a second factor).
    "POST /api/v1/billing/plans": {
      url: () => "/api/v1/billing/plans",
      expected: ALL_FORBIDDEN,
      body: {
        key: "matrix",
        name: "Matrix",
        kind: "base",
        prices: [{ currency: "SEK", period: "month", priceMinor: 0 }],
      },
    },
    "PATCH /api/v1/billing/plans/:planId": {
      url: () => `/api/v1/billing/plans/${uuidv7()}`,
      expected: ALL_FORBIDDEN,
      body: { name: "Matrix" },
    },
    "GET /api/v1/billing/subscriptions": {
      url: () => "/api/v1/billing/subscriptions",
      expected: ALL_FORBIDDEN,
    },
    "GET /api/v1/billing/invoices": {
      url: () => "/api/v1/billing/invoices",
      expected: ALL_FORBIDDEN,
    },
    "GET /api/v1/billing/invoices.csv": {
      url: () => "/api/v1/billing/invoices.csv",
      expected: ALL_FORBIDDEN,
    },
    "GET /api/v1/billing/payments": {
      url: () => "/api/v1/billing/payments",
      expected: ALL_FORBIDDEN,
    },
    "GET /api/v1/billing/payments.csv": {
      url: () => "/api/v1/billing/payments.csv",
      expected: ALL_FORBIDDEN,
    },
    "POST /api/v1/billing/invoices/:invoiceId/payments": {
      url: () => `/api/v1/billing/invoices/${uuidv7()}/payments`,
      expected: ALL_FORBIDDEN,
      body: {
        amountMinor: 100,
        receivedOn: "2026-11-07",
        reference: "BG-1",
        reason: "Matrix check",
        explanation: "Matrix check",
      },
    },
    "POST /api/v1/billing/invoices/:invoiceId/credit-note": {
      url: () => `/api/v1/billing/invoices/${uuidv7()}/credit-note`,
      expected: ALL_FORBIDDEN,
      body: { reason: "goodwill", internalReason: "Matrix check", explanation: "Matrix check" },
    },
    "POST /api/v1/billing/invoices/:invoiceId/resend": {
      url: () => `/api/v1/billing/invoices/${uuidv7()}/resend`,
      expected: ALL_FORBIDDEN,
      body: { reason: "Matrix check", explanation: "Matrix check" },
    },
    // Joining (P1.1). Writes aimed at IDs that do not exist: allowed callers
    // get the service's 404, the others the policy's 403 (or 404 outside the
    // club). The flows themselves: joining.integration.test.ts.
    "POST /api/v1/clubs": {
      url: () => "/api/v1/clubs",
      // CLUB_CREATION defaults to operators_only when self-hosted; the operator needs MFA.
      expected: ALL_FORBIDDEN,
      body: { name: "Matrix IF", slug: "matrix-if", country: "SE" },
    },
    "GET /api/v1/ops/club-creation-requests": {
      url: () => "/api/v1/ops/club-creation-requests",
      expected: ALL_FORBIDDEN,
    },
    "POST /api/v1/ops/club-creation-requests/:requestId/decision": {
      url: () => `/api/v1/ops/club-creation-requests/${uuidv7()}/decision`,
      expected: ALL_FORBIDDEN,
      body: { decision: "reject" },
    },
    "GET /api/v1/clubs/:clubId/join-requests": {
      url: () => `/api/v1/clubs/${m.clubA.id}/join-requests`,
      expected: ADMINS(200),
    },
    "POST /api/v1/clubs/:clubId/join-requests/:joinRequestId/decision": {
      url: () => `/api/v1/clubs/${m.clubA.id}/join-requests/${uuidv7()}/decision`,
      expected: ADMINS(404),
      body: { decision: "reject" },
    },
    "GET /api/v1/clubs/:clubId/invitations": {
      url: () => `/api/v1/clubs/${m.clubA.id}/invitations`,
      // Group owners see their own invitations (P1.15 A4).
      expected: { ...ADMINS(200), owner: 200 },
    },
    "GET /api/v1/clubs/:clubId/invitation-options": {
      url: () => `/api/v1/clubs/${m.clubA.id}/invitation-options`,
      expected: { ...ADMINS(200), owner: 200 },
    },
    // An owner may invite only to their own groups: not to the club alone.
    "POST /api/v1/clubs/:clubId/invitations": {
      url: () => `/api/v1/clubs/${m.clubA.id}/invitations`,
      expected: ADMINS(201),
      body: { kind: "link" },
    },
    "POST /api/v1/clubs/:clubId/invitations/:invitationId/revoke": {
      url: () => `/api/v1/clubs/${m.clubA.id}/invitations/${uuidv7()}/revoke`,
      expected: { ...ADMINS(404), owner: 404 },
    },
    "GET /api/v1/clubs/:clubId/managers": {
      url: () => `/api/v1/clubs/${m.clubA.id}/managers`,
      expected: INSIDERS,
    },
    // club.roles.manage needs a second factor: even the manager gets 403 here.
    "POST /api/v1/clubs/:clubId/managers": {
      url: () => `/api/v1/clubs/${m.clubA.id}/managers`,
      expected: CLUB_FORBIDDEN,
      body: { personId: uuidv7() },
    },
    "DELETE /api/v1/clubs/:clubId/managers/:personId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/managers/${uuidv7()}`,
      expected: CLUB_FORBIDDEN,
    },
    "POST /api/v1/clubs/:clubId/manager-handovers": {
      url: () => `/api/v1/clubs/${m.clubA.id}/manager-handovers`,
      expected: CLUB_FORBIDDEN,
      body: { toPersonId: uuidv7() },
    },
    // Only a board chair (none in the scenario), with a second factor.
    "POST /api/v1/clubs/:clubId/managers/claim": {
      url: () => `/api/v1/clubs/${m.clubA.id}/managers/claim`,
      expected: CLUB_FORBIDDEN,
    },
    "POST /api/v1/ops/clubs/:clubId/managers": {
      url: () => `/api/v1/ops/clubs/${m.clubA.id}/managers`,
      expected: OPERATOR_CLUB,
      body: {
        personId: uuidv7(),
        reason: "Board minutes 2026-10-01",
        explanation: "The board asked for a new manager",
      },
    },
    // A hand-over exists only for its two parties: everyone else gets 404.
    "POST /api/v1/manager-handovers/:handoverId/accept": {
      url: () => `/api/v1/manager-handovers/${uuidv7()}/accept`,
      expected: ALL_NOT_FOUND,
    },
    "POST /api/v1/manager-handovers/:handoverId/decline": {
      url: () => `/api/v1/manager-handovers/${uuidv7()}/decline`,
      expected: ALL_NOT_FOUND,
    },
    "POST /api/v1/manager-handovers/:handoverId/cancel": {
      url: () => `/api/v1/manager-handovers/${uuidv7()}/cancel`,
      expected: ALL_NOT_FOUND,
    },
    // Member register (P1.2): the flows are in members.integration.test.ts.
    "GET /api/v1/clubs/:clubId/members": {
      url: () => `/api/v1/clubs/${m.clubA.id}/members`,
      expected: ADMINS(200),
    },
    "GET /api/v1/clubs/:clubId/members/facets": {
      url: () => `/api/v1/clubs/${m.clubA.id}/members/facets`,
      expected: ADMINS(200),
    },
    // Registrars without a second factor; club managers need one (403 here).
    "PATCH /api/v1/clubs/:clubId/members/:personId/membership": {
      url: () => `/api/v1/clubs/${m.clubA.id}/members/${uuidv7()}/membership`,
      expected: { ...CLUB_FORBIDDEN, registrar: 404 },
      body: { status: "paused" },
    },
    // Exports need a second factor: 403 for everyone in the club here.
    "POST /api/v1/clubs/:clubId/member-exports": {
      url: () => `/api/v1/clubs/${m.clubA.id}/member-exports`,
      expected: CLUB_FORBIDDEN,
      body: { columns: ["name"] },
    },
    "GET /api/v1/clubs/:clubId/member-exports": {
      url: () => `/api/v1/clubs/${m.clubA.id}/member-exports`,
      expected: CLUB_FORBIDDEN,
    },
    "GET /api/v1/clubs/:clubId/member-exports/:exportId/download": {
      url: () => `/api/v1/clubs/${m.clubA.id}/member-exports/${uuidv7()}/download`,
      expected: CLUB_FORBIDDEN,
    },
    // Adding members by hand (P1.3b): registrars without a second factor,
    // club managers with one (403 here). The flows: member-intake.integration.test.ts.
    "POST /api/v1/clubs/:clubId/members": {
      url: () => `/api/v1/clubs/${m.clubA.id}/members`,
      expected: { ...CLUB_FORBIDDEN, registrar: 201 },
      body: { givenName: "Matrix", familyName: "Member", birthDate: "1990-01-01" },
    },
    // Imports always need a second factor: 403 for everyone in the club here.
    ...Object.fromEntries(
      (
        [
          ["POST", "", { size: 100 }],
          ["GET", "", undefined],
          ["POST", "/:importId/uploaded", undefined],
          ["GET", "/:importId", undefined],
          ["PUT", "/:importId/mapping", { columnMap: {}, options: {} }],
          ["GET", "/:importId/rows", undefined],
          ["PATCH", "/:importId/rows/:rowNumber", { action: "skip" }],
          ["POST", "/:importId/confirm", undefined],
          ["POST", "/:importId/cancel", undefined],
        ] as const
      ).map(([method, path, body]) => [
        `${method} /api/v1/clubs/:clubId/member-imports${path}`,
        {
          url: () =>
            `/api/v1/clubs/${m.clubA.id}/member-imports${path
              .replace(":importId", uuidv7())
              .replace(":rowNumber", "1")}`,
          expected: CLUB_FORBIDDEN,
          ...(body ? { body } : {}),
        },
      ]),
    ),
    // Families (P1.3): the flows are in families.integration.test.ts. People
    // and family resources the caller cannot reach are 404 (their existence
    // is information).
    "GET /api/v1/me/wards/:personId/guardians": {
      url: () => `/api/v1/me/wards/${m.child.id}/guardians`,
      expected: { ...ALL_NOT_FOUND, parent: 200, relative: 200 },
    },
    "POST /api/v1/me/wards/:personId/guardian-invitations": {
      url: () => `/api/v1/me/wards/${m.sibling.id}/guardian-invitations`,
      expected: { ...ALL_NOT_FOUND, parent: 201 },
      body: { email: "matrix-aunt@example.test", kind: "relative" },
    },
    "POST /api/v1/me/wards/:personId/guardians": {
      url: () => `/api/v1/me/wards/${m.sibling.id}/guardians`,
      expected: { ...ALL_NOT_FOUND, parent: 201 },
      body: { person: { givenName: "Matrix", familyName: "Neighbour" }, kind: "contact_person" },
    },
    "POST /api/v1/guardian-invitations/:invitationId/resend": {
      url: () => `/api/v1/guardian-invitations/${uuidv7()}/resend`,
      expected: ALL_NOT_FOUND,
    },
    "POST /api/v1/guardian-invitations/:invitationId/revoke": {
      url: () => `/api/v1/guardian-invitations/${uuidv7()}/revoke`,
      expected: ALL_NOT_FOUND,
    },
    "PATCH /api/v1/guardianships/:guardianshipId": {
      url: () => `/api/v1/guardianships/${m.relativeGuardianshipId}`,
      expected: { ...ALL_NOT_FOUND, parent: 200 },
      body: { rights: ["view_schedule"] },
    },
    // A merge of a person with a login is refused (409); club managers need a second factor.
    "POST /api/v1/people/:personId/merge": {
      url: () => `/api/v1/people/${m.child.id}/merge?clubId=${m.clubA.id}`,
      expected: { ...ALL_NOT_FOUND, parent: 409, manager: 403 },
      body: () => ({ duplicatePersonId: m.member.id }),
    },
    "POST /api/v1/people/merges/:mergeId/undo": {
      url: () => `/api/v1/people/merges/${uuidv7()}/undo`,
      expected: ALL_NOT_FOUND,
    },
    // The child is below the own-login age (409 for everyone allowed).
    "POST /api/v1/people/:personId/own-login-invitations": {
      url: () => `/api/v1/people/${m.child.id}/own-login-invitations?clubId=${m.clubA.id}`,
      expected: { ...ALL_NOT_FOUND, parent: 409, manager: 409, registrar: 409 },
      body: { email: "liv@example.test" },
    },
    "GET /api/v1/clubs/:clubId/members/:personId/guardians": {
      url: () => `/api/v1/clubs/${m.clubA.id}/members/${m.child.id}/guardians`,
      expected: ADMINS(200),
    },
    "POST /api/v1/clubs/:clubId/members/:personId/guardians": {
      url: () => `/api/v1/clubs/${m.clubA.id}/members/${m.sibling.id}/guardians`,
      expected: ADMINS(201),
      body: {
        guardian: { person: { givenName: "Paper", familyName: "Form" } },
        kind: "contact_person",
        consentNote: "Signed form on file",
      },
    },
    "POST /api/v1/clubs/:clubId/guardianships/:guardianshipId/end": {
      url: () => `/api/v1/clubs/${m.clubA.id}/guardianships/${uuidv7()}/end`,
      expected: ADMINS(404),
      body: {},
    },
    "GET /api/v1/clubs/:clubId/duplicates": {
      url: () => `/api/v1/clubs/${m.clubA.id}/duplicates`,
      expected: ADMINS(200),
    },
    // Activities (P1.4): the flows are in activities.integration.test.ts.
    // Readers of team T's activities: everyone in club A related to the team
    // (the relative through view_schedule); managers: the club manager, the
    // owner of its section and its head coach. Requests run in persona order,
    // so after the manager's write the others see its result (409, 404).
    "GET /api/v1/clubs/:clubId/locations": {
      url: () => `/api/v1/clubs/${m.clubA.id}/locations`,
      expected: INSIDERS,
    },
    // P1.6b: those who manage any group's activities add places (after the
    // manager's, the same name is taken: 409); only the club manager or the
    // place's creator changes one (the manager created this one: 403).
    "POST /api/v1/clubs/:clubId/locations": {
      url: () => `/api/v1/clubs/${m.clubA.id}/locations`,
      expected: { ...TEAM_MANAGERS(409), manager: 201 },
      body: { name: "Matrix pitch" },
    },
    "PATCH /api/v1/clubs/:clubId/locations/:locationId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/locations/${m.locationId}`,
      // P2.5: everyone who adds places changes every place (archiving: managers).
      expected: TEAM_MANAGERS(200),
      body: { directions: "Entrance B" },
    },
    // P2.7c: the place is in use (the manager's 409); the others did not add it.
    "DELETE /api/v1/clubs/:clubId/locations/:locationId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/locations/${m.locationId}`,
      expected: { ...TEAM_MANAGERS(403), manager: 409 },
    },
    "GET /api/v1/clubs/:clubId/locations/:locationId/conflicts": {
      url: () => `/api/v1/clubs/${m.clubA.id}/locations/${m.locationId}/conflicts?${RANGE}`,
      expected: ADMINS(200),
    },
    "GET /api/v1/clubs/:clubId/activities": {
      url: () => `/api/v1/clubs/${m.clubA.id}/activities?${RANGE}`,
      expected: ADMINS(200),
    },
    "GET /api/v1/groups/:groupId/activities": {
      url: () => `/api/v1/groups/${m.team.id}/activities?${RANGE}`,
      expected: INSIDERS,
    },
    // Chat (P2.1, ADR 0047). The closed channel "Matrix" has the coach (its
    // creator), the member, the child and, by the guardian rule, the parent;
    // the section's owner manages it without being in it; the club manager is
    // not in it and does not see it. "Matrix open" is open to team T.
    "GET /api/v1/me/chats": { url: () => "/api/v1/me/chats", expected: ALL_OK },
    "POST /api/v1/realtime/tickets": {
      url: () => "/api/v1/realtime/tickets",
      expected: Object.fromEntries(MATRIX_PERSONAS.map((p) => [p, 201])) as Record<
        MatrixPersona,
        number
      >,
    },
    "GET /api/v1/clubs/:clubId/groups/:groupId/chats": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/chats`,
      expected: INSIDERS,
    },
    "POST /api/v1/clubs/:clubId/groups/:groupId/chats": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/chats`,
      expected: { ...CLUB_FORBIDDEN, owner: 201, coach: 201, member: 201 },
      body: { name: "Matrix new", visibility: "closed" },
    },
    // Writing to the group's leaders (P3.33): asked by everyone who sees the
    // group; written by those in it and their guardians, not its leaders.
    "GET /api/v1/clubs/:clubId/groups/:groupId/leaders-chat": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/leaders-chat`,
      expected: INSIDERS,
    },
    "POST /api/v1/clubs/:clubId/groups/:groupId/leaders-chat": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/leaders-chat`,
      expected: { ...CLUB_FORBIDDEN, member: 201, parent: 201, relative: 201 },
    },
    "GET /api/v1/clubs/:clubId/chats": {
      url: () => `/api/v1/clubs/${m.clubA.id}/chats`,
      expected: INSIDERS,
    },
    "POST /api/v1/clubs/:clubId/chats": {
      url: () => `/api/v1/clubs/${m.clubA.id}/chats`,
      expected: { ...CLUB_FORBIDDEN, manager: 201 },
      body: { name: "Matrix board", visibility: "closed" },
    },
    "GET /api/v1/clubs/:clubId/direct-chats/:personId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/direct-chats/${m.coach.id}`,
      expected: INSIDERS,
    },
    "POST /api/v1/clubs/:clubId/direct-chats": {
      url: () => `/api/v1/clubs/${m.clubA.id}/direct-chats`,
      // Adults write to adults; the member to themselves is refused (400).
      expected: {
        ...ALL_NOT_FOUND,
        manager: 201,
        registrar: 201,
        owner: 201,
        coach: 201,
        member: 400,
        parent: 201,
        relative: 201,
      },
      body: () => ({ personId: m.member.id }),
    },
    "GET /api/v1/clubs/:clubId/chats/:chatId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/chats/${m.chatId}`,
      expected: CHAT_READERS,
    },
    "PATCH /api/v1/clubs/:clubId/chats/:chatId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/chats/${m.chatId}`,
      expected: { ...CHAT_READERS, member: 403, parent: 403 },
      body: { description: "Matrix description" },
    },
    "POST /api/v1/clubs/:clubId/chats/:chatId/members": {
      url: () => `/api/v1/clubs/${m.clubA.id}/chats/${m.chatId}/members`,
      expected: { ...CHAT_READERS, owner: 201, coach: 201, member: 403, parent: 403 },
      body: () => ({ personIds: [m.member.id] }),
    },
    "DELETE /api/v1/clubs/:clubId/chats/:chatId/members/:personId": {
      // Someone not in the chat: those who may get the service's 404.
      url: () => `/api/v1/clubs/${m.clubA.id}/chats/${m.chatId}/members/${m.registrar.id}`,
      expected: { ...CHAT_READERS, owner: 404, coach: 404, member: 403, parent: 403 },
    },
    "POST /api/v1/clubs/:clubId/chats/:chatId/join": {
      url: () => `/api/v1/clubs/${m.clubA.id}/chats/${m.openChatId}/join`,
      // The coach is in it already; the parent is not of team T.
      expected: { ...ALL_NOT_FOUND, owner: 201, coach: 403, member: 201 },
    },
    "POST /api/v1/clubs/:clubId/chats/:chatId/leave": {
      url: () => `/api/v1/clubs/${m.clubA.id}/chats/${m.openChatId}/leave`,
      expected: { ...ALL_NOT_FOUND, owner: 201, coach: 201, member: 201 },
    },
    "PUT /api/v1/clubs/:clubId/chats/:chatId/settings": {
      url: () => `/api/v1/clubs/${m.clubA.id}/chats/${m.chatId}/settings`,
      expected: { ...CHAT_READERS, owner: 403 },
      body: { push: "mentions" },
    },
    "GET /api/v1/clubs/:clubId/chats/:chatId/messages": {
      url: () => `/api/v1/clubs/${m.clubA.id}/chats/${m.chatId}/messages`,
      expected: { ...CHAT_READERS, owner: 403 },
    },
    "POST /api/v1/clubs/:clubId/chats/:chatId/messages": {
      url: () => `/api/v1/clubs/${m.clubA.id}/chats/${m.chatId}/messages`,
      expected: CHAT_WRITERS(201),
      body: { body: "Matrix hello" },
    },
    "PATCH /api/v1/clubs/:clubId/chats/:chatId/messages/:messageId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/chats/${m.chatId}/messages/${m.messageId}`,
      // Only the sender edits.
      expected: { ...CHAT_WRITERS(403), coach: 200 },
      body: { body: "Matrix message, edited" },
    },
    "GET /api/v1/clubs/:clubId/chats/:chatId/messages/:messageId/versions": {
      url: () => `/api/v1/clubs/${m.clubA.id}/chats/${m.chatId}/messages/${m.messageId}/versions`,
      expected: { ...CHAT_READERS, owner: 403 },
    },
    "POST /api/v1/clubs/:clubId/chats/:chatId/messages/:messageId/reactions": {
      url: () => `/api/v1/clubs/${m.clubA.id}/chats/${m.chatId}/messages/${m.messageId}/reactions`,
      expected: CHAT_WRITERS(201),
      body: { emoji: "👍", on: true },
    },
    "DELETE /api/v1/clubs/:clubId/chats/:chatId/messages/:messageId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/chats/${m.chatId}/messages/${m.hideMessageId}`,
      expected: { ...CHAT_WRITERS(403), coach: 200 },
    },
    "POST /api/v1/clubs/:clubId/chats/:chatId/read": {
      url: () => `/api/v1/clubs/${m.clubA.id}/chats/${m.chatId}/read`,
      expected: { ...CHAT_READERS, owner: 403, coach: 201, member: 201, parent: 201 },
      body: () => ({ messageId: m.messageId }),
    },
    // Child safety (P2.1 part B): members report what they read (the owner,
    // who manages the chat without being in it, has nothing to report);
    // its managers hide others' messages; safeguarding officers alone handle
    // cases (no matrix persona holds club.safeguarding.handle).
    "POST /api/v1/clubs/:clubId/chats/:chatId/reports": {
      url: () => `/api/v1/clubs/${m.clubA.id}/chats/${m.chatId}/reports`,
      expected: { ...CHAT_READERS, owner: 403, coach: 201, member: 201, parent: 201 },
      body: { reason: "other" },
    },
    "POST /api/v1/clubs/:clubId/chats/:chatId/messages/:messageId/moderate": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/chats/${m.chatId}/messages/${m.hideMessageId}/moderate`,
      // The coach wrote it (not their own to moderate); the owner manages the chat.
      expected: { ...CHAT_WRITERS(403), owner: 201 },
      body: {},
    },
    // The file archive (P2.2): team T's folder has the team as its audience
    // (the coach, the member, the protected member and the parent, whose link
    // receives messages); the club manager and the section's owner manage it
    // with the coach. Others do not see it (404).
    "GET /api/v1/clubs/:clubId/folders": {
      url: () => `/api/v1/clubs/${m.clubA.id}/folders`,
      expected: INSIDERS,
    },
    "POST /api/v1/clubs/:clubId/folders": {
      url: () => `/api/v1/clubs/${m.clubA.id}/folders`,
      expected: { ...CLUB_FORBIDDEN, manager: 201 },
      body: { name: "Matrix club folder" },
    },
    "GET /api/v1/clubs/:clubId/groups/:groupId/folders": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/folders`,
      expected: INSIDERS,
    },
    "POST /api/v1/clubs/:clubId/groups/:groupId/folders": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/folders`,
      // The first creates it; the name is then taken.
      expected: { ...CLUB_FORBIDDEN, manager: 201, owner: 409, coach: 409 },
      body: { name: "Matrix team folder" },
    },
    "GET /api/v1/clubs/:clubId/folders/:folderId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/folders/${m.folderId}`,
      expected: FOLDER_READERS,
    },
    "PATCH /api/v1/clubs/:clubId/folders/:folderId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/folders/${m.folderId}`,
      expected: FOLDER_MANAGERS(204),
      body: {},
    },
    "DELETE /api/v1/clubs/:clubId/folders/:folderId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/folders/${m.folderId}`,
      // It has files: deleting needs ?confirm=true.
      expected: FOLDER_MANAGERS(409),
    },
    "POST /api/v1/clubs/:clubId/folders/:folderId/folders": {
      url: () => `/api/v1/clubs/${m.clubA.id}/folders/${m.folderId}/folders`,
      expected: { ...FOLDER_MANAGERS(409), manager: 201 },
      body: { name: "Matrix subfolder" },
    },
    "POST /api/v1/clubs/:clubId/folders/:folderId/uploads": {
      url: () => `/api/v1/clubs/${m.clubA.id}/folders/${m.folderId}/uploads`,
      expected: FOLDER_MANAGERS(201),
      body: { fileName: "matrix.pdf", size: 10 },
    },
    "GET /api/v1/clubs/:clubId/documents/:documentId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/documents/${m.documentId}`,
      expected: FOLDER_READERS,
    },
    "PATCH /api/v1/clubs/:clubId/documents/:documentId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/documents/${m.documentId}`,
      expected: FOLDER_MANAGERS(204),
      body: {},
    },
    "DELETE /api/v1/clubs/:clubId/documents/:documentId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/documents/${m.disposableDocumentId}`,
      // The manager deletes it; for everyone after that it no longer exists.
      expected: { ...ALL_NOT_FOUND, manager: 204 },
    },
    "POST /api/v1/clubs/:clubId/documents/:documentId/versions": {
      url: () => `/api/v1/clubs/${m.clubA.id}/documents/${m.documentId}/versions`,
      expected: FOLDER_MANAGERS(201),
      body: { fileName: "matrix-v2.pdf", size: 10 },
    },
    "POST /api/v1/clubs/:clubId/documents/:documentId/versions/:versionId/uploaded": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/documents/${m.documentId}/versions/${m.versionId}/uploaded`,
      // Already scanned: nothing to do.
      expected: FOLDER_MANAGERS(204),
      body: {},
    },
    "GET /api/v1/clubs/:clubId/documents/:documentId/download": {
      url: () => `/api/v1/clubs/${m.clubA.id}/documents/${m.documentId}/download`,
      expected: FOLDER_READERS,
    },
    "GET /api/v1/clubs/:clubId/documents/:documentId/versions/:versionId/download": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/documents/${m.documentId}/versions/${m.versionId}/download`,
      expected: FOLDER_READERS,
    },
    // Announcements (P2.3): team T's (sent by the coach) are read by the
    // team's audience and by those who send to the team (the club manager,
    // the section's owner, the coach); others do not see them (404).
    "GET /api/v1/clubs/:clubId/groups/:groupId/announcements": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/announcements`,
      expected: INSIDERS,
    },
    "GET /api/v1/clubs/:clubId/groups/:groupId/announcements/archive": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/announcements/archive`,
      expected: TEAM_MANAGERS(200),
    },
    "POST /api/v1/clubs/:clubId/groups/:groupId/announcements": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/announcements`,
      expected: TEAM_MANAGERS(201),
      body: { title: "Matrix draft", body: "Draft", channels: ["board"] },
    },
    "POST /api/v1/clubs/:clubId/groups/:groupId/announcements/preview": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/announcements/preview`,
      expected: TEAM_MANAGERS(200),
      body: () => ({ audience: [{ kind: "group", groupId: m.team.id }] }),
    },
    "GET /api/v1/clubs/:clubId/announcements": {
      url: () => `/api/v1/clubs/${m.clubA.id}/announcements`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    "POST /api/v1/clubs/:clubId/announcements": {
      url: () => `/api/v1/clubs/${m.clubA.id}/announcements`,
      expected: { ...CLUB_FORBIDDEN, manager: 201 },
      body: { title: "Matrix club draft", body: "Draft", channels: ["board"] },
    },
    "POST /api/v1/clubs/:clubId/announcements/preview": {
      url: () => `/api/v1/clubs/${m.clubA.id}/announcements/preview`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
      body: { audience: [{ kind: "club" }] },
    },
    "GET /api/v1/clubs/:clubId/announcements/:announcementId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/announcements/${m.announcementId}`,
      expected: FOLDER_READERS,
    },
    "POST /api/v1/clubs/:clubId/announcements/:announcementId/read": {
      url: () => `/api/v1/clubs/${m.clubA.id}/announcements/${m.announcementId}/read`,
      expected: Object.fromEntries(
        Object.entries(FOLDER_READERS).map(([p, code]) => [p, code === 200 ? 204 : code]),
      ) as Record<MatrixPersona, number>,
    },
    "PATCH /api/v1/clubs/:clubId/announcements/:announcementId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/announcements/${m.announcementId}`,
      expected: FOLDER_MANAGERS(204),
      body: { pinnedUntil: null },
    },
    "GET /api/v1/clubs/:clubId/announcements/:announcementId/recipients": {
      url: () => `/api/v1/clubs/${m.clubA.id}/announcements/${m.announcementId}/recipients`,
      expected: FOLDER_MANAGERS(200),
    },
    "POST /api/v1/clubs/:clubId/announcements/:announcementId/withdraw": {
      url: () => `/api/v1/clubs/${m.clubA.id}/announcements/${m.withdrawAnnouncementId}/withdraw`,
      // The manager withdraws it; its readers no longer see it, its senders still manage it.
      expected: { ...ALL_NOT_FOUND, manager: 204, owner: 204, coach: 204 },
    },
    "DELETE /api/v1/clubs/:clubId/announcements/:announcementId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/announcements/${m.deleteAnnouncementId}`,
      // The manager deletes it; for everyone after that it no longer exists.
      expected: { ...ALL_NOT_FOUND, manager: 204 },
    },
    // Governing documents (P2.4): club A's series is for the whole club; the
    // registrar holds the governing permissions in this scenario. Adopting
    // needs MFA, which no matrix token has (403 for everyone in the club).
    "GET /api/v1/clubs/:clubId/document-series": {
      url: () => `/api/v1/clubs/${m.clubA.id}/document-series`,
      expected: INSIDERS,
    },
    "POST /api/v1/clubs/:clubId/document-series": {
      url: () => `/api/v1/clubs/${m.clubA.id}/document-series`,
      expected: { ...CLUB_FORBIDDEN, registrar: 201 },
      body: { name: "Matrix policies", seriesKind: "policies" },
    },
    "POST /api/v1/clubs/:clubId/governing-documents": {
      url: () => `/api/v1/clubs/${m.clubA.id}/governing-documents`,
      expected: { ...CLUB_FORBIDDEN, registrar: 201 },
      body: () => ({ seriesId: m.governingSeriesId, name: "Matrix new", body: "Text" }),
    },
    "GET /api/v1/clubs/:clubId/governing-documents/:documentId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/governing-documents/${m.governingId}`,
      expected: CLUB_AUDIENCE,
    },
    "GET /api/v1/clubs/:clubId/governing-documents/:documentId/versions/:versionId": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/governing-documents/${m.governingId}/versions/${m.governingVersionId}`,
      expected: CLUB_AUDIENCE,
    },
    "PATCH /api/v1/clubs/:clubId/governing-documents/:documentId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/governing-documents/${m.governingId}`,
      expected: { ...CLUB_FORBIDDEN, registrar: 200 },
      body: { body: "# Matrix adopted\n\nChanged." },
    },
    "POST /api/v1/clubs/:clubId/governing-documents/:documentId/adopt": {
      url: () => `/api/v1/clubs/${m.clubA.id}/governing-documents/${m.governingId}/adopt`,
      expected: CLUB_FORBIDDEN,
      body: () => ({ versionId: m.governingVersionId, adoptedOn: "2026-01-01" }),
    },
    "POST /api/v1/clubs/:clubId/governing-documents/:documentId/archive": {
      url: () => `/api/v1/clubs/${m.clubA.id}/governing-documents/${m.archiveGoverningId}/archive`,
      expected: { ...CLUB_FORBIDDEN, registrar: 204 },
    },
    "DELETE /api/v1/clubs/:clubId/governing-documents/:documentId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/governing-documents/${m.draftGoverningId}`,
      expected: { ...CLUB_FORBIDDEN, registrar: 204 },
    },
    // Signing (P2.4 part C): naming signers needs the governing permission;
    // signing needs MFA (403 for the club's people, as no matrix token has
    // it); the signature page is read by the document's readers (not made:
    // 409).
    "PUT /api/v1/clubs/:clubId/documents/:documentId/versions/:versionId/signers": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/documents/${m.governingId}/versions/${m.governingVersionId}/signers`,
      expected: { ...CLUB_FORBIDDEN, registrar: 204 },
      body: { signers: [] },
    },
    "POST /api/v1/clubs/:clubId/documents/:documentId/versions/:versionId/signatures": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/documents/${m.governingId}/versions/${m.governingVersionId}/signatures`,
      // The relative is not in the document's audience: 404 before the MFA check.
      expected: { ...ALL_FORBIDDEN, outsider: 404, operator: 404, relative: 404 },
    },
    "GET /api/v1/clubs/:clubId/documents/:documentId/versions/:versionId/signature-page": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/documents/${m.governingId}/versions/${m.governingVersionId}/signature-page`,
      expected: Object.fromEntries(
        Object.entries(CLUB_AUDIENCE).map(([p, code]) => [p, code === 200 ? 409 : code]),
      ) as Record<MatrixPersona, number>,
    },
    // Meetings (P2.4 part B): an agenda is read with the activity or event
    // and edited by whoever manages it; minutes need a series the first
    // time (400 for those allowed, as the matrix gives none). Templates are
    // read in the club and replaced with the governing permission.
    "GET /api/v1/clubs/:clubId/agenda-templates": {
      url: () => `/api/v1/clubs/${m.clubA.id}/agenda-templates`,
      expected: INSIDERS,
    },
    "PUT /api/v1/clubs/:clubId/agenda-templates": {
      url: () => `/api/v1/clubs/${m.clubA.id}/agenda-templates`,
      expected: { ...CLUB_FORBIDDEN, registrar: 200 },
      body: { templates: [] },
    },
    "GET /api/v1/activities/:activityId/agenda": {
      url: () => `/api/v1/activities/${m.activityId}/agenda`,
      expected: INSIDERS,
    },
    "PUT /api/v1/activities/:activityId/agenda": {
      url: () => `/api/v1/activities/${m.activityId}/agenda`,
      expected: TEAM_MANAGERS(200),
      body: { items: [{ title: "Matrix item" }] },
    },
    "POST /api/v1/activities/:activityId/minutes": {
      url: () => `/api/v1/activities/${m.activityId}/minutes`,
      expected: TEAM_MANAGERS(400),
      body: {},
    },
    "GET /api/v1/events/:eventId/agenda": {
      url: () => `/api/v1/events/${m.eventId}/agenda`,
      expected: INSIDERS,
    },
    "PUT /api/v1/events/:eventId/agenda": {
      url: () => `/api/v1/events/${m.eventId}/agenda`,
      expected: TEAM_MANAGERS(200),
      body: { items: [{ title: "Matrix item" }] },
    },
    "POST /api/v1/events/:eventId/minutes": {
      url: () => `/api/v1/events/${m.eventId}/minutes`,
      expected: TEAM_MANAGERS(400),
      body: {},
    },
    // Car pools (P2.5): read with the activity; the matrix's activity has
    // no transport mode, so offers are refused (409) to those who see it;
    // cars and seats the matrix does not have are 404 for them. Statistics
    // with the group's activities; its setting by those who manage them.
    // P2.7c: the schedule's car pools; empty for those not taking part.
    "GET /api/v1/clubs/:clubId/carpool-summaries": {
      url: () => `/api/v1/clubs/${m.clubA.id}/carpool-summaries?activityIds=${m.activityId}`,
      expected: INSIDERS,
    },
    "GET /api/v1/activities/:activityId/carpool": {
      url: () => `/api/v1/activities/${m.activityId}/carpool`,
      expected: INSIDERS,
    },
    "POST /api/v1/activities/:activityId/carpool/offers": {
      url: () => `/api/v1/activities/${m.activityId}/carpool/offers`,
      // Open without a transport mode (P2.7b): those on the roster and their
      // relatives offer a car; the club's administrators off the roster may not.
      expected: {
        ...INSIDERS,
        coach: 201,
        member: 201,
        parent: 201,
        relative: 201,
        manager: 403,
        owner: 403,
        registrar: 403,
      },
      body: { seats: 2 },
    },
    "PATCH /api/v1/activities/:activityId/carpool/offers/:offerId": {
      url: () => `/api/v1/activities/${m.activityId}/carpool/offers/${SOME_ID}`,
      expected: ALL_NOT_FOUND,
      body: { seats: 3 },
    },
    "DELETE /api/v1/activities/:activityId/carpool/offers/:offerId": {
      url: () => `/api/v1/activities/${m.activityId}/carpool/offers/${SOME_ID}`,
      expected: ALL_NOT_FOUND,
    },
    "POST /api/v1/activities/:activityId/carpool/offers/:offerId/bookings": {
      url: () => `/api/v1/activities/${m.activityId}/carpool/offers/${SOME_ID}/bookings`,
      expected: ALL_NOT_FOUND,
      body: { passengerPersonId: SOME_ID },
    },
    "DELETE /api/v1/activities/:activityId/carpool/offers/:offerId/bookings/:bookingId": {
      url: () => `/api/v1/activities/${m.activityId}/carpool/offers/${SOME_ID}/bookings/${SOME_ID}`,
      expected: ALL_NOT_FOUND,
    },
    "GET /api/v1/clubs/:clubId/groups/:groupId/carpool-stats": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/carpool-stats?from=2026-01-01&to=2026-12-31`,
      expected: INSIDERS,
    },
    "PUT /api/v1/clubs/:clubId/groups/:groupId/carpool-settings": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/carpool-settings`,
      expected: TEAM_MANAGERS(200),
      body: { statsPublic: false },
    },
    "GET /api/v1/clubs/:clubId/carpool-settings": {
      url: () => `/api/v1/clubs/${m.clubA.id}/carpool-settings`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    "PUT /api/v1/clubs/:clubId/carpool-settings": {
      url: () => `/api/v1/clubs/${m.clubA.id}/carpool-settings`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
      body: { startLocationId: null },
    },
    "DELETE /api/v1/clubs/:clubId/carpools": {
      url: () => `/api/v1/clubs/${m.clubA.id}/carpools?before=2020-01-01`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    // Expense claims (P2.5 part B, the finance feature): the queue for the
    // club's and groups' attesters (the matrix's coach is a head coach, its
    // owner owns the section), a decision on a claim the matrix does not
    // have (404 for them), the export for the club's attesters (the matrix
    // has no treasurer).
    "GET /api/v1/clubs/:clubId/expense-claims": {
      url: () => `/api/v1/clubs/${m.clubA.id}/expense-claims`,
      expected: { ...CLUB_FORBIDDEN, coach: 200, owner: 200 },
    },
    "POST /api/v1/clubs/:clubId/expense-claims/:claimId/decision": {
      url: () => `/api/v1/clubs/${m.clubA.id}/expense-claims/${SOME_ID}/decision`,
      expected: { ...CLUB_FORBIDDEN, coach: 404, owner: 404 },
      body: { decision: "approve" },
    },
    "PATCH /api/v1/clubs/:clubId/expense-claims/:claimId/accounting": {
      url: () => `/api/v1/clubs/${m.clubA.id}/expense-claims/${SOME_ID}/accounting`,
      expected: { ...CLUB_FORBIDDEN, coach: 404, owner: 404 },
      body: { projectId: null },
    },
    "GET /api/v1/clubs/:clubId/expense-claims/export": {
      url: () => `/api/v1/clubs/${m.clubA.id}/expense-claims/export?from=2026-01-01&to=2026-01-31`,
      expected: CLUB_FORBIDDEN,
    },
    // Paying claims, buying out duties and payers' credits (P3.9): the matrix
    // has no treasurer, so nobody pays; its club manager reads the books and
    // therefore the batches. Ids it does not have are 404 for those allowed.
    "POST /api/v1/clubs/:clubId/expense-claims/:claimId/paid": {
      url: () => `/api/v1/clubs/${m.clubA.id}/expense-claims/${SOME_ID}/paid`,
      expected: CLUB_FORBIDDEN,
      body: { paidOn: "2026-01-15", note: "Matrix" },
    },
    "GET /api/v1/clubs/:clubId/payout-batches": {
      url: () => `/api/v1/clubs/${m.clubA.id}/payout-batches`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    "GET /api/v1/clubs/:clubId/payout-batches/:batchId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/payout-batches/${SOME_ID}`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
    },
    "POST /api/v1/clubs/:clubId/payout-batches": {
      url: () => `/api/v1/clubs/${m.clubA.id}/payout-batches`,
      expected: CLUB_FORBIDDEN,
      body: { method: "manual" },
    },
    "GET /api/v1/clubs/:clubId/payout-batches/:batchId/file": {
      url: () => `/api/v1/clubs/${m.clubA.id}/payout-batches/${SOME_ID}/file`,
      expected: CLUB_FORBIDDEN,
    },
    "GET /api/v1/clubs/:clubId/payout-batches/:batchId/payment-list": {
      url: () => `/api/v1/clubs/${m.clubA.id}/payout-batches/${SOME_ID}/payment-list`,
      expected: CLUB_FORBIDDEN,
    },
    "POST /api/v1/clubs/:clubId/payout-batches/:batchId/payouts": {
      url: () => `/api/v1/clubs/${m.clubA.id}/payout-batches/${SOME_ID}/payouts`,
      expected: CLUB_FORBIDDEN,
      body: {},
    },
    "POST /api/v1/clubs/:clubId/payout-batches/:batchId/paid": {
      url: () => `/api/v1/clubs/${m.clubA.id}/payout-batches/${SOME_ID}/paid`,
      expected: CLUB_FORBIDDEN,
      body: { paidOn: "2026-01-15" },
    },
    "POST /api/v1/clubs/:clubId/payout-batches/:batchId/cancellation": {
      url: () => `/api/v1/clubs/${m.clubA.id}/payout-batches/${SOME_ID}/cancellation`,
      expected: CLUB_FORBIDDEN,
      body: {},
    },
    "GET /api/v1/clubs/:clubId/groups/:groupId/duty-buyouts": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/duty-buyouts?seasonId=${SOME_ID}`,
      expected: TEAM_MANAGERS(200),
    },
    "POST /api/v1/clubs/:clubId/groups/:groupId/duty-buyouts": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/duty-buyouts`,
      // The team has no quota: nothing is sold.
      expected: TEAM_MANAGERS(409),
      body: {
        seasonId: SOME_ID,
        countsForPersonId: SOME_ID,
        shares: 1,
        amountMinor: 100,
        paidOn: "2026-01-15",
      },
    },
    "GET /api/v1/clubs/:clubId/fee-credits": {
      url: () => `/api/v1/clubs/${m.clubA.id}/fee-credits`,
      expected: ADMINS(200),
    },
    "POST /api/v1/clubs/:clubId/fee-credits/:creditId/refund": {
      url: () => `/api/v1/clubs/${m.clubA.id}/fee-credits/${SOME_ID}/refund`,
      expected: CLUB_FORBIDDEN,
      body: { refundedOn: "2026-01-15" },
    },
    "GET /api/v1/clubs/:clubId/cash-desks/:deskId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/cash-desks/${cashDeskId}`,
      expected: { ...ALL_NOT_FOUND, coach: 200 },
    },
    "GET /api/v1/clubs/:clubId/payment-requests/:requestId/receipt": {
      url: () => `/api/v1/clubs/${m.clubA.id}/payment-requests/${SOME_ID}/receipt`,
      expected: { ...ALL_NOT_FOUND },
    },
    "GET /api/v1/clubs/:clubId/payments/:paymentId/receipt": {
      url: () => `/api/v1/clubs/${m.clubA.id}/payments/${SOME_ID}/receipt`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
    },
    // Bookkeeping (P3.5 part A): the club manager reads the books (and
    // signs reopenings) but never keeps them; the matrix has no treasurer.
    // Its books are off: reading them is a conflict for the manager.
    "GET /api/v1/clubs/:clubId/accounting/settings": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/settings`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    "POST /api/v1/clubs/:clubId/accounting/enable": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/enable`,
      expected: CLUB_FORBIDDEN,
      body: {
        template: null,
        fiscalYear: {
          startsOn: "2026-01-01",
          endsOn: "2026-12-31",
          currency: "SEK",
          method: "cash",
        },
      },
    },
    "PATCH /api/v1/clubs/:clubId/accounting/settings": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/settings`,
      expected: CLUB_FORBIDDEN,
      body: { vatEnabled: true },
    },
    "PATCH /api/v1/clubs/:clubId/accounting/settings/locking": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/settings/locking`,
      expected: CLUB_FORBIDDEN,
      body: { lockRule: "closing" },
    },
    "GET /api/v1/clubs/:clubId/accounting/fiscal-years": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/fiscal-years`,
      expected: { ...CLUB_FORBIDDEN, manager: 409 },
    },
    "POST /api/v1/clubs/:clubId/accounting/fiscal-years": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/fiscal-years`,
      expected: CLUB_FORBIDDEN,
      body: { startsOn: "2027-01-01", endsOn: "2027-12-31", currency: "SEK", method: "cash" },
    },
    "PATCH /api/v1/clubs/:clubId/accounting/fiscal-years/:fiscalYearId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/fiscal-years/${SOME_ID}`,
      expected: CLUB_FORBIDDEN,
      body: { method: "accrual" },
    },
    "PUT /api/v1/clubs/:clubId/accounting/fiscal-years/:fiscalYearId/lock": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/fiscal-years/${SOME_ID}/lock`,
      expected: CLUB_FORBIDDEN,
      body: { through: null },
    },
    "POST /api/v1/clubs/:clubId/accounting/fiscal-years/:fiscalYearId/close": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/fiscal-years/${SOME_ID}/close`,
      expected: CLUB_FORBIDDEN,
    },
    "POST /api/v1/clubs/:clubId/accounting/fiscal-years/:fiscalYearId/reopen": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/fiscal-years/${SOME_ID}/reopen`,
      expected: CLUB_FORBIDDEN,
    },
    "POST /api/v1/clubs/:clubId/accounting/fiscal-years/:fiscalYearId/revaluation": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/fiscal-years/${SOME_ID}/revaluation`,
      expected: CLUB_FORBIDDEN,
      body: {},
    },
    "POST /api/v1/clubs/:clubId/accounting/fiscal-years/:fiscalYearId/vat-settlement": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/fiscal-years/${SOME_ID}/vat-settlement`,
      expected: CLUB_FORBIDDEN,
      body: { from: "2026-01-01", to: "2026-03-31" },
    },
    "GET /api/v1/clubs/:clubId/accounting/fiscal-years/:fiscalYearId/adoptions": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/fiscal-years/${SOME_ID}/adoptions`,
      expected: { ...CLUB_FORBIDDEN, manager: 409 },
    },
    "POST /api/v1/clubs/:clubId/accounting/fiscal-years/:fiscalYearId/adoption": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/fiscal-years/${SOME_ID}/adoption`,
      expected: CLUB_FORBIDDEN,
      body: { body: "annual_meeting", adoptedOn: "2027-03-15" },
    },
    "GET /api/v1/clubs/:clubId/accounting/fiscal-years/:fiscalYearId/reopenings": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/fiscal-years/${SOME_ID}/reopenings`,
      expected: { ...CLUB_FORBIDDEN, manager: 409 },
    },
    "POST /api/v1/clubs/:clubId/accounting/fiscal-years/:fiscalYearId/reopenings": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/fiscal-years/${SOME_ID}/reopenings`,
      expected: CLUB_FORBIDDEN,
      body: { reason: "A serious error in the books", signers: [SOME_ID] },
    },
    "GET /api/v1/clubs/:clubId/accounting/reopenings/:reopeningId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/reopenings/${SOME_ID}`,
      expected: { ...CLUB_FORBIDDEN, manager: 409 },
    },
    "POST /api/v1/clubs/:clubId/accounting/reopenings/:reopeningId/signatures": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/reopenings/${SOME_ID}/signatures`,
      expected: CLUB_FORBIDDEN,
      body: { decision: "approve" },
    },
    "POST /api/v1/clubs/:clubId/accounting/reopenings/:reopeningId/withdraw": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/reopenings/${SOME_ID}/withdraw`,
      expected: CLUB_FORBIDDEN,
    },
    "GET /api/v1/clubs/:clubId/accounting/reopening-signers": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/reopening-signers`,
      expected: CLUB_FORBIDDEN,
    },
    "GET /api/v1/clubs/:clubId/accounting/fiscal-years/:fiscalYearId/sie": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/fiscal-years/${SOME_ID}/sie`,
      expected: CLUB_FORBIDDEN,
    },
    "POST /api/v1/clubs/:clubId/accounting/sie-import": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/sie-import`,
      expected: CLUB_FORBIDDEN,
      body: { fiscalYearId: SOME_ID, content: "I0ZMQUdHQSAw" },
    },
    "GET /api/v1/clubs/:clubId/accounting/objects": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/objects`,
      expected: { ...CLUB_FORBIDDEN, manager: 409 },
    },
    "POST /api/v1/clubs/:clubId/accounting/objects": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/objects`,
      expected: CLUB_FORBIDDEN,
      body: { dimension: "project", code: "M", name: "Matrix" },
    },
    "POST /api/v1/clubs/:clubId/accounting/group-cost-centres": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/group-cost-centres`,
      expected: CLUB_FORBIDDEN,
      body: { groupIds: [SOME_ID] },
    },
    "PATCH /api/v1/clubs/:clubId/accounting/objects/:objectId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/objects/${SOME_ID}`,
      expected: CLUB_FORBIDDEN,
      body: { name: "Matrix" },
    },
    "GET /api/v1/clubs/:clubId/accounting/reports/journal": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/reports/journal?fiscalYearId=${SOME_ID}`,
      expected: { ...CLUB_FORBIDDEN, manager: 409 },
    },
    "GET /api/v1/clubs/:clubId/accounting/reports/ledger": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/accounting/reports/ledger?fiscalYearId=${SOME_ID}&accountId=${SOME_ID}`,
      expected: { ...CLUB_FORBIDDEN, manager: 409 },
    },
    "GET /api/v1/clubs/:clubId/accounting/reports/trial-balance": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/accounting/reports/trial-balance?fiscalYearId=${SOME_ID}`,
      expected: { ...CLUB_FORBIDDEN, manager: 409 },
    },
    "GET /api/v1/clubs/:clubId/accounting/reports/income-statement": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/accounting/reports/income-statement?fiscalYearId=${SOME_ID}`,
      expected: { ...CLUB_FORBIDDEN, manager: 409 },
    },
    "GET /api/v1/clubs/:clubId/accounting/reports/balance-sheet": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/accounting/reports/balance-sheet?fiscalYearId=${SOME_ID}`,
      expected: { ...CLUB_FORBIDDEN, manager: 409 },
    },
    "GET /api/v1/clubs/:clubId/accounting/reports/vat": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/reports/vat?fiscalYearId=${SOME_ID}`,
      expected: { ...CLUB_FORBIDDEN, manager: 409 },
    },
    "GET /api/v1/clubs/:clubId/accounting/reports/export": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/accounting/reports/export?fiscalYearId=${SOME_ID}&report=trial-balance`,
      expected: { ...CLUB_FORBIDDEN, manager: 409 },
    },
    "GET /api/v1/clubs/:clubId/accounting/accounts": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/accounts`,
      expected: { ...CLUB_FORBIDDEN, manager: 409 },
    },
    "POST /api/v1/clubs/:clubId/accounting/accounts": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/accounts`,
      expected: CLUB_FORBIDDEN,
      body: { number: "3999", name: "Matrix", kind: "income" },
    },
    "PATCH /api/v1/clubs/:clubId/accounting/accounts/:accountId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/accounts/${SOME_ID}`,
      expected: CLUB_FORBIDDEN,
      body: { name: "Matrix" },
    },
    "DELETE /api/v1/clubs/:clubId/accounting/accounts/:accountId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/accounts/${SOME_ID}`,
      expected: CLUB_FORBIDDEN,
    },
    "GET /api/v1/clubs/:clubId/accounting/fiscal-years/:fiscalYearId/series": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/fiscal-years/${SOME_ID}/series`,
      expected: { ...CLUB_FORBIDDEN, manager: 409 },
    },
    "POST /api/v1/clubs/:clubId/accounting/fiscal-years/:fiscalYearId/series": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/fiscal-years/${SOME_ID}/series`,
      expected: CLUB_FORBIDDEN,
      body: { code: "M", name: "Matrix" },
    },
    "PATCH /api/v1/clubs/:clubId/accounting/series/:seriesId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/series/${SOME_ID}`,
      expected: CLUB_FORBIDDEN,
      body: { name: "Matrix" },
    },
    "GET /api/v1/clubs/:clubId/accounting/vouchers": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/vouchers?fiscalYearId=${SOME_ID}`,
      expected: { ...CLUB_FORBIDDEN, manager: 409 },
    },
    "GET /api/v1/clubs/:clubId/accounting/vouchers/:voucherId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/vouchers/${SOME_ID}`,
      expected: { ...CLUB_FORBIDDEN, manager: 409 },
    },
    "POST /api/v1/clubs/:clubId/accounting/vouchers": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/vouchers`,
      expected: CLUB_FORBIDDEN,
      body: {
        seriesId: SOME_ID,
        date: "2026-01-01",
        text: "Matrix",
        lines: [{ accountId: SOME_ID, debitMinor: 1 }],
      },
    },
    "PUT /api/v1/clubs/:clubId/accounting/vouchers/:voucherId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/vouchers/${SOME_ID}`,
      expected: CLUB_FORBIDDEN,
      body: {
        seriesId: SOME_ID,
        date: "2026-01-01",
        text: "Matrix",
        lines: [{ accountId: SOME_ID, debitMinor: 1 }],
      },
    },
    "DELETE /api/v1/clubs/:clubId/accounting/vouchers/:voucherId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/vouchers/${SOME_ID}`,
      expected: CLUB_FORBIDDEN,
    },
    "POST /api/v1/clubs/:clubId/accounting/vouchers/:voucherId/post": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/vouchers/${SOME_ID}/post`,
      expected: CLUB_FORBIDDEN,
    },
    "POST /api/v1/clubs/:clubId/accounting/vouchers/:voucherId/reverse": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/vouchers/${SOME_ID}/reverse`,
      expected: CLUB_FORBIDDEN,
      body: {},
    },
    "POST /api/v1/clubs/:clubId/accounting/vouchers/:voucherId/attachments": {
      url: () => `/api/v1/clubs/${m.clubA.id}/accounting/vouchers/${SOME_ID}/attachments`,
      expected: CLUB_FORBIDDEN,
      body: { documentId: SOME_ID },
    },
    "DELETE /api/v1/clubs/:clubId/accounting/vouchers/:voucherId/attachments/:documentId": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/accounting/vouchers/${SOME_ID}/attachments/${SOME_ID}`,
      expected: CLUB_FORBIDDEN,
    },
    // Member payments (P3.6 part A): the club's payments for those who read
    // them (the matrix's manager; it has no treasurer, so refunds are
    // forbidden to all), an event's fees for its organisers. Requests and
    // payments the matrix does not have are 404 for everyone.
    "GET /api/v1/me/payments": { url: () => "/api/v1/me/payments", expected: ALL_OK },
    "GET /api/v1/clubs/:clubId/payment-requests/:requestId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/payment-requests/${SOME_ID}`,
      expected: { ...ALL_NOT_FOUND },
    },
    "POST /api/v1/clubs/:clubId/payment-requests/:requestId/payments": {
      url: () => `/api/v1/clubs/${m.clubA.id}/payment-requests/${SOME_ID}/payments`,
      expected: { ...ALL_NOT_FOUND },
      body: { method: "fake" },
    },
    "POST /api/v1/clubs/:clubId/payments/:paymentId/refresh": {
      url: () => `/api/v1/clubs/${m.clubA.id}/payments/${SOME_ID}/refresh`,
      expected: { ...ALL_NOT_FOUND },
      body: {},
    },
    "GET /api/v1/clubs/:clubId/payments": {
      url: () => `/api/v1/clubs/${m.clubA.id}/payments`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    "GET /api/v1/clubs/:clubId/payments/:paymentId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/payments/${SOME_ID}`,
      expected: { ...ALL_NOT_FOUND },
    },
    "POST /api/v1/clubs/:clubId/payments/:paymentId/refunds": {
      url: () => `/api/v1/clubs/${m.clubA.id}/payments/${SOME_ID}/refunds`,
      expected: CLUB_FORBIDDEN,
      body: { amountMinor: 100, reason: "Matrix" },
    },
    "POST /api/v1/clubs/:clubId/payments/:paymentId/settle": {
      url: () => `/api/v1/clubs/${m.clubA.id}/payments/${SOME_ID}/settle`,
      expected: CLUB_FORBIDDEN,
      body: { outcome: "not_paid" },
    },
    "POST /api/v1/clubs/:clubId/payments/:paymentId/refunds/:refundId/settle": {
      url: () => `/api/v1/clubs/${m.clubA.id}/payments/${SOME_ID}/refunds/${SOME_ID}/settle`,
      expected: CLUB_FORBIDDEN,
      body: { outcome: "not_refunded" },
    },
    "GET /api/v1/clubs/:clubId/events/:eventId/payments": {
      url: () => `/api/v1/clubs/${m.clubA.id}/events/${m.eventId}/payments`,
      expected: { ...TEAM_MANAGERS(200), registrar: 200 },
    },
    // Member fees (P3.7 part A): the club's fees are read by the club
    // manager and the registrar; the matrix has no treasurer, so managing
    // them is forbidden to all. A child's payer is chosen by their parent
    // (a guardian who acts for them); to anyone else the child's payer does
    // not exist. Invoices the matrix does not have are
    // 404 for everyone; a group's paid/unpaid list is for its head coach
    // (group.fees.read) once the club turns it on: off here, so 403.
    "GET /api/v1/clubs/:clubId/fee-settings": {
      url: () => `/api/v1/clubs/${m.clubA.id}/fee-settings`,
      expected: ADMINS(200),
    },
    "PUT /api/v1/clubs/:clubId/fee-settings": {
      url: () => `/api/v1/clubs/${m.clubA.id}/fee-settings`,
      expected: CLUB_FORBIDDEN,
      body: { bankAccount: null, reminderFeeMinor: null, terms: null },
    },
    "GET /api/v1/clubs/:clubId/fee-plans": {
      url: () => `/api/v1/clubs/${m.clubA.id}/fee-plans`,
      expected: ADMINS(200),
    },
    "POST /api/v1/clubs/:clubId/fee-plans": {
      url: () => `/api/v1/clubs/${m.clubA.id}/fee-plans`,
      expected: CLUB_FORBIDDEN,
      body: {
        name: "Matrix",
        kind: "membership",
        targets: { membershipTypes: ["active"] },
        period: { kind: "calendar_year" },
        amountMinor: 30000,
      },
    },
    "PATCH /api/v1/clubs/:clubId/fee-plans/:planId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/fee-plans/${SOME_ID}`,
      expected: CLUB_FORBIDDEN,
      body: { name: "Matrix 2" },
    },
    "GET /api/v1/clubs/:clubId/fee-exemptions": {
      url: () => `/api/v1/clubs/${m.clubA.id}/fee-exemptions`,
      expected: CLUB_FORBIDDEN,
    },
    "POST /api/v1/clubs/:clubId/fee-exemptions": {
      url: () => `/api/v1/clubs/${m.clubA.id}/fee-exemptions`,
      expected: CLUB_FORBIDDEN,
      body: { personId: SOME_ID, planId: SOME_ID, reason: "Matrix" },
    },
    "DELETE /api/v1/clubs/:clubId/fee-exemptions/:exemptionId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/fee-exemptions/${SOME_ID}`,
      expected: CLUB_FORBIDDEN,
    },
    "GET /api/v1/people/:personId/fee-payer": {
      url: () => `/api/v1/people/${m.child.id}/fee-payer?clubId=${m.clubA.id}`,
      expected: { ...ALL_NOT_FOUND, parent: 200 },
    },
    "PUT /api/v1/people/:personId/fee-payer": {
      url: () => `/api/v1/people/${m.child.id}/fee-payer?clubId=${m.clubA.id}`,
      expected: { ...ALL_NOT_FOUND, parent: 200 },
      body: () => ({ payerPersonId: m.parent.id }),
    },
    "POST /api/v1/clubs/:clubId/invoice-runs": {
      url: () => `/api/v1/clubs/${m.clubA.id}/invoice-runs`,
      expected: CLUB_FORBIDDEN,
      body: { name: "Matrix", planIds: [SOME_ID], onDate: "2026-01-15" },
    },
    "GET /api/v1/clubs/:clubId/invoice-runs": {
      url: () => `/api/v1/clubs/${m.clubA.id}/invoice-runs`,
      expected: ADMINS(200),
    },
    // Fee runs in a job and the CSV (P3.10): nobody in the matrix may send
    // invoices; the administrators read them and the file.
    "POST /api/v1/clubs/:clubId/invoice-runs/previews": {
      url: () => `/api/v1/clubs/${m.clubA.id}/invoice-runs/previews`,
      expected: CLUB_FORBIDDEN,
      body: { name: "Matrix", planIds: [SOME_ID], onDate: "2026-01-15" },
    },
    "GET /api/v1/clubs/:clubId/invoice-runs/:runId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/invoice-runs/${SOME_ID}`,
      expected: ADMINS(404),
    },
    "GET /api/v1/clubs/:clubId/invoice-runs/:runId/drafts": {
      url: () => `/api/v1/clubs/${m.clubA.id}/invoice-runs/${SOME_ID}/drafts`,
      expected: ADMINS(404),
    },
    "POST /api/v1/clubs/:clubId/invoice-runs/:runId/confirmation": {
      url: () => `/api/v1/clubs/${m.clubA.id}/invoice-runs/${SOME_ID}/confirmation`,
      expected: CLUB_FORBIDDEN,
      body: {},
    },
    "DELETE /api/v1/clubs/:clubId/invoice-runs/:runId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/invoice-runs/${SOME_ID}`,
      expected: CLUB_FORBIDDEN,
    },
    "GET /api/v1/clubs/:clubId/fees/export": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/fees/export?from=2026-01-01&to=2026-12-31&kind=invoices`,
      expected: ADMINS(200),
    },
    "GET /api/v1/clubs/:clubId/fee-invoices": {
      url: () => `/api/v1/clubs/${m.clubA.id}/fee-invoices`,
      expected: ADMINS(200),
    },
    "GET /api/v1/clubs/:clubId/fee-invoices/:invoiceId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/fee-invoices/${SOME_ID}`,
      expected: { ...ALL_NOT_FOUND },
    },
    "POST /api/v1/clubs/:clubId/fee-invoices/:invoiceId/payments": {
      url: () => `/api/v1/clubs/${m.clubA.id}/fee-invoices/${SOME_ID}/payments`,
      expected: CLUB_FORBIDDEN,
      body: { amountMinor: 100, paidOn: "2026-01-15" },
    },
    "POST /api/v1/clubs/:clubId/fee-invoices/:invoiceId/credit-notes": {
      url: () => `/api/v1/clubs/${m.clubA.id}/fee-invoices/${SOME_ID}/credit-notes`,
      expected: CLUB_FORBIDDEN,
      body: { reason: "Matrix" },
    },
    "POST /api/v1/clubs/:clubId/invoice-reminders": {
      url: () => `/api/v1/clubs/${m.clubA.id}/invoice-reminders`,
      expected: CLUB_FORBIDDEN,
      body: { send: false },
    },
    "GET /api/v1/clubs/:clubId/fee-invoices/:invoiceId/pdf": {
      url: () => `/api/v1/clubs/${m.clubA.id}/fee-invoices/${SOME_ID}/pdf`,
      expected: { ...ALL_NOT_FOUND },
    },
    "GET /api/v1/clubs/:clubId/fee-invoices/:invoiceId/reminders/:reminderId/pdf": {
      url: () => `/api/v1/clubs/${m.clubA.id}/fee-invoices/${SOME_ID}/reminders/${SOME_ID}/pdf`,
      expected: { ...ALL_NOT_FOUND },
    },
    "GET /api/v1/clubs/:clubId/groups/:groupId/fees": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/fees`,
      expected: CLUB_FORBIDDEN,
    },
    "GET /api/v1/clubs/:clubId/fees/summary": {
      url: () => `/api/v1/clubs/${m.clubA.id}/fees/summary`,
      expected: ADMINS(200),
    },
    "GET /api/v1/me/fees": { url: () => "/api/v1/me/fees", expected: ALL_OK },
    // Team cash desks (P3.8): team T's desk is read by its head coach (the
    // coach); the matrix has no team manager or treasurer, so keeping it is
    // forbidden to the coach and the desk does not exist for anyone else.
    // It shares its summary: the team's member and the child's parent read
    // it (not the relative). The club's pages are the treasurer's: 403 for
    // insiders. Contributions and receipts the desk does not have are 404.
    "GET /api/v1/clubs/:clubId/cash-desks": {
      url: () => `/api/v1/clubs/${m.clubA.id}/cash-desks`,
      expected: CLUB_FORBIDDEN,
    },
    "POST /api/v1/clubs/:clubId/cash-desks": {
      url: () => `/api/v1/clubs/${m.clubA.id}/cash-desks`,
      expected: CLUB_FORBIDDEN,
      body: () => ({ groupId: m.otherTeam.id, holding: "club_account" }),
    },
    "PATCH /api/v1/clubs/:clubId/cash-desks/:deskId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/cash-desks/${cashDeskId}`,
      expected: CLUB_FORBIDDEN,
      body: { sharesSummary: true },
    },
    "POST /api/v1/clubs/:clubId/cash-desk-transfers": {
      url: () => `/api/v1/clubs/${m.clubA.id}/cash-desk-transfers`,
      expected: CLUB_FORBIDDEN,
      body: () => ({
        fromDeskId: null,
        toDeskId: cashDeskId,
        amountMinor: 100,
        date: "2026-01-15",
        text: "Matrix",
      }),
    },
    "POST /api/v1/clubs/:clubId/cash-desks/:deskId/reconciliations": {
      url: () => `/api/v1/clubs/${m.clubA.id}/cash-desks/${cashDeskId}/reconciliations`,
      expected: CLUB_FORBIDDEN,
      body: { throughDate: "2026-01-31", statementMinor: 0 },
    },
    "GET /api/v1/clubs/:clubId/cash-desks/:deskId/reconciliations": {
      url: () => `/api/v1/clubs/${m.clubA.id}/cash-desks/${cashDeskId}/reconciliations`,
      expected: CLUB_FORBIDDEN,
    },
    "GET /api/v1/clubs/:clubId/cash-desks/export": {
      url: () => `/api/v1/clubs/${m.clubA.id}/cash-desks/export?from=2026-01-01&to=2026-01-31`,
      expected: CLUB_FORBIDDEN,
    },
    "GET /api/v1/clubs/:clubId/cash-desk-categories": {
      url: () => `/api/v1/clubs/${m.clubA.id}/cash-desk-categories`,
      expected: CLUB_FORBIDDEN,
    },
    "POST /api/v1/clubs/:clubId/cash-desk-categories": {
      url: () => `/api/v1/clubs/${m.clubA.id}/cash-desk-categories`,
      expected: CLUB_FORBIDDEN,
      body: { kind: "cost", names: { sv: "Matris", en: "Matrix", nb: "Matrise" } },
    },
    "PATCH /api/v1/clubs/:clubId/cash-desk-categories/:categoryId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/cash-desk-categories/${SOME_ID}`,
      expected: CLUB_FORBIDDEN,
      body: { active: false },
    },
    // Club budgets (P3.10): the club's are the treasurer's (and the board's
    // and the auditors' to read): 403 for insiders. Team T's follow its cash
    // desk: its head coach reads them, only its keepers fill in the lines.
    "GET /api/v1/clubs/:clubId/budgets": {
      url: () => `/api/v1/clubs/${m.clubA.id}/budgets`,
      expected: CLUB_FORBIDDEN,
    },
    "POST /api/v1/clubs/:clubId/budgets": {
      url: () => `/api/v1/clubs/${m.clubA.id}/budgets`,
      expected: CLUB_FORBIDDEN,
      body: {},
    },
    "GET /api/v1/clubs/:clubId/budgets/:budgetId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/budgets/${SOME_ID}`,
      expected: CLUB_FORBIDDEN,
    },
    "PATCH /api/v1/clubs/:clubId/budgets/:budgetId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/budgets/${SOME_ID}`,
      expected: CLUB_FORBIDDEN,
      body: { name: "Matrix" },
    },
    "GET /api/v1/clubs/:clubId/budgets/:budgetId/versions": {
      url: () => `/api/v1/clubs/${m.clubA.id}/budgets/${SOME_ID}/versions`,
      expected: CLUB_FORBIDDEN,
    },
    "POST /api/v1/clubs/:clubId/budgets/:budgetId/versions": {
      url: () => `/api/v1/clubs/${m.clubA.id}/budgets/${SOME_ID}/versions`,
      expected: CLUB_FORBIDDEN,
      body: {},
    },
    "DELETE /api/v1/clubs/:clubId/budget-versions/:versionId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/budget-versions/${SOME_ID}`,
      expected: CLUB_FORBIDDEN,
    },
    "POST /api/v1/clubs/:clubId/budget-versions/:versionId/proposal": {
      url: () => `/api/v1/clubs/${m.clubA.id}/budget-versions/${SOME_ID}/proposal`,
      expected: CLUB_FORBIDDEN,
      body: {},
    },
    "POST /api/v1/clubs/:clubId/budget-versions/:versionId/adoption": {
      url: () => `/api/v1/clubs/${m.clubA.id}/budget-versions/${SOME_ID}/adoption`,
      expected: CLUB_FORBIDDEN,
      body: { adoptedOn: "2026-01-15" },
    },
    "GET /api/v1/clubs/:clubId/budget-versions/:versionId/sheet": {
      url: () => `/api/v1/clubs/${m.clubA.id}/budget-versions/${SOME_ID}/sheet`,
      expected: CLUB_FORBIDDEN,
    },
    "GET /api/v1/clubs/:clubId/budget-versions/:versionId/lines": {
      url: () => `/api/v1/clubs/${m.clubA.id}/budget-versions/${SOME_ID}/lines`,
      expected: CLUB_FORBIDDEN,
    },
    "PUT /api/v1/clubs/:clubId/budget-versions/:versionId/lines": {
      url: () => `/api/v1/clubs/${m.clubA.id}/budget-versions/${SOME_ID}/lines`,
      expected: CLUB_FORBIDDEN,
      body: { lines: [{ accountId: SOME_ID, amountMinor: 100 }] },
    },
    "PUT /api/v1/clubs/:clubId/budget-versions/:versionId/group-lock": {
      url: () => `/api/v1/clubs/${m.clubA.id}/budget-versions/${SOME_ID}/group-lock`,
      expected: CLUB_FORBIDDEN,
      body: { groupId: SOME_ID, locked: true },
    },
    "GET /api/v1/clubs/:clubId/budget-versions/:versionId/follow-up": {
      url: () => `/api/v1/clubs/${m.clubA.id}/budget-versions/${SOME_ID}/follow-up`,
      expected: CLUB_FORBIDDEN,
    },
    "GET /api/v1/clubs/:clubId/budget-versions/:versionId/papers": {
      url: () => `/api/v1/clubs/${m.clubA.id}/budget-versions/${SOME_ID}/papers`,
      expected: CLUB_FORBIDDEN,
    },
    "POST /api/v1/clubs/:clubId/budget-versions/:versionId/papers": {
      url: () => `/api/v1/clubs/${m.clubA.id}/budget-versions/${SOME_ID}/papers`,
      expected: CLUB_FORBIDDEN,
      body: { meeting: { kind: "event", id: SOME_ID }, kinds: ["proposal"] },
    },
    "GET /api/v1/clubs/:clubId/budget-categories": {
      url: () => `/api/v1/clubs/${m.clubA.id}/budget-categories`,
      expected: CLUB_FORBIDDEN,
    },
    "POST /api/v1/clubs/:clubId/budget-categories": {
      url: () => `/api/v1/clubs/${m.clubA.id}/budget-categories`,
      expected: CLUB_FORBIDDEN,
      body: { kind: "cost", names: { sv: "M", en: "M", nb: "M" } },
    },
    "PATCH /api/v1/clubs/:clubId/budget-categories/:categoryId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/budget-categories/${SOME_ID}`,
      expected: CLUB_FORBIDDEN,
      body: { active: false },
    },
    "GET /api/v1/clubs/:clubId/budget-settings": {
      url: () => `/api/v1/clubs/${m.clubA.id}/budget-settings`,
      expected: CLUB_FORBIDDEN,
    },
    "PATCH /api/v1/clubs/:clubId/budget-settings": {
      url: () => `/api/v1/clubs/${m.clubA.id}/budget-settings`,
      expected: CLUB_FORBIDDEN,
      body: { adoptingBody: "board" },
    },
    "GET /api/v1/groups/:groupId/budget": {
      url: () => `/api/v1/groups/${m.team.id}/budget`,
      expected: { ...CLUB_FORBIDDEN, coach: 200 },
    },
    "GET /api/v1/groups/:groupId/budget-versions/:versionId/lines": {
      url: () => `/api/v1/groups/${m.team.id}/budget-versions/${SOME_ID}/lines`,
      expected: CLUB_FORBIDDEN,
    },
    "PUT /api/v1/groups/:groupId/budget-versions/:versionId/lines": {
      url: () => `/api/v1/groups/${m.team.id}/budget-versions/${SOME_ID}/lines`,
      expected: CLUB_FORBIDDEN,
      body: { lines: [{ accountId: SOME_ID, amountMinor: 100 }] },
    },
    // Activity profiles (P3.23, ADR 0073): the club reads them, club managers
    // change them; a group's own is for those who change the group. The
    // changes are to what holds already.
    "GET /api/v1/clubs/:clubId/activity-profiles": {
      url: () => `/api/v1/clubs/${m.clubA.id}/activity-profiles`,
      expected: INSIDERS,
    },
    "POST /api/v1/clubs/:clubId/activity-profiles": {
      url: () => `/api/v1/clubs/${m.clubA.id}/activity-profiles`,
      expected: { ...CLUB_FORBIDDEN, manager: 201 },
      body: {
        content: {
          family: "general",
          name: "Matrix",
          words: { member: null, leader: null, part: null },
          kinds: [],
          fields: [],
          tools: [],
        },
      },
    },
    "PATCH /api/v1/clubs/:clubId/activity-profiles/:profileId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/activity-profiles/${uuidv7()}`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
      body: { archived: true },
    },
    "PUT /api/v1/clubs/:clubId/activity-profiles/default": {
      url: () => `/api/v1/clubs/${m.clubA.id}/activity-profiles/default`,
      expected: { ...CLUB_FORBIDDEN, manager: 204 },
      body: { profile: null },
    },
    "PUT /api/v1/clubs/:clubId/tools/:tool": {
      url: () => `/api/v1/clubs/${m.clubA.id}/tools/notes`,
      expected: { ...CLUB_FORBIDDEN, manager: 204 },
      body: { profile: null, enabled: null },
    },
    "GET /api/v1/groups/:groupId/profile": {
      url: () => `/api/v1/groups/${m.team.id}/profile`,
      expected: INSIDERS,
    },
    "PUT /api/v1/groups/:groupId/profile": {
      url: () => `/api/v1/groups/${m.team.id}/profile`,
      expected: { ...CLUB_FORBIDDEN, manager: 200, owner: 200 },
      body: { profile: null },
    },
    "GET /api/v1/groups/:groupId/parts": {
      url: () => `/api/v1/groups/${m.team.id}/parts`,
      expected: ROSTER,
    },
    "PUT /api/v1/groups/:groupId/parts": {
      url: () => `/api/v1/groups/${m.team.id}/parts`,
      expected: { ...CLUB_FORBIDDEN, manager: 200, owner: 200 },
      body: { parts: [] },
    },
    "PUT /api/v1/groups/:groupId/memberships/:membershipId/fields": {
      url: () => `/api/v1/groups/${m.team.id}/memberships/${m.memberMembershipId}/fields`,
      expected: { ...CLUB_FORBIDDEN, manager: 200, owner: 200 },
      body: { fields: {} },
    },
    // Repertoire (P3.23 part B): read as the activities, changed by those who
    // plan them. The team's profile offers none, so those allowed get 409.
    "GET /api/v1/groups/:groupId/works": {
      url: () => `/api/v1/groups/${m.team.id}/works`,
      expected: INSIDERS,
    },
    "POST /api/v1/groups/:groupId/works": {
      url: () => `/api/v1/groups/${m.team.id}/works`,
      expected: TEAM_MANAGERS(409),
      body: { title: "Matrix" },
    },
    "PATCH /api/v1/groups/:groupId/works/:workId": {
      url: () => `/api/v1/groups/${m.team.id}/works/${uuidv7()}`,
      expected: TEAM_MANAGERS(409),
      body: { title: "Matrix" },
    },
    "DELETE /api/v1/groups/:groupId/works/:workId": {
      url: () => `/api/v1/groups/${m.team.id}/works/${uuidv7()}`,
      expected: TEAM_MANAGERS(404),
    },
    "GET /api/v1/activities/:activityId/works": {
      url: () => `/api/v1/activities/${m.activityId}/works`,
      expected: INSIDERS,
    },
    "PUT /api/v1/activities/:activityId/works": {
      url: () => `/api/v1/activities/${m.activityId}/works`,
      expected: TEAM_MANAGERS(409),
      body: { items: [] },
    },
    // Facility booking (P3.15, ADR 0079): everyone in the club sees places
    // and times; a group's planners ask; those who decide decide, and a
    // coach never does. The bodies give those allowed 400 (the setup) or 409
    // (a past date, a request that is withdrawn).
    "GET /api/v1/clubs/:clubId/locations/:locationId/booking-setup": {
      url: () => `/api/v1/clubs/${m.clubA.id}/locations/${m.locationId}/booking-setup`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    "PUT /api/v1/clubs/:clubId/locations/:locationId/booking-setup": {
      url: () => `/api/v1/clubs/${m.clubA.id}/locations/${m.locationId}/booking-setup`,
      expected: { ...CLUB_FORBIDDEN, manager: 400 },
      body: {},
    },
    "GET /api/v1/clubs/:clubId/booking-places": {
      url: () => `/api/v1/clubs/${m.clubA.id}/booking-places`,
      expected: INSIDERS,
    },
    "GET /api/v1/clubs/:clubId/booking-places/:placeId/calendar": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/booking-places/${bookingPlaceId}/calendar?from=2030-05-01&to=2030-05-07`,
      expected: INSIDERS,
    },
    "POST /api/v1/clubs/:clubId/booking-checks": {
      url: () => `/api/v1/clubs/${m.clubA.id}/booking-checks`,
      expected: INSIDERS,
      body: () => BOOKING_TIME("2030-05-01"),
    },
    "POST /api/v1/groups/:groupId/booking-requests": {
      url: () => `/api/v1/groups/${m.team.id}/booking-requests`,
      expected: TEAM_MANAGERS(409),
      body: () => ({ ...BOOKING_TIME("2020-05-01"), purpose: "training" }),
    },
    "GET /api/v1/groups/:groupId/booking-requests": {
      url: () => `/api/v1/groups/${m.team.id}/booking-requests`,
      expected: TEAM_MANAGERS(200),
    },
    "POST /api/v1/clubs/:clubId/booking-requests": {
      url: () => `/api/v1/clubs/${m.clubA.id}/booking-requests`,
      expected: {
        ...CLUB_FORBIDDEN,
        manager: 409,
        registrar: 409,
        owner: 409,
        coach: 409,
        member: 409,
      },
      body: () => ({ ...BOOKING_TIME("2020-05-01"), renter: "me", purpose: "party" }),
    },
    "GET /api/v1/clubs/:clubId/booking-requests": {
      url: () => `/api/v1/clubs/${m.clubA.id}/booking-requests`,
      expected: ADMINS(200),
    },
    "GET /api/v1/booking-requests/:bookingRequestId": {
      url: () => `/api/v1/booking-requests/${bookingRequestId}`,
      expected: { ...ALL_NOT_FOUND, manager: 200, registrar: 200, owner: 200, coach: 200 },
    },
    "POST /api/v1/booking-requests/:bookingRequestId/decision": {
      url: () => `/api/v1/booking-requests/${bookingRequestId}/decision`,
      expected: { ...ALL_NOT_FOUND, manager: 409, registrar: 403, owner: 403, coach: 403 },
      body: { decision: "approve" },
    },
    "POST /api/v1/booking-requests/:bookingRequestId/cancellation": {
      url: () => `/api/v1/booking-requests/${bookingRequestId}/cancellation`,
      expected: { ...ALL_NOT_FOUND, manager: 409, registrar: 403, owner: 409, coach: 409 },
      body: {},
    },
    "POST /api/v1/bookings/:bookingId/cancellation": {
      url: () => `/api/v1/bookings/${bookingId}/cancellation`,
      expected: { ...ALL_NOT_FOUND, manager: 409, registrar: 403, owner: 409, coach: 409 },
      body: {},
    },
    // The training library (P3.13): those who plan a group's activities. The
    // item does not exist here; whose items one reads is in the module's test.
    "GET /api/v1/clubs/:clubId/training-items": {
      url: () => `/api/v1/clubs/${m.clubA.id}/training-items`,
      expected: TEAM_MANAGERS(200),
    },
    "POST /api/v1/clubs/:clubId/training-items": {
      url: () => `/api/v1/clubs/${m.clubA.id}/training-items`,
      expected: TEAM_MANAGERS(201),
      body: { kind: "exercise", title: "Matrix", language: "sv" },
    },
    "GET /api/v1/clubs/:clubId/training-items/:itemId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/training-items/${uuidv7()}`,
      expected: TEAM_MANAGERS(404),
    },
    "PUT /api/v1/clubs/:clubId/training-items/:itemId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/training-items/${uuidv7()}`,
      expected: TEAM_MANAGERS(404),
      body: { ifVersion: uuidv7(), title: "Matrix", language: "sv" },
    },
    "PATCH /api/v1/clubs/:clubId/training-items/:itemId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/training-items/${uuidv7()}`,
      expected: TEAM_MANAGERS(404),
      body: { status: "club" },
    },
    "DELETE /api/v1/clubs/:clubId/training-items/:itemId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/training-items/${uuidv7()}`,
      expected: TEAM_MANAGERS(404),
    },
    "POST /api/v1/clubs/:clubId/training-items/:itemId/copies": {
      url: () => `/api/v1/clubs/${m.clubA.id}/training-items/${uuidv7()}/copies`,
      expected: TEAM_MANAGERS(404),
      body: {},
    },
    // Sharing outside the club (part C); what is shared is read by everyone signed in.
    "POST /api/v1/clubs/:clubId/training-items/from-shared": {
      url: () => `/api/v1/clubs/${m.clubA.id}/training-items/from-shared`,
      expected: TEAM_MANAGERS(404),
      body: { sharedVersionId: uuidv7() },
    },
    "POST /api/v1/clubs/:clubId/training-items/:itemId/publication": {
      url: () => `/api/v1/clubs/${m.clubA.id}/training-items/${uuidv7()}/publication`,
      // Club managers and head coaches; owning a group does not give it.
      expected: { ...TEAM_MANAGERS(404), owner: 403 },
      body: {
        ifVersion: uuidv7(),
        reach: "clubs",
        licence: "cc-by-4.0",
        confirmRights: true,
        confirmNoNames: true,
      },
    },
    "DELETE /api/v1/clubs/:clubId/training-items/:itemId/publication": {
      url: () => `/api/v1/clubs/${m.clubA.id}/training-items/${uuidv7()}/publication`,
      expected: { ...TEAM_MANAGERS(404), owner: 403 },
    },
    "GET /api/v1/activities/:activityId/training-plans": {
      url: () => `/api/v1/activities/${m.activityId}/training-plans`,
      expected: TEAM_MANAGERS(200),
    },
    "PUT /api/v1/activities/:activityId/training-plans": {
      url: () => `/api/v1/activities/${m.activityId}/training-plans`,
      expected: TEAM_MANAGERS(200),
      body: { items: null },
    },
    "GET /api/v1/activity-series/:seriesId/training-plans": {
      url: () => `/api/v1/activity-series/${m.seriesId}/training-plans`,
      expected: TEAM_MANAGERS(200),
    },
    "PUT /api/v1/activity-series/:seriesId/training-plans": {
      url: () => `/api/v1/activity-series/${m.seriesId}/training-plans`,
      expected: TEAM_MANAGERS(200),
      body: () => ({ fromDate: matrixDay(10), items: null }),
    },
    "POST /api/v1/clubs/:clubId/training-pictures": {
      url: () => `/api/v1/clubs/${m.clubA.id}/training-pictures`,
      expected: TEAM_MANAGERS(201),
      body: { contentType: "image/png", size: 10 },
    },
    "POST /api/v1/clubs/:clubId/training-pictures/:pictureId/uploaded": {
      url: () => `/api/v1/clubs/${m.clubA.id}/training-pictures/${uuidv7()}/uploaded`,
      expected: TEAM_MANAGERS(404),
    },
    // Badges (P3.23 part C): the list for the club, who has which for the
    // group's leaders and owners, one person's for them and the family.
    "GET /api/v1/clubs/:clubId/badges": {
      url: () => `/api/v1/clubs/${m.clubA.id}/badges`,
      expected: INSIDERS,
    },
    "POST /api/v1/clubs/:clubId/badges": {
      url: () => `/api/v1/clubs/${m.clubA.id}/badges`,
      expected: { ...CLUB_FORBIDDEN, manager: 201 },
      body: () => ({ name: `Matrix ${uuidv7()}` }),
    },
    "PATCH /api/v1/clubs/:clubId/badges/:badgeId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/badges/${uuidv7()}`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
      body: { name: "Matrix" },
    },
    "GET /api/v1/groups/:groupId/badge-awards": {
      url: () => `/api/v1/groups/${m.team.id}/badge-awards`,
      expected: { ...CLUB_FORBIDDEN, owner: 200, coach: 200 },
    },
    "POST /api/v1/groups/:groupId/badge-awards": {
      url: () => `/api/v1/groups/${m.team.id}/badge-awards`,
      expected: { ...CLUB_FORBIDDEN, owner: 409, coach: 409 },
      body: { badgeId: uuidv7(), personIds: [uuidv7()], awardedOn: "2026-01-01" },
    },
    "DELETE /api/v1/groups/:groupId/badge-awards/:awardId": {
      url: () => `/api/v1/groups/${m.team.id}/badge-awards/${uuidv7()}`,
      expected: { ...CLUB_FORBIDDEN, owner: 404, coach: 404 },
    },
    "GET /api/v1/people/:personId/badges": {
      url: () => `/api/v1/people/${m.child.id}/badges?clubId=${m.clubA.id}`,
      expected: { ...ALL_NOT_FOUND, owner: 200, coach: 200, parent: 200 },
    },
    // The club's own look (P3.32, ADR 0092).
    "GET /api/v1/clubs/:clubId/look": {
      url: () => `/api/v1/clubs/${m.clubA.id}/look`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    "PUT /api/v1/clubs/:clubId/look": {
      url: () => `/api/v1/clubs/${m.clubA.id}/look`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
      body: { variant: "water" },
    },
    "DELETE /api/v1/clubs/:clubId/look": {
      url: () => `/api/v1/clubs/${m.clubA.id}/look`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    "POST /api/v1/clubs/:clubId/look/logo/uploads": {
      url: () => `/api/v1/clubs/${m.clubA.id}/look/logo/uploads`,
      expected: { ...CLUB_FORBIDDEN, manager: 400 },
      body: { contentType: "text/html", size: 1 },
    },
    "POST /api/v1/clubs/:clubId/look/logo/uploads/:pictureId/complete": {
      url: () => `/api/v1/clubs/${m.clubA.id}/look/logo/uploads/${uuidv7()}/complete`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
    },
    "DELETE /api/v1/clubs/:clubId/look/logo": {
      url: () => `/api/v1/clubs/${m.clubA.id}/look/logo`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    // Public club pages (P3.11, ADR 0077): the club's page for the managers,
    // a team's for its leaders and owners, a thing's mark for either.
    "GET /api/v1/clubs/:clubId/public-site": {
      url: () => `/api/v1/clubs/${m.clubA.id}/public-site`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    "PATCH /api/v1/clubs/:clubId/public-site": {
      url: () => `/api/v1/clubs/${m.clubA.id}/public-site`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
      body: { theme: "bold" },
    },
    "POST /api/v1/clubs/:clubId/public-site/on": {
      url: () => `/api/v1/clubs/${m.clubA.id}/public-site/on`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    "POST /api/v1/clubs/:clubId/public-site/off": {
      url: () => `/api/v1/clubs/${m.clubA.id}/public-site/off`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    "GET /api/v1/clubs/:clubId/public-site/preview": {
      url: () => `/api/v1/clubs/${m.clubA.id}/public-site/preview`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    "POST /api/v1/clubs/:clubId/public-site/logo/uploads": {
      url: () => `/api/v1/clubs/${m.clubA.id}/public-site/logo/uploads`,
      expected: { ...CLUB_FORBIDDEN, manager: 400 },
      body: { contentType: "text/html", size: 1 },
    },
    "POST /api/v1/clubs/:clubId/public-site/logo/uploads/:pictureId/complete": {
      url: () => `/api/v1/clubs/${m.clubA.id}/public-site/logo/uploads/${uuidv7()}/complete`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
    },
    "DELETE /api/v1/clubs/:clubId/public-site/logo": {
      url: () => `/api/v1/clubs/${m.clubA.id}/public-site/logo`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    "GET /api/v1/clubs/:clubId/public-contacts": {
      url: () => `/api/v1/clubs/${m.clubA.id}/public-contacts`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    "POST /api/v1/clubs/:clubId/public-contacts": {
      url: () => `/api/v1/clubs/${m.clubA.id}/public-contacts`,
      expected: { ...CLUB_FORBIDDEN, manager: 201 },
      body: { label: "Matrix" },
    },
    "PATCH /api/v1/clubs/:clubId/public-contacts/:contactId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/public-contacts/${uuidv7()}`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
      body: { label: "Matrix" },
    },
    "DELETE /api/v1/clubs/:clubId/public-contacts/:contactId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/public-contacts/${uuidv7()}`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
    },
    "GET /api/v1/groups/:groupId/public-page": {
      url: () => `/api/v1/groups/${m.team.id}/public-page`,
      expected: { ...CLUB_FORBIDDEN, owner: 200, coach: 200 },
    },
    "PATCH /api/v1/groups/:groupId/public-page": {
      url: () => `/api/v1/groups/${m.team.id}/public-page`,
      expected: { ...CLUB_FORBIDDEN, owner: 200, coach: 200 },
      body: { introduction: "Matrix" },
    },
    "GET /api/v1/clubs/:clubId/public-marks/:item/:sourceId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/public-marks/groups/${m.team.id}`,
      expected: TEAM_MANAGERS(200),
    },
    "PUT /api/v1/clubs/:clubId/public-marks/:item/:sourceId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/public-marks/groups/${m.team.id}`,
      expected: TEAM_MANAGERS(200),
      body: { shown: true },
    },
    // Posts of the public pages (part B): whoever publishes for the team or the
    // club, and the writer (the coach here); to everyone else there is no such
    // post. The coach never decides about their own (own_post_approval).
    "GET /api/v1/groups/:groupId/public-posts": {
      url: () => `/api/v1/groups/${m.team.id}/public-posts`,
      expected: { ...TEAM_MANAGERS(200), member: 200 },
    },
    "GET /api/v1/clubs/:clubId/public-posts": {
      url: () => `/api/v1/clubs/${m.clubA.id}/public-posts`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    // A member writes only when the team lets its members (member_posts is off).
    "PUT /api/v1/groups/:groupId/public-posts/:postId": {
      url: () => `/api/v1/groups/${m.team.id}/public-posts/${uuidv7()}`,
      expected: TEAM_MANAGERS(200),
      body: { kind: "blog", title: "Matrix", body: "Matrix" },
    },
    "PUT /api/v1/clubs/:clubId/public-posts/:postId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/public-posts/${uuidv7()}`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
      body: { title: "Matrix", body: "Matrix" },
    },
    "GET /api/v1/public-posts/:postId": {
      url: () => `/api/v1/public-posts/${publicPostId}`,
      expected: POST_READERS(200),
    },
    "POST /api/v1/public-posts/:postId/submit": {
      url: () => `/api/v1/public-posts/${publicPostId}/submit`,
      expected: POST_READERS(200),
      body: () => ({ revision: 1, pictures: [{ id: publicPictureId, revision: 1 }] }),
    },
    "POST /api/v1/public-posts/:postId/approve": {
      url: () => `/api/v1/public-posts/${publicPostId}/approve`,
      expected: { ...POST_READERS(409), coach: 403 },
      body: { revision: 1 },
    },
    "POST /api/v1/public-posts/:postId/return": {
      url: () => `/api/v1/public-posts/${publicPostId}/return`,
      expected: { ...POST_READERS(409), coach: 403 },
      body: { message: "Matrix" },
    },
    "POST /api/v1/public-posts/:postId/reports/handle": {
      url: () => `/api/v1/public-posts/${publicPostId}/reports/handle`,
      expected: { ...POST_READERS(200), coach: 403 },
    },
    "PUT /api/v1/public-posts/:postId/pictures/:pictureId": {
      url: () => `/api/v1/public-posts/${publicPostId}/pictures/${publicPictureId}`,
      expected: POST_READERS(200),
      body: { alt: "Matrix", recognisable: "nobody" },
    },
    "POST /api/v1/public-posts/:postId/pictures/:pictureId/uploaded": {
      url: () => `/api/v1/public-posts/${publicPostId}/pictures/${publicPictureId}/uploaded`,
      expected: POST_READERS(202),
    },
    "POST /api/v1/public-posts/:postId/pictures/:pictureId/review": {
      url: () => `/api/v1/public-posts/${publicPostId}/pictures/${publicPictureId}/review`,
      expected: { ...POST_READERS(200), coach: 403 },
      body: { show: true, revision: 1 },
    },
    "DELETE /api/v1/public-posts/:postId/pictures/:pictureId": {
      url: () => `/api/v1/public-posts/${publicPostId}/pictures/${publicPictureId}`,
      expected: POST_READERS(200),
    },
    "POST /api/v1/public-posts/:postId/withdraw": {
      url: () => `/api/v1/public-posts/${publicPostId}/withdraw`,
      expected: POST_READERS(200),
    },
    // Match documentation (P3.22, ADR 0072 decision 7): the coaches only; club
    // managers have the club's formats. The bodies give those allowed 400.
    "GET /api/v1/clubs/:clubId/match-formats": {
      url: () => `/api/v1/clubs/${m.clubA.id}/match-formats`,
      expected: { ...CLUB_FORBIDDEN, manager: 200, coach: 200 },
    },
    "POST /api/v1/clubs/:clubId/match-formats": {
      url: () => `/api/v1/clubs/${m.clubA.id}/match-formats`,
      expected: { ...CLUB_FORBIDDEN, manager: 201 },
      body: {
        name: "Matrix",
        sport: "Matrix",
        periodKind: "set",
        periodCount: 3,
        periodSeconds: null,
        clockStops: false,
        playersOnPitch: 1,
        pitch: "plain",
      },
    },
    "PATCH /api/v1/clubs/:clubId/match-formats/:formatId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/match-formats/${uuidv7()}`,
      expected: { ...ALL_FORBIDDEN, outsider: 404, operator: 404, manager: 404 },
      body: { archived: true },
    },
    // The forms a team plays and the club's notes on their rules (P3.24): to
    // read for the members, to write for the coaches and the club managers.
    "GET /api/v1/groups/:groupId/match-formats": {
      url: () => `/api/v1/groups/${m.team.id}/match-formats`,
      expected: INSIDERS,
    },
    "PUT /api/v1/groups/:groupId/match-formats": {
      url: () => `/api/v1/groups/${m.team.id}/match-formats`,
      expected: { ...CLUB_FORBIDDEN, coach: 200, manager: 200, owner: 200 },
      body: { formats: [{ key: "volleyball_4v4_5" }] },
    },
    "GET /api/v1/clubs/:clubId/match-formats/:format/rules": {
      url: () => `/api/v1/clubs/${m.clubA.id}/match-formats/volleyball/rules`,
      expected: INSIDERS,
    },
    "PUT /api/v1/clubs/:clubId/match-formats/:format/rules": {
      url: () => `/api/v1/clubs/${m.clubA.id}/match-formats/volleyball/rules`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
      body: { note: "Matrix" },
    },
    "POST /api/v1/clubs/:clubId/match-formations": {
      url: () => `/api/v1/clubs/${m.clubA.id}/match-formations`,
      expected: { ...CLUB_FORBIDDEN, manager: 400 },
      body: {
        format: { key: "football_5" },
        name: "Matrix",
        positions: [{ id: "p1", label: "P", name: "Matrix", x: 0.5, y: 0.5 }],
      },
    },
    "PATCH /api/v1/clubs/:clubId/match-formations/:formationId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/match-formations/${uuidv7()}`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
      body: { archived: true },
    },
    "POST /api/v1/groups/:groupId/match-formations": {
      url: () => `/api/v1/groups/${m.team.id}/match-formations`,
      expected: { ...CLUB_FORBIDDEN, coach: 400 },
      body: {
        format: { key: "football_5" },
        name: "Matrix",
        positions: [{ id: "p1", label: "P", name: "Matrix", x: 0.5, y: 0.5 }],
      },
    },
    "PATCH /api/v1/groups/:groupId/match-formations/:formationId": {
      url: () => `/api/v1/groups/${m.team.id}/match-formations/${uuidv7()}`,
      expected: { ...CLUB_FORBIDDEN, coach: 404 },
      body: { archived: true },
    },
    "GET /api/v1/activities/:activityId/match": {
      url: () => `/api/v1/activities/${m.activityId}/match`,
      expected: { ...CLUB_FORBIDDEN, coach: 200 },
    },
    "PUT /api/v1/activities/:activityId/match": {
      url: () => `/api/v1/activities/${m.activityId}/match`,
      expected: { ...CLUB_FORBIDDEN, coach: 200 },
      body: { format: { key: "football_5" }, formation: { key: "football_5-2-2" } },
    },
    "POST /api/v1/activities/:activityId/match/events": {
      url: () => `/api/v1/activities/${m.activityId}/match/events`,
      expected: { ...CLUB_FORBIDDEN, coach: 200 },
      body: () => ({
        deviceId: uuidv7(),
        sentAt: new Date().toISOString(),
        events: [
          { id: uuidv7(), tool: "none", type: "none", occurredAt: new Date().toISOString() },
        ],
      }),
    },
    // Notes and the season (part B). The coach has no such note: 404, or 204
    // for one already gone.
    "GET /api/v1/activities/:activityId/match/notes": {
      url: () => `/api/v1/activities/${m.activityId}/match/notes`,
      expected: { ...CLUB_FORBIDDEN, coach: 200 },
    },
    "PUT /api/v1/activities/:activityId/match/notes/:noteId": {
      url: () => `/api/v1/activities/${m.activityId}/match/notes/${uuidv7()}`,
      expected: { ...CLUB_FORBIDDEN, coach: 200 },
      body: () => ({
        text: "Matrix",
        occurredAt: new Date().toISOString(),
        sentAt: new Date().toISOString(),
      }),
    },
    "POST /api/v1/activities/:activityId/match/notes/:noteId/uploaded": {
      url: () => `/api/v1/activities/${m.activityId}/match/notes/${uuidv7()}/uploaded`,
      expected: { ...CLUB_FORBIDDEN, coach: 404 },
    },
    "GET /api/v1/activities/:activityId/match/notes/:noteId/audio": {
      url: () => `/api/v1/activities/${m.activityId}/match/notes/${uuidv7()}/audio`,
      expected: { ...CLUB_FORBIDDEN, coach: 404 },
    },
    "DELETE /api/v1/activities/:activityId/match/notes/:noteId": {
      url: () => `/api/v1/activities/${m.activityId}/match/notes/${uuidv7()}`,
      expected: { ...CLUB_FORBIDDEN, coach: 204 },
    },
    "GET /api/v1/groups/:groupId/playing-time": {
      url: () => `/api/v1/groups/${m.team.id}/playing-time`,
      expected: { ...CLUB_FORBIDDEN, coach: 200 },
    },
    "GET /api/v1/clubs/:clubId/groups/:groupId/cash-desk": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/cash-desk`,
      expected: { ...ALL_NOT_FOUND, coach: 200 },
    },
    "GET /api/v1/clubs/:clubId/groups/:groupId/cash-desk/summary": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/cash-desk/summary`,
      expected: { ...ALL_NOT_FOUND, coach: 200, member: 200, parent: 200 },
    },
    "GET /api/v1/clubs/:clubId/cash-desks/:deskId/entries": {
      url: () => `/api/v1/clubs/${m.clubA.id}/cash-desks/${cashDeskId}/entries`,
      expected: { ...ALL_NOT_FOUND, coach: 200 },
    },
    "POST /api/v1/clubs/:clubId/cash-desks/:deskId/entries": {
      url: () => `/api/v1/clubs/${m.clubA.id}/cash-desks/${cashDeskId}/entries`,
      expected: { ...ALL_NOT_FOUND, coach: 403 },
      body: {
        kind: "cost",
        date: "2026-01-15",
        amountMinor: 100,
        categoryId: SOME_ID,
        text: "Matrix",
      },
    },
    "POST /api/v1/clubs/:clubId/cash-desks/:deskId/entries/:entryId/reversal": {
      url: () => `/api/v1/clubs/${m.clubA.id}/cash-desks/${cashDeskId}/entries/${SOME_ID}/reversal`,
      expected: { ...ALL_NOT_FOUND, coach: 403 },
      body: { reason: "Matrix" },
    },
    "POST /api/v1/clubs/:clubId/cash-desks/:deskId/entries/:entryId/receipts": {
      url: () => `/api/v1/clubs/${m.clubA.id}/cash-desks/${cashDeskId}/entries/${SOME_ID}/receipts`,
      expected: { ...ALL_NOT_FOUND, coach: 403 },
      body: { explanation: "Matrix" },
    },
    "POST /api/v1/clubs/:clubId/cash-desks/:deskId/receipt-uploads": {
      url: () => `/api/v1/clubs/${m.clubA.id}/cash-desks/${cashDeskId}/receipt-uploads`,
      expected: { ...ALL_NOT_FOUND, coach: 403 },
      body: { fileName: "kvitto.jpg", size: 1000 },
    },
    "POST /api/v1/clubs/:clubId/cash-desks/:deskId/receipts/:documentId/versions/:versionId/uploaded":
      {
        url: () =>
          `/api/v1/clubs/${m.clubA.id}/cash-desks/${cashDeskId}/receipts/${SOME_ID}/versions/${SOME_ID}/uploaded`,
        expected: { ...ALL_NOT_FOUND, coach: 403 },
        body: {},
      },
    "GET /api/v1/clubs/:clubId/cash-desks/:deskId/receipts/:documentId/download": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/cash-desks/${cashDeskId}/receipts/${SOME_ID}/download`,
      expected: ALL_NOT_FOUND,
    },
    "GET /api/v1/clubs/:clubId/cash-desks/:deskId/contributions": {
      url: () => `/api/v1/clubs/${m.clubA.id}/cash-desks/${cashDeskId}/contributions`,
      expected: { ...ALL_NOT_FOUND, coach: 200 },
    },
    "POST /api/v1/clubs/:clubId/cash-desks/:deskId/contributions": {
      url: () => `/api/v1/clubs/${m.clubA.id}/cash-desks/${cashDeskId}/contributions`,
      expected: { ...ALL_NOT_FOUND, coach: 403 },
      body: { title: "Matrix", amountMinor: 100, dueDate: "2026-02-01" },
    },
    "GET /api/v1/clubs/:clubId/cash-desks/:deskId/contributions/:contributionId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/cash-desks/${cashDeskId}/contributions/${SOME_ID}`,
      expected: ALL_NOT_FOUND,
    },
    "POST /api/v1/clubs/:clubId/cash-desks/:deskId/contributions/:contributionId/reminders": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/cash-desks/${cashDeskId}/contributions/${SOME_ID}/reminders`,
      expected: { ...ALL_NOT_FOUND, coach: 403 },
      body: {},
    },
    "POST /api/v1/clubs/:clubId/cash-desks/:deskId/contributions/:contributionId/cancellations": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/cash-desks/${cashDeskId}/contributions/${SOME_ID}/cancellations`,
      expected: { ...ALL_NOT_FOUND, coach: 403 },
      body: {},
    },
    // Volunteer duties (P2.6 part A): the catalogue and settings for those
    // who plan shifts anywhere (the club's manager, the team's coach, the
    // section's owner), kept by the club manager; a group's shifts and quotas
    // by its planners; the club's own shifts by the club's. Shifts, types and
    // seasons the matrix does not have are 404 (or 400) for those allowed.
    "GET /api/v1/clubs/:clubId/duty-types": {
      url: () => `/api/v1/clubs/${m.clubA.id}/duty-types`,
      expected: { ...CLUB_FORBIDDEN, manager: 200, coach: 200, owner: 200 },
    },
    "POST /api/v1/clubs/:clubId/duty-types": {
      url: () => `/api/v1/clubs/${m.clubA.id}/duty-types`,
      expected: { ...CLUB_FORBIDDEN, manager: 201 },
      body: { name: "Matrix" },
    },
    "PATCH /api/v1/clubs/:clubId/duty-types/:typeId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/duty-types/${SOME_ID}`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
      body: { name: "Matrix 2" },
    },
    "GET /api/v1/clubs/:clubId/duty-settings": {
      url: () => `/api/v1/clubs/${m.clubA.id}/duty-settings`,
      expected: { ...CLUB_FORBIDDEN, manager: 200, coach: 200, owner: 200 },
    },
    "PUT /api/v1/clubs/:clubId/duty-settings": {
      url: () => `/api/v1/clubs/${m.clubA.id}/duty-settings`,
      expected: { ...CLUB_FORBIDDEN, manager: 204 },
      body: {
        visibility: "names",
        groupsMayChangeVisibility: false,
        aloneWithChildrenForbidden: false,
      },
    },
    "GET /api/v1/clubs/:clubId/groups/:groupId/duty-shifts": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/duty-shifts?from=2026-01-01&to=2026-12-31`,
      expected: TEAM_MANAGERS(200),
    },
    "POST /api/v1/clubs/:clubId/groups/:groupId/duty-shifts": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/duty-shifts`,
      expected: TEAM_MANAGERS(404),
      body: {
        dutyTypeId: SOME_ID,
        startsAt: "2030-01-01T10:00:00Z",
        endsAt: "2030-01-01T12:00:00Z",
      },
    },
    "PATCH /api/v1/clubs/:clubId/groups/:groupId/duty-shifts/:shiftId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/duty-shifts/${SOME_ID}`,
      expected: TEAM_MANAGERS(404),
      body: { needed: 2 },
    },
    "DELETE /api/v1/clubs/:clubId/groups/:groupId/duty-shifts/:shiftId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/duty-shifts/${SOME_ID}`,
      expected: TEAM_MANAGERS(404),
    },
    "POST /api/v1/clubs/:clubId/groups/:groupId/duty-shifts/:shiftId/assignments": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/duty-shifts/${SOME_ID}/assignments`,
      expected: TEAM_MANAGERS(404),
      body: { personId: SOME_ID },
    },
    "DELETE /api/v1/clubs/:clubId/groups/:groupId/duty-shifts/:shiftId/assignments/:assignmentId": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/duty-shifts/${SOME_ID}/assignments/${SOME_ID}`,
      expected: TEAM_MANAGERS(404),
    },
    "GET /api/v1/clubs/:clubId/duty-shifts": {
      url: () => `/api/v1/clubs/${m.clubA.id}/duty-shifts?from=2026-01-01&to=2026-12-31`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    "POST /api/v1/clubs/:clubId/duty-shifts": {
      url: () => `/api/v1/clubs/${m.clubA.id}/duty-shifts`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
      body: {
        dutyTypeId: SOME_ID,
        startsAt: "2030-01-01T10:00:00Z",
        endsAt: "2030-01-01T12:00:00Z",
      },
    },
    "PATCH /api/v1/clubs/:clubId/duty-shifts/:shiftId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/duty-shifts/${SOME_ID}`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
      body: { needed: 2 },
    },
    "DELETE /api/v1/clubs/:clubId/duty-shifts/:shiftId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/duty-shifts/${SOME_ID}`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
    },
    "POST /api/v1/clubs/:clubId/duty-shifts/:shiftId/assignments": {
      url: () => `/api/v1/clubs/${m.clubA.id}/duty-shifts/${SOME_ID}/assignments`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
      body: { personId: SOME_ID },
    },
    "DELETE /api/v1/clubs/:clubId/duty-shifts/:shiftId/assignments/:assignmentId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/duty-shifts/${SOME_ID}/assignments/${SOME_ID}`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
    },
    // Part B: marking, "Att markera", a group's visibility, statistics.
    "POST /api/v1/clubs/:clubId/groups/:groupId/duty-shifts/:shiftId/assignments/:assignmentId/status":
      {
        url: () =>
          `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/duty-shifts/${SOME_ID}/assignments/${SOME_ID}/status`,
        expected: TEAM_MANAGERS(404),
        body: { status: "done" },
      },
    "POST /api/v1/clubs/:clubId/duty-shifts/:shiftId/assignments/:assignmentId/status": {
      url: () => `/api/v1/clubs/${m.clubA.id}/duty-shifts/${SOME_ID}/assignments/${SOME_ID}/status`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
      body: { status: "done" },
    },
    "GET /api/v1/clubs/:clubId/groups/:groupId/duty-shifts-to-mark": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/duty-shifts-to-mark`,
      expected: TEAM_MANAGERS(200),
    },
    "GET /api/v1/clubs/:clubId/duty-shifts-to-mark": {
      url: () => `/api/v1/clubs/${m.clubA.id}/duty-shifts-to-mark`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    "GET /api/v1/clubs/:clubId/groups/:groupId/duty-settings": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/duty-settings`,
      expected: TEAM_MANAGERS(200),
    },
    "PUT /api/v1/clubs/:clubId/groups/:groupId/duty-settings": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/duty-settings`,
      // The matrix's club does not let its groups choose.
      expected: TEAM_MANAGERS(403),
      body: { visibility: "open" },
    },
    "GET /api/v1/clubs/:clubId/groups/:groupId/duty-stats": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/duty-stats?seasonId=${SOME_ID}`,
      expected: TEAM_MANAGERS(400),
    },
    "GET /api/v1/activities/:activityId/duty-shifts": {
      url: () => `/api/v1/activities/${m.activityId}/duty-shifts`,
      expected: INSIDERS,
    },
    "GET /api/v1/clubs/:clubId/groups/:groupId/duty-quotas": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/duty-quotas?seasonId=${SOME_ID}`,
      expected: TEAM_MANAGERS(400),
    },
    "PUT /api/v1/clubs/:clubId/groups/:groupId/duty-quotas": {
      url: () => `/api/v1/clubs/${m.clubA.id}/groups/${m.team.id}/duty-quotas`,
      expected: TEAM_MANAGERS(400),
      body: { seasonId: SOME_ID, shiftsPerPlayer: 2 },
    },
    // Part B (P2.2): seeing, storage, notices' documents.
    "POST /api/v1/clubs/:clubId/documents/seen": {
      url: () => `/api/v1/clubs/${m.clubA.id}/documents/seen`,
      expected: Object.fromEntries(
        MATRIX_PERSONAS.map((p) => [p, p === "outsider" || p === "operator" ? 404 : 204]),
      ) as Record<MatrixPersona, number>,
      body: {},
    },
    "GET /api/v1/clubs/:clubId/storage": {
      url: () => `/api/v1/clubs/${m.clubA.id}/storage`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
    },
    "PUT /api/v1/clubs/:clubId/storage": {
      url: () => `/api/v1/clubs/${m.clubA.id}/storage`,
      expected: { ...CLUB_FORBIDDEN, manager: 200 },
      body: { clubLimitBytes: null, groups: [] },
    },
    "GET /api/v1/activities/:activityId/attachments": {
      url: () => `/api/v1/activities/${m.activityId}/attachments`,
      expected: INSIDERS,
    },
    "PUT /api/v1/activities/:activityId/attachments": {
      url: () => `/api/v1/activities/${m.activityId}/attachments`,
      expected: TEAM_MANAGERS(200),
      body: { documentIds: [] },
    },
    "POST /api/v1/activities/:activityId/attachments/uploads": {
      url: () => `/api/v1/activities/${m.activityId}/attachments/uploads`,
      expected: TEAM_MANAGERS(201),
      body: { fileName: "matrix-notice.pdf", size: 10 },
    },
    "GET /api/v1/events/:eventId/attachments": {
      url: () => `/api/v1/events/${m.eventId}/attachments`,
      expected: INSIDERS,
    },
    "PUT /api/v1/events/:eventId/attachments": {
      url: () => `/api/v1/events/${m.eventId}/attachments`,
      expected: TEAM_MANAGERS(200),
      body: { documentIds: [] },
    },
    "POST /api/v1/events/:eventId/attachments/uploads": {
      url: () => `/api/v1/events/${m.eventId}/attachments/uploads`,
      expected: TEAM_MANAGERS(201),
      body: { fileName: "matrix-notice.pdf", size: 10 },
    },
    "GET /api/v1/clubs/:clubId/safeguarding/reports": {
      url: () => `/api/v1/clubs/${m.clubA.id}/safeguarding/reports`,
      expected: CLUB_FORBIDDEN,
    },
    "GET /api/v1/clubs/:clubId/safeguarding/reports/:reportId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/safeguarding/reports/${SOME_ID}`,
      expected: CLUB_FORBIDDEN,
    },
    "POST /api/v1/clubs/:clubId/safeguarding/reports/:reportId/reads": {
      url: () => `/api/v1/clubs/${m.clubA.id}/safeguarding/reports/${SOME_ID}/reads`,
      expected: CLUB_FORBIDDEN,
      body: {},
    },
    "POST /api/v1/clubs/:clubId/safeguarding/reports/:reportId/reads/:readId/confirm": {
      url: () =>
        `/api/v1/clubs/${m.clubA.id}/safeguarding/reports/${SOME_ID}/reads/${SOME_ID}/confirm`,
      expected: CLUB_FORBIDDEN,
      body: {},
    },
    "GET /api/v1/clubs/:clubId/safeguarding/reports/:reportId/messages": {
      url: () => `/api/v1/clubs/${m.clubA.id}/safeguarding/reports/${SOME_ID}/messages`,
      expected: CLUB_FORBIDDEN,
    },
    "POST /api/v1/clubs/:clubId/safeguarding/reports/:reportId/hide": {
      url: () => `/api/v1/clubs/${m.clubA.id}/safeguarding/reports/${SOME_ID}/hide`,
      expected: CLUB_FORBIDDEN,
      body: () => ({ messageId: m.messageId }),
    },
    "POST /api/v1/clubs/:clubId/safeguarding/reports/:reportId/close": {
      url: () => `/api/v1/clubs/${m.clubA.id}/safeguarding/reports/${SOME_ID}/close`,
      expected: CLUB_FORBIDDEN,
      body: { outcome: "no_action" },
    },
    "GET /api/v1/clubs/:clubId/safeguarding/mutes": {
      url: () => `/api/v1/clubs/${m.clubA.id}/safeguarding/mutes`,
      expected: CLUB_FORBIDDEN,
    },
    "POST /api/v1/clubs/:clubId/safeguarding/mutes": {
      url: () => `/api/v1/clubs/${m.clubA.id}/safeguarding/mutes`,
      expected: CLUB_FORBIDDEN,
      body: () => ({ personId: m.member.id, hours: 1 }),
    },
    "DELETE /api/v1/clubs/:clubId/safeguarding/mutes/:muteId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/safeguarding/mutes/${SOME_ID}`,
      expected: CLUB_FORBIDDEN,
    },
    // Calendar subscriptions (P1.11): readers of the group's or club's calendar.
    "POST /api/v1/groups/:groupId/calendar-feeds": {
      url: () => `/api/v1/groups/${m.team.id}/calendar-feeds`,
      expected: Object.fromEntries(
        Object.entries(INSIDERS).map(([p, status]) => [p, status === 200 ? 201 : status]),
      ) as Record<MatrixPersona, number>,
      body: {},
    },
    "POST /api/v1/clubs/:clubId/calendar-feeds": {
      url: () => `/api/v1/clubs/${m.clubA.id}/calendar-feeds`,
      expected: ADMINS(201),
      body: {},
    },
    "POST /api/v1/groups/:groupId/activities": {
      url: () => `/api/v1/groups/${m.team.id}/activities`,
      expected: TEAM_MANAGERS(201),
      body: {
        kind: "match",
        title: "Matrix cup",
        startsAt: "2027-01-10T10:00:00Z",
        endsAt: "2027-01-10T12:00:00Z",
      },
    },
    "POST /api/v1/groups/:groupId/activity-series/preview": {
      url: () => `/api/v1/groups/${m.team.id}/activity-series/preview`,
      expected: TEAM_MANAGERS(200),
      body: {
        slots: [{ weekday: 1, startTime: "17:30", durationMinutes: 60 }],
        startsOn: "2027-01-01",
        endsOn: "2027-02-28",
      },
    },
    "POST /api/v1/groups/:groupId/activity-series": {
      url: () => `/api/v1/groups/${m.team.id}/activity-series`,
      expected: TEAM_MANAGERS(201),
      body: {
        title: "Matrix futsal",
        slots: [{ weekday: 5, startTime: "19:00", durationMinutes: 60 }],
        startsOn: "2027-01-01",
        endsOn: "2027-01-31",
      },
    },
    "GET /api/v1/activities/:activityId": {
      url: () => `/api/v1/activities/${m.activityId}`,
      expected: INSIDERS,
    },
    "PATCH /api/v1/activities/:activityId": {
      url: () => `/api/v1/activities/${m.activityId}`,
      expected: TEAM_MANAGERS(200),
      body: { opponent: "Matrix BK" },
    },
    "POST /api/v1/activities/:activityId/cancel": {
      url: () => `/api/v1/activities/${m.activityId}/cancel`,
      expected: { ...TEAM_MANAGERS(409), manager: 200 },
      body: { reason: "Pitch frozen" },
    },
    "POST /api/v1/activities/:activityId/restore": {
      url: () => `/api/v1/activities/${m.activityId}/restore`,
      expected: { ...TEAM_MANAGERS(409), manager: 200 },
      body: {},
    },
    "DELETE /api/v1/activities/:activityId": {
      url: () => `/api/v1/activities/${m.disposableActivityId}`,
      // The manager deletes it; for everyone after that it no longer exists.
      expected: { ...ALL_NOT_FOUND, manager: 204 },
    },
    "GET /api/v1/activity-series/:seriesId": {
      url: () => `/api/v1/activity-series/${m.seriesId}`,
      expected: INSIDERS,
    },
    "PATCH /api/v1/activity-series/:seriesId": {
      url: () => `/api/v1/activity-series/${m.seriesId}`,
      expected: TEAM_MANAGERS(200),
      body: { notes: "Bring water" },
    },
    // A series' call-up (P2.10): leaders see the grid, those who manage set the list
    // (the whole groups again here, which changes nothing).
    "GET /api/v1/activity-series/:seriesId/invitees": {
      url: () => `/api/v1/activity-series/${m.seriesId}/invitees`,
      expected: TEAM_MANAGERS(200),
    },
    "PUT /api/v1/activity-series/:seriesId/invitees": {
      url: () => `/api/v1/activity-series/${m.seriesId}/invitees`,
      expected: TEAM_MANAGERS(200),
      body: { inviteesOnly: false, personIds: [] },
    },
    // P1.14: a range with one Wednesday of the series; the manager (first) brings it back.
    "POST /api/v1/activity-series/:seriesId/skipped-dates": {
      url: () => `/api/v1/activity-series/${m.seriesId}/skipped-dates`,
      expected: TEAM_MANAGERS(200),
      body: () => ({ from: matrixDay(40), to: matrixDay(46) }),
    },
    "DELETE /api/v1/activity-series/:seriesId/skipped-dates/:date": {
      url: () =>
        `/api/v1/activity-series/${m.seriesId}/skipped-dates/${[40, 41, 42, 43, 44, 45, 46]
          .map(matrixDay)
          .find((d) => isoWeekdayOf(d) === 3)!}`,
      expected: { ...TEAM_MANAGERS(404), manager: 200 },
    },
    "POST /api/v1/activity-series/:seriesId/split": {
      url: () => `/api/v1/activity-series/${m.seriesId}/split`,
      // After the manager's split the session belongs to the new series.
      expected: { ...TEAM_MANAGERS(409), manager: 201 },
      body: () => ({ activityId: m.laterSessionId, title: "Matrix training (spring)" }),
    },
    "GET /api/v1/me/schedule": { url: () => `/api/v1/me/schedule?${RANGE}`, expected: ALL_OK },
    // Responses and attendance (P1.5): the flows are in attendance.integration.test.ts.
    // The parent answers for the child, and since P1.6b its leaders (the
    // member may answer only for themselves: 404); leaders see the answers
    // and take attendance (the match is ahead: 409 activity_not_started),
    // registrars too.
    "PUT /api/v1/activities/:activityId/responses/:personId": {
      url: () => `/api/v1/activities/${m.activityId}/responses/${m.child.id}`,
      expected: { ...TEAM_MANAGERS(200), member: 404, parent: 200 },
      body: { status: "attending" },
    },
    // Leaders set an answer but do not withdraw one (the person or a guardian does): 404.
    "DELETE /api/v1/activities/:activityId/responses/:personId": {
      url: () => `/api/v1/activities/${m.activityId}/responses/${m.child.id}`,
      expected: { ...TEAM_MANAGERS(404), member: 404, parent: 200 },
    },
    "GET /api/v1/activities/:activityId/responses/summary": {
      url: () => `/api/v1/activities/${m.activityId}/responses/summary`,
      expected: INSIDERS,
    },
    "GET /api/v1/activities/:activityId/responses": {
      url: () => `/api/v1/activities/${m.activityId}/responses`,
      expected: TEAM_MANAGERS(200),
    },
    // Call-ups (#19): leaders see them, those who manage the activity set them
    // (the whole group again here, which changes nothing).
    "GET /api/v1/activities/:activityId/invitees": {
      url: () => `/api/v1/activities/${m.activityId}/invitees`,
      expected: TEAM_MANAGERS(200),
    },
    // One person (P2.10); the whole-group PUT below puts it back.
    "PUT /api/v1/activities/:activityId/invitees/:personId": {
      url: () => `/api/v1/activities/${m.activityId}/invitees/${m.member.id}`,
      expected: TEAM_MANAGERS(200),
      body: { calledUp: true },
    },
    "PUT /api/v1/activities/:activityId/invitees": {
      url: () => `/api/v1/activities/${m.activityId}/invitees`,
      expected: TEAM_MANAGERS(200),
      body: { inviteesOnly: false, personIds: [] },
    },
    "GET /api/v1/activities/:activityId/attendance": {
      url: () => `/api/v1/activities/${m.activityId}/attendance`,
      expected: { ...TEAM_MANAGERS(200), registrar: 200 },
    },
    "PUT /api/v1/activities/:activityId/attendance": {
      url: () => `/api/v1/activities/${m.activityId}/attendance`,
      expected: { ...TEAM_MANAGERS(409), registrar: 409 },
      body: () => ({ marks: [{ personId: m.member.id, status: "present" }] }),
    },
    // P3.33 part D: "Done" (the match is ahead and the club tells no parents:
    // 409; the registrar leads nothing: 403), the count of a cancellation, the
    // kind a new activity starts with, and another role in the group.
    "POST /api/v1/activities/:activityId/attendance/done": {
      url: () => `/api/v1/activities/${m.activityId}/attendance/done`,
      expected: { ...TEAM_MANAGERS(409), registrar: 403 },
    },
    "GET /api/v1/activities/:activityId/cancellation": {
      url: () => `/api/v1/activities/${m.activityId}/cancellation`,
      expected: TEAM_MANAGERS(200),
    },
    "GET /api/v1/groups/:groupId/activity-defaults": {
      url: () => `/api/v1/groups/${m.team.id}/activity-defaults`,
      expected: TEAM_MANAGERS(200),
    },
    "PUT /api/v1/groups/:groupId/memberships/:membershipId/role": {
      url: () => `/api/v1/groups/${m.team.id}/memberships/${uuidv7()}/role`,
      expected: { ...CLUB_FORBIDDEN, manager: 404, owner: 404 },
      body: () => ({ roleId: uuidv7() }),
    },
    "GET /api/v1/groups/:groupId/attendance": {
      url: () => `/api/v1/groups/${m.team.id}/attendance?${RANGE}`,
      expected: { ...TEAM_MANAGERS(200), registrar: 200 },
    },
    // Events with sign-up (P1.6): the flows are in events.integration.test.ts.
    "GET /api/v1/clubs/:clubId/events": {
      url: () => `/api/v1/clubs/${m.clubA.id}/events`,
      expected: INSIDERS,
    },
    "GET /api/v1/groups/:groupId/events": {
      url: () => `/api/v1/groups/${m.team.id}/events`,
      expected: INSIDERS,
    },
    "POST /api/v1/clubs/:clubId/events": {
      url: () => `/api/v1/clubs/${m.clubA.id}/events`,
      expected: TEAM_MANAGERS(201),
      body: () => ({
        title: "Matrix tournament",
        audience: "groups",
        groupIds: [m.team.id],
        startsAt: "2027-05-01T08:00:00Z",
        endsAt: "2027-05-01T16:00:00Z",
        registrationClosesAt: "2027-04-25T20:00:00Z",
      }),
    },
    "GET /api/v1/events/:eventId": {
      url: () => `/api/v1/events/${m.eventId}`,
      expected: INSIDERS,
    },
    // P2.9: the event's programme, made when its organisers open it.
    "POST /api/v1/events/:eventId/programme": {
      url: () => `/api/v1/events/${m.eventId}/programme`,
      expected: TEAM_MANAGERS(200),
    },
    "PATCH /api/v1/events/:eventId": {
      url: () => `/api/v1/events/${m.eventId}`,
      expected: TEAM_MANAGERS(200),
      body: { priceText: "100 kr" },
    },
    "POST /api/v1/events/:eventId/publish": {
      url: () => `/api/v1/events/${m.eventId}/publish`,
      expected: TEAM_MANAGERS(409),
      body: {},
    },
    "POST /api/v1/events/:eventId/cancel": {
      url: () => `/api/v1/events/${m.cancelEventId}/cancel`,
      expected: { ...TEAM_MANAGERS(409), manager: 200 },
      body: { reason: "Too few teams" },
    },
    "DELETE /api/v1/events/:eventId": {
      url: () => `/api/v1/events/${m.draftEventId}`,
      // The manager deletes the draft; for everyone after that it no longer exists.
      expected: { ...ALL_NOT_FOUND, manager: 204 },
    },
    "PUT /api/v1/events/:eventId/activities": {
      url: () => `/api/v1/events/${m.eventId}/activities`,
      expected: TEAM_MANAGERS(200),
      body: { activityIds: [] },
    },
    // Only the parent signs up the child (the member only themselves: 404).
    "PUT /api/v1/events/:eventId/registrations/:personId": {
      url: () => `/api/v1/events/${m.eventId}/registrations/${m.child.id}`,
      expected: { ...CLUB_FORBIDDEN, member: 404, parent: 200 },
      body: { answers: {} },
    },
    "GET /api/v1/events/:eventId/registrations": {
      url: () => `/api/v1/events/${m.eventId}/registrations`,
      expected: { ...TEAM_MANAGERS(200), registrar: 200 },
    },
    "GET /api/v1/events/:eventId/registrations.csv": {
      url: () => `/api/v1/events/${m.eventId}/registrations.csv`,
      expected: { ...TEAM_MANAGERS(200), registrar: 200 },
    },
    "DELETE /api/v1/events/:eventId/registrations/:personId": {
      url: () => `/api/v1/events/${m.eventId}/registrations/${m.child.id}`,
      expected: { ...CLUB_FORBIDDEN, member: 404, parent: 200 },
    },
    // No offer and no open registration any more: 409 for those allowed.
    "POST /api/v1/events/:eventId/registrations/:personId/accept": {
      url: () => `/api/v1/events/${m.eventId}/registrations/${m.child.id}/accept`,
      expected: { ...CLUB_FORBIDDEN, member: 404, parent: 409 },
      body: {},
    },
    "POST /api/v1/events/:eventId/registrations/:personId/decline": {
      url: () => `/api/v1/events/${m.eventId}/registrations/${m.child.id}/decline`,
      expected: { ...CLUB_FORBIDDEN, member: 404, parent: 409 },
      body: {},
    },
    "POST /api/v1/events/:eventId/registrations/:personId/confirm": {
      url: () => `/api/v1/events/${m.eventId}/registrations/${m.child.id}/confirm`,
      expected: TEAM_MANAGERS(409),
      body: { reason: "Goalkeeper needed" },
    },
    "POST /api/v1/events/:eventId/registrations/:personId/remove": {
      url: () => `/api/v1/events/${m.eventId}/registrations/${m.child.id}/remove`,
      expected: TEAM_MANAGERS(409),
      body: { reason: "Duplicate" },
    },
    "GET /api/v1/me/events": { url: () => "/api/v1/me/events", expected: ALL_OK },
    // Privacy (P1.8a). A person's consents: the family, administrators and
    // the leaders of their groups; giving needs a note from administrators
    // (400 without), withdrawing is open to the family and administrators.
    "GET /api/v1/me/consents": { url: () => "/api/v1/me/consents", expected: ALL_OK },
    "GET /api/v1/people/:personId/consents": {
      url: () => `/api/v1/people/${m.child.id}/consents?clubId=${m.clubA.id}`,
      expected: { ...PROFILE, member: 404 },
    },
    "PUT /api/v1/people/:personId/consents/:purpose": {
      url: () => `/api/v1/people/${m.child.id}/consents/photo_publication?clubId=${m.clubA.id}`,
      expected: { ...ALL_NOT_FOUND, parent: 200, manager: 400, registrar: 400 },
      body: { textVersion: "default:1" },
    },
    "DELETE /api/v1/people/:personId/consents/:purpose": {
      url: () => `/api/v1/people/${m.child.id}/consents/photo_publication?clubId=${m.clubA.id}`,
      expected: { ...ALL_NOT_FOUND, parent: 200, manager: 200, registrar: 200 },
    },
    // Only a guardian adds the second yes (P3.11); here there is nothing to confirm.
    "POST /api/v1/people/:personId/consents/:purpose/confirm": {
      url: () =>
        `/api/v1/people/${m.child.id}/consents/name_publication/confirm?clubId=${m.clubA.id}`,
      expected: { ...ALL_NOT_FOUND, parent: 409, registrar: 409 },
    },
    "GET /api/v1/groups/:groupId/consents": {
      url: () => `/api/v1/groups/${m.team.id}/consents`,
      expected: { ...TEAM_MANAGERS(200), registrar: 200 },
    },
    // Questions about personal data (P3.31, ADR 0091): the member asked; the
    // club managers answer (nobody is appointed) with a second factor, which
    // these tokens do not have. That there is a question is told to nobody else.
    "GET /api/v1/clubs/:clubId/privacy/overview": {
      url: () => `/api/v1/clubs/${m.clubA.id}/privacy/overview`,
      expected: CLUB_FORBIDDEN,
    },
    "GET /api/v1/clubs/:clubId/privacy/cases": {
      url: () => `/api/v1/clubs/${m.clubA.id}/privacy/cases?state=waiting`,
      expected: CLUB_FORBIDDEN,
    },
    "GET /api/v1/clubs/:clubId/privacy/cases/:caseId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/privacy/cases/${privacyCaseId}`,
      expected: { ...ALL_NOT_FOUND, manager: 403 },
    },
    "GET /api/v1/clubs/:clubId/privacy/cases/:caseId/messages": {
      url: () => `/api/v1/clubs/${m.clubA.id}/privacy/cases/${privacyCaseId}/messages`,
      expected: { ...ALL_NOT_FOUND, manager: 403 },
    },
    "POST /api/v1/clubs/:clubId/privacy/cases/:caseId/open": {
      url: () => `/api/v1/clubs/${m.clubA.id}/privacy/cases/${privacyCaseId}/open`,
      expected: { ...ALL_NOT_FOUND, manager: 403 },
      body: {},
    },
    "POST /api/v1/clubs/:clubId/privacy/cases/:caseId/messages": {
      url: () => `/api/v1/clubs/${m.clubA.id}/privacy/cases/${privacyCaseId}/messages`,
      expected: { ...ALL_NOT_FOUND, manager: 403 },
      body: { text: "Matrix" },
    },
    "POST /api/v1/clubs/:clubId/privacy/cases/:caseId/close": {
      url: () => `/api/v1/clubs/${m.clubA.id}/privacy/cases/${privacyCaseId}/close`,
      expected: { ...ALL_NOT_FOUND, manager: 403 },
      body: { outcome: "withdrawn" },
    },
    "POST /api/v1/clubs/:clubId/privacy/cases/:caseId/to-managers": {
      url: () => `/api/v1/clubs/${m.clubA.id}/privacy/cases/${privacyCaseId}/to-managers`,
      expected: { ...ALL_NOT_FOUND, manager: 403 },
      body: {},
    },
    "PUT /api/v1/clubs/:clubId/privacy/contacts/:personId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/privacy/contacts/${m.coach.id}`,
      expected: CLUB_FORBIDDEN,
      body: { officer: true },
    },
    "POST /api/v1/clubs/:clubId/privacy/my-cases": {
      url: () => `/api/v1/clubs/${m.clubA.id}/privacy/my-cases`,
      expected: {
        ...(Object.fromEntries(MATRIX_PERSONAS.map((p) => [p, 201])) as typeof ALL_OK),
        // The only one who could answer it asks it: refused, not lost.
        manager: 409,
        outsider: 404,
        operator: 404,
      },
      body: { kind: "question", text: "Matrix" },
    },
    "GET /api/v1/clubs/:clubId/privacy/my-cases/:caseId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/privacy/my-cases/${privacyCaseId}`,
      expected: { ...ALL_NOT_FOUND, member: 200 },
    },
    "GET /api/v1/clubs/:clubId/privacy/my-cases/:caseId/messages": {
      url: () => `/api/v1/clubs/${m.clubA.id}/privacy/my-cases/${privacyCaseId}/messages`,
      expected: { ...ALL_NOT_FOUND, member: 200 },
    },
    "POST /api/v1/clubs/:clubId/privacy/my-cases/:caseId/messages": {
      url: () => `/api/v1/clubs/${m.clubA.id}/privacy/my-cases/${privacyCaseId}/messages`,
      expected: { ...ALL_NOT_FOUND, member: 201 },
      body: { text: "Matrix" },
    },
    "GET /api/v1/clubs/:clubId/privacy": {
      url: () => `/api/v1/clubs/${m.clubA.id}/privacy`,
      expected: INSIDERS,
    },
    "GET /api/v1/clubs/:clubId/privacy-policy": {
      url: () => `/api/v1/clubs/${m.clubA.id}/privacy-policy`,
      expected: INSIDERS,
    },
    "GET /api/v1/clubs/:clubId/setting-decisions": {
      url: () => `/api/v1/clubs/${m.clubA.id}/setting-decisions`,
      expected: INSIDERS,
    },
    "POST /api/v1/clubs/:clubId/setting-decisions": {
      url: () => `/api/v1/clubs/${m.clubA.id}/setting-decisions`,
      // club.settings.update needs a second factor: even the manager gets 403 here.
      expected: CLUB_FORBIDDEN,
      body: { body: "board", decidedOn: "2026-01-01", reference: "§ 1", settings: {} },
    },
    "GET /api/v1/clubs/:clubId/consent-texts": {
      url: () => `/api/v1/clubs/${m.clubA.id}/consent-texts?purpose=photo_publication`,
      expected: INSIDERS,
    },
    "POST /api/v1/clubs/:clubId/consent-texts": {
      url: () => `/api/v1/clubs/${m.clubA.id}/consent-texts`,
      expected: CLUB_FORBIDDEN,
      body: { purpose: "photo_publication", texts: { sv: "En text som är lång nog." } },
    },
    // Group administration (P1.10a): club managers and owners (the matrix
    // owner owns the team's parent section). Writes aimed at IDs that do not
    // exist: allowed callers get the service's answer (409/404). Appointing
    // owners: owners only with the co-owner setting (off here).
    "GET /api/v1/groups/:groupId/candidates": {
      url: () => `/api/v1/groups/${m.team.id}/candidates?q=zz`,
      expected: { ...CLUB_FORBIDDEN, manager: 200, owner: 200 },
    },
    "POST /api/v1/groups/:groupId/members": {
      url: () => `/api/v1/groups/${m.team.id}/members`,
      expected: { ...CLUB_FORBIDDEN, manager: 409, owner: 409 },
      body: () => ({ personId: uuidv7(), function: "member" }),
    },
    "DELETE /api/v1/groups/:groupId/memberships/:membershipId": {
      url: () => `/api/v1/groups/${m.team.id}/memberships/${uuidv7()}`,
      expected: { ...CLUB_FORBIDDEN, manager: 404, owner: 404 },
    },
    "POST /api/v1/groups/:groupId/owners": {
      url: () => `/api/v1/groups/${m.team.id}/owners`,
      expected: { ...CLUB_FORBIDDEN, manager: 409 },
      body: () => ({ personId: uuidv7() }),
    },
    "DELETE /api/v1/groups/:groupId/owners/:personId": {
      url: () => `/api/v1/groups/${m.team.id}/owners/${uuidv7()}`,
      expected: { ...CLUB_FORBIDDEN, manager: 404 },
    },
    "GET /api/v1/groups/:groupId/archive-preview": {
      url: () => `/api/v1/groups/${m.team.id}/archive-preview`,
      expected: { ...CLUB_FORBIDDEN, manager: 200, owner: 200 },
    },
    // Waiting lists (P1.10b): managers and owners of the group (or a parent).
    "GET /api/v1/groups/:groupId/waitlist": {
      url: () => `/api/v1/groups/${m.team.id}/waitlist`,
      expected: { ...CLUB_FORBIDDEN, manager: 200, owner: 200 },
    },
    "GET /api/v1/groups/:groupId/waitlist/summary": {
      url: () => `/api/v1/groups/${m.team.id}/waitlist/summary`,
      expected: { ...CLUB_FORBIDDEN, manager: 200, owner: 200 },
    },
    "PATCH /api/v1/groups/:groupId/waitlist/:entryId": {
      url: () => `/api/v1/groups/${m.team.id}/waitlist/${uuidv7()}`,
      expected: { ...CLUB_FORBIDDEN, manager: 404, owner: 404 },
      body: { ownerNote: "x" },
    },
    "POST /api/v1/groups/:groupId/waitlist/:entryId/offer": {
      url: () => `/api/v1/groups/${m.team.id}/waitlist/${uuidv7()}/offer`,
      expected: { ...CLUB_FORBIDDEN, manager: 404, owner: 404 },
      body: {},
    },
    "POST /api/v1/groups/:groupId/waitlist/:entryId/withdraw-offer": {
      url: () => `/api/v1/groups/${m.team.id}/waitlist/${uuidv7()}/withdraw-offer`,
      expected: { ...CLUB_FORBIDDEN, manager: 404, owner: 404 },
    },
    "POST /api/v1/groups/:groupId/waitlist/:entryId/admit": {
      url: () => `/api/v1/groups/${m.team.id}/waitlist/${uuidv7()}/admit`,
      expected: { ...CLUB_FORBIDDEN, manager: 404, owner: 404 },
      body: {},
    },
    "POST /api/v1/groups/:groupId/waitlist/:entryId/remove": {
      url: () => `/api/v1/groups/${m.team.id}/waitlist/${uuidv7()}/remove`,
      expected: { ...CLUB_FORBIDDEN, manager: 404, owner: 404 },
      body: { reason: "other" },
    },
    "GET /api/v1/clubs/:clubId/waitlists": {
      url: () => `/api/v1/clubs/${m.clubA.id}/waitlists`,
      expected: ADMINS(200),
    },
    "GET /api/v1/groups/:groupId/seasons": {
      url: () => `/api/v1/groups/${m.team.id}/seasons`,
      expected: { ...CLUB_FORBIDDEN, manager: 200, owner: 200 },
    },
    "PUT /api/v1/groups/:groupId/seasons/:seasonId": {
      url: () => `/api/v1/groups/${m.team.id}/seasons/${uuidv7()}`,
      expected: { ...CLUB_FORBIDDEN, manager: 404, owner: 404 },
      body: { capacity: 12 },
    },
    "GET /api/v1/clubs/:clubId/seasons": {
      url: () => `/api/v1/clubs/${m.clubA.id}/seasons`,
      expected: INSIDERS,
    },
    // club.settings.update needs a second factor: even the manager gets 403 here.
    "POST /api/v1/clubs/:clubId/seasons": {
      url: () => `/api/v1/clubs/${m.clubA.id}/seasons`,
      expected: CLUB_FORBIDDEN,
      body: { name: "2027", startsOn: "2027-01-01", endsOn: "2027-12-31" },
    },
    // History and audit (P1.9): club managers and registrars; the audit log
    // and the club-wide changes need a second factor (these tokens have
    // none: the manager gets 403 mfa-required). Person routes deny with 404.
    "GET /api/v1/people/:personId/history": {
      url: () => `/api/v1/people/${m.child.id}/history?clubId=${m.clubA.id}`,
      expected: { ...ALL_NOT_FOUND, manager: 200, registrar: 200 },
    },
    "GET /api/v1/groups/:groupId/history": {
      url: () => `/api/v1/groups/${m.team.id}/history`,
      expected: ADMINS(200),
    },
    "GET /api/v1/activities/:activityId/history": {
      url: () => `/api/v1/activities/${m.activityId}/history`,
      expected: ACTIVITY_READERS_FORBIDDEN,
    },
    "GET /api/v1/activity-series/:seriesId/history": {
      url: () => `/api/v1/activity-series/${m.seriesId}/history`,
      expected: ACTIVITY_READERS_FORBIDDEN,
    },
    "GET /api/v1/events/:eventId/history": {
      url: () => `/api/v1/events/${m.eventId}/history`,
      expected: EVENT_READERS_FORBIDDEN,
    },
    "GET /api/v1/clubs/:clubId/history": {
      url: () => `/api/v1/clubs/${m.clubA.id}/history`,
      expected: CLUB_FORBIDDEN,
    },
    "GET /api/v1/clubs/:clubId/audit-events": {
      url: () => `/api/v1/clubs/${m.clubA.id}/audit-events`,
      expected: CLUB_FORBIDDEN,
    },
    // Protected identity (P1.12). Turning the flag off while it is off is a
    // no-op, so the matrix leaves the child unprotected for the other rows.
    "PUT /api/v1/people/:personId/protection": {
      url: () => `/api/v1/people/${m.child.id}/protection`,
      expected: { ...ALL_NOT_FOUND, parent: 200 },
      body: { protected: false },
    },
    // Contact details (P2.7d, ADR 0057): the person or a guardian acting for
    // them; the club's registrars and managers with a second factor (these
    // tokens have none: 403 mfa-required).
    "PATCH /api/v1/people/:personId/contact": {
      url: () => `/api/v1/people/${m.child.id}/contact`,
      expected: { ...ALL_NOT_FOUND, parent: 200 },
      body: { phone: "070-111 22 33" },
    },
    // One's own name, or a ward's: as the contact details.
    "PATCH /api/v1/people/:personId/name": {
      url: () => `/api/v1/people/${m.child.id}/name`,
      expected: { ...ALL_NOT_FOUND, parent: 200 },
      body: { givenName: "Barn", familyName: "Barnsson" },
    },
    "PATCH /api/v1/people/:personId/club-contact": {
      url: () => `/api/v1/people/${m.child.id}/club-contact?clubId=${m.clubA.id}`,
      expected: { ...ALL_NOT_FOUND, manager: 403, registrar: 403 },
      body: { phone: "070-111 22 33" },
    },
    "GET /api/v1/people/:personId/access-log": {
      url: () => `/api/v1/people/${m.child.id}/access-log`,
      expected: { ...ALL_NOT_FOUND, parent: 200 },
    },
    "GET /api/v1/clubs/:clubId/profile-views": {
      url: () => `/api/v1/clubs/${m.clubA.id}/profile-views`,
      expected: CLUB_FORBIDDEN,
    },
    "PUT /api/v1/clubs/:clubId/profile-view-logging": {
      url: () => `/api/v1/clubs/${m.clubA.id}/profile-view-logging`,
      expected: CLUB_FORBIDDEN,
      body: { mode: "all" },
    },
    // Club-defined roles (P1.15 A2): reading for club managers, registrars
    // (and the chair); changes need club.roles.manage with a second factor,
    // which these tokens lack, so even the manager gets 403.
    "GET /api/v1/permissions": { url: () => "/api/v1/permissions", expected: ALL_OK },
    // Club types (P1.15 B): everyone logged in lists the active ones; operators
    // edit them with a second factor (these tokens have none: 403 for everyone).
    "GET /api/v1/club-types": { url: () => "/api/v1/club-types", expected: ALL_OK },
    "GET /api/v1/ops/club-types": { url: () => "/api/v1/ops/club-types", expected: ALL_FORBIDDEN },
    "GET /api/v1/ops/club-types/:clubTypeId": {
      url: () => `/api/v1/ops/club-types/${uuidv7()}`,
      expected: ALL_FORBIDDEN,
    },
    "POST /api/v1/ops/club-types": {
      url: () => "/api/v1/ops/club-types",
      expected: ALL_FORBIDDEN,
      body: { key: "matrix_type", names: { sv: "Matris", en: "Matrix", nb: "Matrise" } },
    },
    "PATCH /api/v1/ops/club-types/:clubTypeId": {
      url: () => `/api/v1/ops/club-types/${uuidv7()}`,
      expected: ALL_FORBIDDEN,
      body: { active: false },
    },
    "POST /api/v1/ops/club-types/:clubTypeId/roles": {
      url: () => `/api/v1/ops/club-types/${uuidv7()}/roles`,
      expected: ALL_FORBIDDEN,
      body: { key: "matrix_role", scope: "group", permissions: [] },
    },
    "PATCH /api/v1/ops/club-types/:clubTypeId/roles/:roleId": {
      url: () => `/api/v1/ops/club-types/${uuidv7()}/roles/${uuidv7()}`,
      expected: ALL_FORBIDDEN,
      body: { permissions: [] },
    },
    "DELETE /api/v1/ops/club-types/:clubTypeId/roles/:roleId": {
      url: () => `/api/v1/ops/club-types/${uuidv7()}/roles/${uuidv7()}`,
      expected: ALL_FORBIDDEN,
    },
    // club.roles.manage needs a second factor: even the manager gets 403 here.
    "POST /api/v1/clubs/:clubId/roles/from-template": {
      url: () => `/api/v1/clubs/${m.clubA.id}/roles/from-template`,
      expected: CLUB_FORBIDDEN,
      body: { scope: "club", key: "auditor" },
    },
    "GET /api/v1/me/permissions": {
      url: () => `/api/v1/me/permissions?clubId=${m.clubA.id}`,
      expected: INSIDERS,
    },
    "GET /api/v1/me/group-permissions": {
      url: () => `/api/v1/me/group-permissions?clubId=${m.clubA.id}`,
      expected: INSIDERS,
    },
    "GET /api/v1/groups/:groupId/assignable-roles": {
      url: () => `/api/v1/groups/${m.team.id}/assignable-roles`,
      expected: { ...CLUB_FORBIDDEN, manager: 200, owner: 200 },
    },
    "GET /api/v1/clubs/:clubId/roles": {
      url: () => `/api/v1/clubs/${m.clubA.id}/roles`,
      expected: ADMINS(200),
    },
    "POST /api/v1/clubs/:clubId/roles": {
      url: () => `/api/v1/clubs/${m.clubA.id}/roles`,
      expected: CLUB_FORBIDDEN,
      body: {
        scope: "group",
        names: { sv: "Materialansvarig", en: "Materialansvarig" },
        permissions: [],
      },
    },
    "PATCH /api/v1/clubs/:clubId/roles/:roleId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/roles/${treasurerRoleA}`,
      expected: CLUB_FORBIDDEN,
      body: { version: 1, names: { sv: "Ekonomiansvarig", en: "Ekonomiansvarig" } },
    },
    "POST /api/v1/clubs/:clubId/roles/:roleId/preview": {
      url: () => `/api/v1/clubs/${m.clubA.id}/roles/${treasurerRoleA}/preview`,
      expected: CLUB_FORBIDDEN,
      body: { permissions: [] },
    },
    "DELETE /api/v1/clubs/:clubId/roles/:roleId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/roles/${uuidv7()}`,
      expected: CLUB_FORBIDDEN,
    },
    "GET /api/v1/clubs/:clubId/permissions/:permission/holders": {
      url: () => `/api/v1/clubs/${m.clubA.id}/permissions/club.members.read/holders`,
      expected: ADMINS(200),
    },
    "GET /api/v1/clubs/:clubId/role-matrix": {
      url: () => `/api/v1/clubs/${m.clubA.id}/role-matrix`,
      expected: ADMINS(200),
    },
    "GET /api/v1/clubs/:clubId/role-assignments": {
      url: () => `/api/v1/clubs/${m.clubA.id}/role-assignments?personId=${m.registrar.id}`,
      expected: ADMINS(200),
    },
    "POST /api/v1/clubs/:clubId/role-assignments": {
      url: () => `/api/v1/clubs/${m.clubA.id}/role-assignments`,
      expected: CLUB_FORBIDDEN,
      body: () => ({ personId: m.member.id, roleId: treasurerRoleA }),
    },
    "DELETE /api/v1/clubs/:clubId/role-assignments/:assignmentId": {
      url: () => `/api/v1/clubs/${m.clubA.id}/role-assignments/${uuidv7()}`,
      expected: CLUB_FORBIDDEN,
    },
    // At least two administrators (P1.15 A3): read with the roles; starting,
    // cancelling and reviewing a suspension need club.roles.manage with a
    // second factor (403 here); a suspension request exists only in its club
    // (unknown: 404 for everyone); the grace extension is the operator's.
    "GET /api/v1/clubs/:clubId/administrators": {
      url: () => `/api/v1/clubs/${m.clubA.id}/administrators`,
      expected: ADMINS(200),
    },
    "POST /api/v1/clubs/:clubId/administrators/:personId/suspensions": {
      url: () => `/api/v1/clubs/${m.clubA.id}/administrators/${m.manager.id}/suspensions`,
      expected: CLUB_FORBIDDEN,
      body: { reason: "left_task" },
    },
    "POST /api/v1/clubs/:clubId/administrator-suspensions/:suspensionId/confirm": {
      url: () => `/api/v1/clubs/${m.clubA.id}/administrator-suspensions/${uuidv7()}/confirm`,
      expected: ALL_NOT_FOUND,
      body: {},
    },
    "POST /api/v1/clubs/:clubId/administrator-suspensions/:suspensionId/cancel": {
      url: () => `/api/v1/clubs/${m.clubA.id}/administrator-suspensions/${uuidv7()}/cancel`,
      expected: CLUB_FORBIDDEN,
      body: {},
    },
    "GET /api/v1/clubs/:clubId/administrator-suspensions/:suspensionId/review": {
      url: () => `/api/v1/clubs/${m.clubA.id}/administrator-suspensions/${uuidv7()}/review`,
      expected: CLUB_FORBIDDEN,
    },
    "POST /api/v1/ops/clubs/:clubId/administrators/grace-extension": {
      url: () => `/api/v1/ops/clubs/${m.clubA.id}/administrators/grace-extension`,
      expected: OPERATOR_CLUB,
      body: { reason: "Matrix check", explanation: "Matrix check" },
    },
    "POST /api/v1/test-authz/people/:personId/phone": {
      url: () => `/api/v1/test-authz/people/${m.child.id}/phone`,
      expected: {
        ...Object.fromEntries(MATRIX_PERSONAS.map((p) => [p, 404])),
        parent: 200,
      } as Record<MatrixPersona, number>,
    },
  };

  /**
   * P1.15 A2: the intended changes to the matrix, and only these. The club
   * manager administers the club and access; the register's details,
   * guardians, consents, own logins and member history moved to the
   * registrar (MANAGER_SPLIT). Where the person or record no longer exists
   * for the manager, they get 404 like other insiders without the right.
   */
  const A2_CHANGES: Record<string, Partial<Record<MatrixPersona, number>>> = {
    "POST /api/v1/people/:personId/own-login-invitations": { manager: 404 },
    "GET /api/v1/clubs/:clubId/members/:personId/guardians": { manager: 403 },
    "POST /api/v1/clubs/:clubId/members/:personId/guardians": { manager: 403 },
    "POST /api/v1/clubs/:clubId/guardianships/:guardianshipId/end": { manager: 403 },
    "GET /api/v1/clubs/:clubId/duplicates": { manager: 403 },
    "GET /api/v1/people/:personId/consents": { manager: 404 },
    "PUT /api/v1/people/:personId/consents/:purpose": { manager: 404 },
    "DELETE /api/v1/people/:personId/consents/:purpose": { manager: 404 },
    "GET /api/v1/groups/:groupId/consents": { manager: 403 },
    "GET /api/v1/people/:personId/history": { manager: 404 },
  };
  const A1_EXPECTED = Object.fromEntries(
    Object.keys(A2_CHANGES).map((k) => [k, { ...MATRIX[k]!.expected }]),
  );
  for (const [endpoint, change] of Object.entries(A2_CHANGES)) {
    MATRIX[endpoint]!.expected = { ...MATRIX[endpoint]!.expected, ...change };
  }

  it("lists only real changes in the table of intended changes (P1.15 A2)", () => {
    for (const [endpoint, change] of Object.entries(A2_CHANGES)) {
      for (const [persona, status] of Object.entries(change)) {
        expect(A1_EXPECTED[endpoint]![persona as MatrixPersona], endpoint).not.toBe(status);
      }
    }
  });

  it("covers every endpoint that has a permission", () => {
    const endpoints = app.app
      .get(EndpointRegistry)
      .all()
      .filter((e) => "permission" in e.access)
      .map((e) => `${e.method} ${e.fullPath}`);
    expect(endpoints.filter((e) => !(e in MATRIX))).toEqual([]);
  });

  for (const [endpoint, { url, expected, body: bodyOf }] of Object.entries(MATRIX)) {
    it(endpoint, async (test) => {
      const body = typeof bodyOf === "function" ? bodyOf() : bodyOf;
      const registered = app.app
        .get(EndpointRegistry)
        .all()
        .some((e) => `${e.method} ${e.fullPath}` === endpoint);
      // Billing routes exist only with BILLING_ENABLED=true (CI runs both).
      if (!registered && /\/(billing|subscription|invoices)/.test(endpoint)) test.skip();
      const actual: Record<string, number> = {};
      for (const persona of MATRIX_PERSONAS) {
        const token = await devToken(personaId(persona));
        const method = endpoint.split(" ")[0] as "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
        const res = await inject({
          method,
          url: url(),
          headers: { authorization: `Bearer ${token}` },
          ...(method === "POST" ? { payload: body ?? { phone: "+46 70 000 00 00" } } : {}),
          ...(method === "PUT" || method === "PATCH" ? { payload: body ?? {} } : {}),
        });
        actual[persona] = res.statusCode;
      }
      expect(actual).toEqual(expected);
    });
  }
});

describe("tenant isolation", () => {
  it("answers 404 to club B for every club A resource, the same as for one that does not exist", async () => {
    const urls = [
      `/api/v1/clubs/${m.clubA.id}`,
      `/api/v1/clubs/${m.clubA.id}/groups`,
      `/api/v1/groups/${m.team.id}`,
      `/api/v1/groups/${m.section.id}/members`,
      `/api/v1/people/${m.member.id}?clubId=${m.clubA.id}`,
      `/api/v1/people/${m.member.id}`,
      `/api/v1/clubs/${m.clubA.id}/members`,
      `/api/v1/clubs/${m.clubA.id}/members/facets`,
      `/api/v1/clubs/${m.clubA.id}/member-exports`,
      `/api/v1/clubs/${m.clubA.id}/member-imports`,
      `/api/v1/clubs/${m.clubA.id}/member-imports/${uuidv7()}`,
      `/api/v1/clubs/${m.clubA.id}/members/${m.child.id}/guardians`,
      `/api/v1/clubs/${m.clubA.id}/duplicates`,
      `/api/v1/me/wards/${m.child.id}/guardians`,
      `/api/v1/clubs/${m.clubA.id}/locations`,
      `/api/v1/clubs/${m.clubA.id}/activities?from=2026-01-01T00:00:00Z&to=2026-12-31T00:00:00Z`,
      `/api/v1/groups/${m.team.id}/activities?from=2026-01-01T00:00:00Z&to=2026-12-31T00:00:00Z`,
      `/api/v1/activities/${m.activityId}`,
      `/api/v1/activity-series/${m.seriesId}`,
      `/api/v1/activities/${m.activityId}/responses/summary`,
      `/api/v1/activities/${m.activityId}/responses`,
      `/api/v1/activities/${m.activityId}/attendance`,
      `/api/v1/activities/${m.activityId}/invitees`,
      `/api/v1/activity-series/${m.seriesId}/invitees`,
      `/api/v1/groups/${m.team.id}/sizes`,
      `/api/v1/clubs/${m.clubA.id}/sizes`,
      `/api/v1/groups/${m.team.id}/dietary`,
      `/api/v1/clubs/${m.clubA.id}/activity-profiles`,
      `/api/v1/groups/${m.team.id}/profile`,
      `/api/v1/groups/${m.team.id}/parts`,
      `/api/v1/clubs/${m.clubA.id}/match-formats`,
      `/api/v1/groups/${m.team.id}/match-formats`,
      `/api/v1/clubs/${m.clubA.id}/match-formats/volleyball/rules`,
      `/api/v1/groups/${m.team.id}/works`,
      `/api/v1/activities/${m.activityId}/works`,
      `/api/v1/clubs/${m.clubA.id}/locations/${m.locationId}/booking-setup`,
      `/api/v1/clubs/${m.clubA.id}/booking-places`,
      `/api/v1/clubs/${m.clubA.id}/booking-places/${bookingPlaceId}/calendar?from=2030-05-01&to=2030-05-07`,
      `/api/v1/clubs/${m.clubA.id}/booking-requests`,
      `/api/v1/groups/${m.team.id}/booking-requests`,
      `/api/v1/booking-requests/${bookingRequestId}`,
      `/api/v1/clubs/${m.clubA.id}/training-items`,
      `/api/v1/clubs/${m.clubA.id}/training-items/${uuidv7()}`,
      `/api/v1/activities/${m.activityId}/training-plans`,
      `/api/v1/activity-series/${m.seriesId}/training-plans`,
      `/api/v1/clubs/${m.clubA.id}/badges`,
      `/api/v1/groups/${m.team.id}/badge-awards`,
      `/api/v1/people/${m.child.id}/badges?clubId=${m.clubA.id}`,
      `/api/v1/clubs/${m.clubA.id}/look`,
      `/api/v1/clubs/${m.clubA.id}/public-site`,
      `/api/v1/clubs/${m.clubA.id}/public-site/preview`,
      `/api/v1/clubs/${m.clubA.id}/public-contacts`,
      `/api/v1/clubs/${m.clubA.id}/public-marks/groups/${m.team.id}`,
      `/api/v1/groups/${m.team.id}/public-page`,
      `/api/v1/groups/${m.team.id}/public-posts`,
      `/api/v1/clubs/${m.clubA.id}/public-posts`,
      `/api/v1/public-posts/${publicPostId}`,
      `/api/v1/activities/${m.activityId}/match`,
      `/api/v1/activities/${m.activityId}/match/notes`,
      `/api/v1/groups/${m.team.id}/playing-time`,
      `/api/v1/events/${m.eventId}/dietary`,
      `/api/v1/groups/${m.team.id}/attendance?from=2026-01-01T00:00:00Z&to=2026-12-31T00:00:00Z`,
      `/api/v1/events/${m.eventId}`,
      `/api/v1/events/${m.eventId}/registrations`,
      `/api/v1/groups/${m.team.id}/events`,
    ];
    for (const url of urls) {
      const res = await get(m.outsider.id, url, { mfa: true });
      expect(res.statusCode, url).toBe(404);
    }
    const missing = await get(m.outsider.id, `/api/v1/groups/${uuidv7()}`);
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toMatchObject({
      type: expect.stringContaining("#not-found") as unknown,
    });
  });

  it("answers 403 to someone related to the club who lacks the permission", async () => {
    const res = await get(m.relative.id, `/api/v1/groups/${m.team.id}/members`);
    expect(res.statusCode).toBe(403);
  });
});

describe("reads", () => {
  it("GET /me/clubs lists clubs with membership and roles", async () => {
    const res = await get(m.registrar.id, "/api/v1/me/clubs");
    expect(res.json()).toEqual({
      clubs: [
        expect.objectContaining({
          club: expect.objectContaining({ id: m.clubA.id }) as unknown,
          membership: { status: "active", membershipType: "active" },
          roles: ["registrar"],
        }),
      ],
    });
    const outsiderClubs = (await get(m.operator.id, "/api/v1/me/clubs")).json<{
      clubs: unknown[];
    }>();
    expect(outsiderClubs.clubs).toEqual([]);
  });

  it("GET /me/clubs lists the club-level permissions, locale and time zone", async () => {
    const permissions = async (personId: string) =>
      (await get(personId, "/api/v1/me/clubs")).json<{
        clubs: { club: { defaultLocale: string; timeZone: string }; permissions: string[] }[];
      }>().clubs[0];
    expect((await permissions(m.registrar.id))?.permissions).toEqual([
      "club.read",
      "club.roles.read",
      "club.members.read",
      "club.members.manage",
      "club.members.export",
      "club.members.add",
      "club.members.import",
      "club.activities.read",
      "club.events.read",
      "club.guardians.manage",
      "club.waitlists.read",
      "club.join_requests.manage",
      "club.invitations.manage",
      "club.chats.direct",
      "club.privacy.cases.ask",
      "club.documents.read",
      // Given to the registrar by the matrix scenario (P2.4).
      "club.governing_documents.manage",
      "club.governing_documents.adopt",
      // Taking members' pictures away (P3.3; the template role's rows come before the scenario's).
      "club.people.pictures.remove",
      // Grant reports and background checks (P2.7).
      "club.grants.read",
      "club.grants.report",
      // Following the club's fees (P3.7).
      "club.fees.read",
      "club.activity_profiles.read",
      "club.bookings.read",
      "club.bookings.rent",
      "club.background_checks.manage",
      "club.background_checks.read",
      "club.background_checks.verify",
    ]);
    // Listed without a second factor; the endpoints ask for it.
    expect((await permissions(m.manager.id))?.permissions).toEqual(
      expect.arrayContaining(["club.settings.update", "club.roles.manage", "club.members.read"]),
    );
    const member = await permissions(m.member.id);
    expect(member?.permissions).toEqual([
      "club.read",
      "club.events.read",
      "club.chats.direct",
      "club.privacy.cases.ask",
      "club.documents.read",
      "club.activity_profiles.read",
      "club.bookings.rent",
    ]);
    expect(member?.club).toMatchObject({ defaultLocale: "sv-SE", timeZone: "Europe/Stockholm" });
  });

  it("GET /me/groups lists my groups and my wards' groups with functions", async () => {
    type MyGroups = {
      groups: { group: { id: string }; club: { id: string }; functions: string[] }[];
      wards: { personId: string; groups: { group: { id: string } }[] }[];
    };
    const coach = (await get(m.coach.id, "/api/v1/me/groups")).json<MyGroups>();
    expect(coach.groups).toEqual([
      expect.objectContaining({
        group: expect.objectContaining({ id: m.team.id }) as unknown,
        club: expect.objectContaining({ id: m.clubA.id }) as unknown,
        functions: ["head_coach"],
      }),
    ]);
    expect(coach.wards).toEqual([]);

    const parent = (await get(m.parent.id, "/api/v1/me/groups")).json<MyGroups>();
    expect(parent.groups).toEqual([]);
    expect(parent.wards).toEqual([
      { personId: m.child.id, groups: [expect.objectContaining({ functions: ["member"] })] },
    ]);
    expect(parent.wards[0]!.groups[0]!.group.id).toBe(m.team.id);

    // Viewing as the child: the child's own groups.
    const asChild = (
      await get(m.parent.id, "/api/v1/me/groups", { headers: { "x-on-behalf-of": m.child.id } })
    ).json<MyGroups>();
    expect(asChild.groups.map((g) => g.group.id)).toEqual([m.team.id]);
    expect(asChild.wards).toEqual([]);
  });

  it("GET /clubs/:clubId lists the managers; GET /groups/:groupId the visible owners", async () => {
    const club = (await get(m.member.id, `/api/v1/clubs/${m.clubA.id}`)).json<{
      managers: { id: string }[];
    }>();
    expect(club.managers.map((p) => p.id)).toEqual([m.manager.id]);
    const section = (await get(m.member.id, `/api/v1/groups/${m.section.id}`)).json<{
      name: string;
      owners: { id: string; protected: boolean }[];
    }>();
    expect(section.name).toBe("Fotboll");
    expect(section.owners.map((p) => p.id)).toEqual([m.owner.id]);
  });

  it("PATCH /clubs/:clubId/settings and PUT phone-numbers (with MFA) show in GET /clubs/:clubId (P1.6b)", async () => {
    const send = async (method: "PATCH" | "PUT", url: string, payload: object) =>
      inject({
        method,
        url,
        payload,
        headers: { authorization: `Bearer ${await devToken(m.manager.id, { mfa: true })}` },
      });
    const settings = await send("PATCH", `/api/v1/clubs/${m.clubA.id}/settings`, {
      email: "kansli@example.org",
      organizationNumber: "8020000009",
    });
    expect(settings.statusCode).toBe(200);
    expect(settings.json()).toMatchObject({ organizationNumber: "802000-0009" });
    const bad = await send("PATCH", `/api/v1/clubs/${m.clubA.id}/settings`, {
      organizationNumber: "802000-0008",
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json()).toMatchObject({ detail: "invalid_organization_number" });
    const phones = await send("PUT", `/api/v1/clubs/${m.clubA.id}/phone-numbers`, {
      numbers: [
        { label: "Kansli", number: "+46 8 000 00 00" },
        { label: "Kiosk", number: "+46 70 000 00 01" },
      ],
    });
    expect(phones.statusCode).toBe(200);
    const club = (await get(m.member.id, `/api/v1/clubs/${m.clubA.id}`)).json<{
      email: string;
      phoneNumbers: { label: string; number: string }[];
    }>();
    expect(club.email).toBe("kansli@example.org");
    expect(club.phoneNumbers.map((p) => p.label)).toEqual(["Kansli", "Kiosk"]);
  });

  it("GET /me/wards lists wards with rights", async () => {
    const res = (await get(m.relative.id, "/api/v1/me/wards")).json<{
      wards: { person: { id: string }; kind: string; rights: string[] }[];
    }>();
    expect(res.wards).toEqual([
      expect.objectContaining({ kind: "relative", rights: ["view_schedule"] }),
    ]);
    expect(res.wards[0]!.person.id).toBe(m.child.id);
  });

  it("GET /clubs/:clubId/groups pages by name; archived groups only for managers", async () => {
    const archived = await s.groups.createGroup(m.clubA.ctx, { name: "Old", kind: "team" });
    await s.memberships.archiveGroup(m.clubA.ctx, archived.id);
    const names = async (personId: string, query = "") =>
      (await get(personId, `/api/v1/clubs/${m.clubA.id}/groups${query}`)).json<{
        items: { name: string; id: string }[];
        nextCursor: string | null;
      }>();
    expect((await names(m.member.id)).items.map((g) => g.name)).toEqual([
      "F2016",
      "Fotboll",
      "P2014",
    ]);
    expect((await names(m.manager.id)).items.map((g) => g.name)).toContain("Old");
    const first = await names(m.member.id, "?limit=2");
    expect(first.items).toHaveLength(2);
    const second = await names(m.member.id, `?limit=2&cursor=${first.nextCursor}`);
    expect(second.items.map((g) => g.name)).toEqual(["P2014"]);
    expect(second.nextCursor).toBeNull();
    const bad = await get(m.member.id, `/api/v1/clubs/${m.clubA.id}/groups?cursor=${uuidv7()}`);
    expect(bad.statusCode).toBe(400);
  });

  it("GET /groups/:groupId/members pages by name with a total count", async () => {
    const first = (await get(m.manager.id, `/api/v1/groups/${m.team.id}/members?limit=2`)).json<{
      items: { person: { id: string } }[];
      nextCursor: string;
      totalCount: number;
    }>();
    expect(first.items).toHaveLength(2);
    expect(first.totalCount).toBe(4);
    const rest = (
      await get(m.manager.id, `/api/v1/groups/${m.team.id}/members?cursor=${first.nextCursor}`)
    ).json<{ items: { person: { id: string } }[]; nextCursor: string | null }>();
    expect(rest.items).toHaveLength(2);
    expect(rest.nextCursor).toBeNull();
    const ids = [...first.items, ...rest.items].map((i) => i.person.id).sort();
    expect(ids).toEqual([m.coach.id, m.member.id, m.protectedMember.id, m.child.id].sort());
  });

  it("filters profile fields by relationship", async () => {
    await s.profiles.updateProfile(m.clubA.ctx, m.member.id, { sharedFields: ["phone"] });
    await s.people.updateProfile(actor(m.member.id), m.member.id, { phone: "+46 70 111 11 11" });
    const profile = async (viewer: string, personId: string) =>
      (await get(viewer, `/api/v1/people/${personId}?clubId=${m.clubA.id}`)).json<
        Record<string, unknown>
      >();

    const asTeammate = await profile(m.coach.id, m.member.id);
    expect(asTeammate).toMatchObject({ birthDate: "1985-04-12", phone: "+46 70 111 11 11" });
    expect(asTeammate).not.toHaveProperty("address");

    const coMember = await profile(m.member.id, m.coach.id);
    expect(Object.keys(coMember)).toEqual(["person"]);

    // Leaders see the guardians of a child, with their phone numbers.
    await s.people.updateProfile(actor(m.parent.id), m.parent.id, { phone: "+46 70 222 22 22" });
    const child = await profile(m.coach.id, m.child.id);
    expect(child.guardians).toHaveLength(2);
    expect(child.guardians).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "parent", phone: "+46 70 222 22 22" }),
        expect.objectContaining({ kind: "relative" }),
      ]),
    );
    const asRegistrar = await profile(m.registrar.id, m.child.id);
    expect(asRegistrar).toMatchObject({
      club: { membership: { status: "active", membershipType: "active" } },
    });
    // P1.15 A2: the club manager reads the register, not its details (no
    // birth date or groups); P2.7d (ADR 0057): but the contact details, to
    // change them, and the login email (null: the child has no login).
    const asManager = await profile(m.manager.id, m.child.id);
    expect(Object.keys(asManager).sort()).toEqual([
      "address",
      "contactEditable",
      "email",
      "guardians",
      "person",
      "phone",
      "pictureRemoval",
      "protection",
    ]);
    // P3.3: and may take the child's picture away in the club.
    expect(asManager).toMatchObject({
      contactEditable: "club",
      email: null,
      pictureRemoval: { via: "club" },
    });
    // The child is reached through the guardians (with their login emails).
    const guardians = (asManager as { guardians?: { kind: string; email?: unknown }[] }).guardians;
    const parentRow = guardians?.find((g) => g.kind === "parent");
    expect(parentRow).toMatchObject({ phone: "+46 70 222 22 22" });
    expect(typeof parentRow?.email).toBe("string");
  });
});

describe("protected identity", () => {
  const rosterIds = async (viewer: string) =>
    (await get(viewer, `/api/v1/groups/${m.team.id}/members`)).json<{
      items: { person: { id: string; protected: boolean } }[];
      totalCount: number;
    }>();

  it("is hidden in member lists for other members, but counted in the total", async () => {
    const roster = await rosterIds(m.member.id);
    expect(roster.items.map((i) => i.person.id)).not.toContain(m.protectedMember.id);
    expect(roster.items).toHaveLength(3);
    expect(roster.totalCount).toBe(4);
    // A guardian of a member sees the same as members.
    expect((await rosterIds(m.parent.id)).items.map((i) => i.person.id)).not.toContain(
      m.protectedMember.id,
    );
  });

  it("is visible with the icon to the coach, the owner of the parent group and the manager", async () => {
    for (const viewer of [m.coach.id, m.owner.id, m.manager.id, m.registrar.id]) {
      const entry = (await rosterIds(viewer)).items.find(
        (i) => i.person.id === m.protectedMember.id,
      );
      expect(entry?.person.protected, viewer).toBe(true);
    }
  });

  it("is visible to the person themselves and to their guardian", async () => {
    const own = (await rosterIds(m.protectedMember.id)).items.find(
      (i) => i.person.id === m.protectedMember.id,
    );
    expect(own?.person.protected).toBe(true);

    // The parent protects the child: the parent still sees them, other members do not.
    await s.people.setProtectedIdentity(actor(m.parent.id), m.child.id, true);
    await dispatchPending();
    const asParent = (await rosterIds(m.parent.id)).items.find((i) => i.person.id === m.child.id);
    expect(asParent?.person.protected).toBe(true);
    expect((await rosterIds(m.member.id)).items.map((i) => i.person.id)).not.toContain(m.child.id);
    expect(
      (await get(m.member.id, `/api/v1/people/${m.child.id}?clubId=${m.clubA.id}`)).statusCode,
    ).toBe(404);
    await s.people.setProtectedIdentity(actor(m.parent.id), m.child.id, false);
    await dispatchPending();
  });

  it("applies the club-level flag after the cache is invalidated", async () => {
    const asMember = async () =>
      (await rosterIds(m.member.id)).items.map((i) => i.person.id).includes(m.coach.id);
    expect(await asMember()).toBe(true);
    await s.profiles.setClubProtection(m.clubA.ctx, m.coach.id, true);
    await dispatchPending();
    expect(await asMember()).toBe(false);
    await s.profiles.setClubProtection(m.clubA.ctx, m.coach.id, false);
    await dispatchPending();
    expect(await asMember()).toBe(true);
  });

  it("is filtered by the database view unless the transaction is privileged", async () => {
    const visible = async (viewer: string, viewerPrivileged: boolean) =>
      t.db.withTenant({ ...actor(viewer, m.clubA.id), viewerPrivileged }, async (tx) => {
        const { rows } = await tx.execute<{ person_id: string }>(
          sql`SELECT person_id FROM app.visible_group_members WHERE group_id = ${m.team.id}`,
        );
        return rows.map((r) => r.person_id);
      });
    expect(await visible(m.member.id, false)).not.toContain(m.protectedMember.id);
    expect(await visible(m.protectedMember.id, false)).toContain(m.protectedMember.id);
    expect(await visible(m.member.id, true)).toContain(m.protectedMember.id);
  });

  it("is masked as an actor in history output for those who may not see them", async () => {
    const service = app.app.get(AuthorizationService);
    const presenter = app.app.get(PersonPresenter);
    const people = app.app.get(PeopleService);
    const request = { id: "test", headers: {} } as never;
    const rows = await people.summaries(actor(m.manager.id, m.clubA.id), [
      m.protectedMember.id,
      m.coach.id,
    ]);
    const asMember = await service.forRequest(request, {
      accountId: null,
      personId: m.member.id,
      mfa: false,
      authTime: null,
      sessionId: null,
      dev: true,
    });
    expect(await presenter.presentActors(asMember, m.clubA.id, [...rows, null])).toEqual([
      { kind: "protected" },
      { kind: "person", person: expect.objectContaining({ id: m.coach.id }) as unknown },
      { kind: "system" },
    ]);
    const asCoach = await service.forRequest(request, {
      accountId: null,
      personId: m.coach.id,
      mfa: false,
      authTime: null,
      sessionId: null,
      dev: true,
    });
    const [shown] = await presenter.presentActors(asCoach, m.clubA.id, rows);
    expect(shown).toMatchObject({ kind: "person", person: { protected: true } });
  });

  it("logs every view of a protected person's profile", async () => {
    const res = await get(
      m.coach.id,
      `/api/v1/people/${m.protectedMember.id}?clubId=${m.clubA.id}`,
    );
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ person: { protected: true }, viewsLogged: true });
    // Their own view is not logged.
    await get(m.protectedMember.id, `/api/v1/people/${m.protectedMember.id}?clubId=${m.clubA.id}`);
    // The profile view log (P1.12) replaces the audit event.
    const { rows } = await t.query<{ viewer_person_id: string; club_id: string }>(
      "admin",
      `SELECT viewer_person_id, club_id FROM profile_views WHERE viewed_person_id = $1`,
      [m.protectedMember.id],
    );
    expect(rows).toEqual([{ viewer_person_id: m.coach.id, club_id: m.clubA.id }]);
  });

  it("opens nothing of the club's own pages for an operator with support access", async () => {
    const operator = await buildPerson(s);
    await addOperator(t, operator.id);
    await grantSupportAccess(t, m.clubA, operator.id);
    for (const url of [
      `/api/v1/clubs/${m.clubA.id}`,
      `/api/v1/groups/${m.team.id}/members`,
      `/api/v1/people/${m.protectedMember.id}?clubId=${m.clubA.id}`,
      `/api/v1/clubs/${m.clubA.id}/members`,
    ]) {
      expect((await get(operator.id, url, { mfa: true })).statusCode, url).toBe(404);
    }
  });
});

describe("acting on behalf of a ward", () => {
  const post = async (personId: string, url: string, headers: Record<string, string> = {}) =>
    inject({
      method: "POST",
      url,
      headers: { authorization: `Bearer ${await devToken(personId)}`, ...headers },
      payload: { phone: "+46 70 333 33 33" },
    });

  it("records the guardian as actor and the ward as on-behalf-of in history and audit", async () => {
    const res = await post(m.parent.id, `/api/v1/test-authz/people/${m.child.id}/phone`, {
      [ON_BEHALF_OF_HEADER]: m.child.id,
    });
    expect(res.statusCode).toBe(200);
    const { rows: history } = await t.query<{ actor: string; on_behalf: string }>(
      "admin",
      `SELECT actor_person_id AS actor, on_behalf_of_person_id AS on_behalf FROM history.record_changes
       WHERE table_name = 'public.people' AND record_id = $1 AND 'phone' = ANY (changed_columns)
       ORDER BY changed_at DESC LIMIT 1`,
      [m.child.id],
    );
    expect(history).toEqual([{ actor: m.parent.id, on_behalf: m.child.id }]);
    const { rows: events } = await t.query<{ actor: string; on_behalf: string }>(
      "admin",
      `SELECT actor_person_id AS actor, on_behalf_of_person_id AS on_behalf FROM audit.events
       WHERE resource_id = $1 AND action = 'person.updated' ORDER BY created_at DESC LIMIT 1`,
      [m.child.id],
    );
    expect(events).toEqual([{ actor: m.parent.id, on_behalf: m.child.id }]);
  });

  it("evaluates policies as the ward", async () => {
    const asChild = await get(m.parent.id, "/api/v1/me/clubs", {
      headers: { [ON_BEHALF_OF_HEADER]: m.child.id },
    });
    expect(
      asChild.json<{ clubs: { club: { id: string } }[] }>().clubs.map((c) => c.club.id),
    ).toEqual([m.clubA.id]);
  });

  it("is refused without a guardianship with act_on_behalf", async () => {
    const url = `/api/v1/test-authz/people/${m.child.id}/phone`;
    expect((await post(m.relative.id, url, { [ON_BEHALF_OF_HEADER]: m.child.id })).statusCode).toBe(
      403,
    );
    expect((await post(m.coach.id, url, { [ON_BEHALF_OF_HEADER]: m.child.id })).statusCode).toBe(
      403,
    );
    expect((await post(m.parent.id, url, { [ON_BEHALF_OF_HEADER]: "nope" })).statusCode).toBe(400);
  });
});

describe("cache invalidation", () => {
  it("a role change takes effect on the next request", async () => {
    const person = m.member;
    const url = `/api/v1/clubs/${m.clubA.id}/groups`;
    // Warm the cache: members do not see archived groups.
    const archived = await s.groups.createGroup(m.clubA.ctx, { name: "Archived", kind: "team" });
    await s.memberships.archiveGroup(m.clubA.ctx, archived.id);
    const names = async () =>
      (await get(person.id, url)).json<{ items: { name: string }[] }>().items.map((g) => g.name);
    expect(await names()).not.toContain("Archived");
    expect(await valkey.get(relationshipSetKey(person.id))).not.toBeNull();

    await s.roles.assignRole(m.clubA.ctx, person.id, "registrar");
    const started = performance.now();
    await dispatchPending();
    const latency = performance.now() - started;
    expect(await names()).toContain("Archived");
    expect(latency).toBeLessThan(1_000);

    await s.roles.endRole(m.clubA.ctx, person.id, "registrar");
    await dispatchPending();
    expect(await names()).not.toContain("Archived");
  });

  it("ending a group membership removes access to the roster", async () => {
    const extra = await buildPerson(s);
    await s.memberships.addMember(m.clubA.ctx, extra.id);
    const gm = await s.memberships.addToGroup(m.clubA.ctx, m.otherTeam.id, extra.id);
    await dispatchPending();
    const url = `/api/v1/groups/${m.otherTeam.id}/members`;
    expect((await get(extra.id, url)).statusCode).toBe(200);
    await s.memberships.endGroupMembership(m.clubA.ctx, gm.id);
    await dispatchPending();
    expect((await get(extra.id, url)).statusCode).toBe(403);
  });
});
