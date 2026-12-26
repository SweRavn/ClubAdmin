// SPDX-License-Identifier: AGPL-3.0-only
// Request budgets (docs/performance.md, ADR 0040): what each request the
// apps make costs the database, measured independently of the hardware:
// the number of SQL statements and the database pages (8 KB blocks) they
// read, from pg_stat_statements. Measured on the demo scenario, then again
// after adding 40 load clubs and the club of 10,000 members (about 30 times
// the data): the statements must stay the same and the pages must not grow
// in proportion to the data (at most 2.5 times plus 20 pages for 30 times the
// data: index levels, never a scan). Every endpoint the mobile app calls must
// be listed here (checked against apps/mobile/src).

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { sql } from "@laganda/db";
import type { OperatorAppointment } from "@laganda/db/admin";
import {
  addOperator,
  cheapestCost,
  costDetails,
  createTestDatabase,
  type StatementCost,
  type TestDatabase,
} from "@laganda/db/testing";
import { createKeyring, generateKeyBase64, parseMasterKeys } from "@laganda/server-kit/crypto";
import { mentionToken, publicSiteVersionKey, uuidv7 } from "@laganda/shared";
import type { InjectOptions } from "fastify";
import { Redis } from "ioredis";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { FieldEncryption } from "./platform/crypto/field-encryption.ts";
import { loadDemoData } from "./seed/demodata.ts";
import { seed } from "./seed/runner.ts";
import { DEMO_ACTIVITY_IDS } from "./seed/steps/activities.ts";
import { DEMO_BOOKING_IDS } from "./seed/steps/bookings.ts";
import { DEMO_CARPOOL_IDS } from "./seed/steps/carpools.ts";
import { DEMO_DUTY_IDS } from "./seed/steps/duties.ts";
import { DEMO_MATCH_IDS } from "./seed/steps/matches.ts";
import { DEMO_POST_IDS } from "./seed/steps/public-pages.ts";
import { DEMO_CONCERT_ID } from "./seed/steps/repertoire.ts";
import { SeedClock } from "./seed/time.ts";
import { devToken, TEST_DEV_AUTH_KEY } from "./testing/oidc.ts";
import { createCoreServices } from "./testing/services.ts";
import { createTestApp, NO_RATE_LIMITS, type TestApp } from "./testing/test-app.ts";

const data = loadDemoData();
const key = (k: string) => {
  const found = [...data.personas, ...data.clubs, ...data.groups].find((x) => x.key === k);
  if (!found) throw new Error(`unknown key ${k}`);
  return found.id;
};
const LOAD_CLUBS = 40;
/** The billing-on CI leg (P1.13) measures the billing pages too. */
const BILLING = ["true", "1"].includes((process.env.BILLING_ENABLED ?? "").toLowerCase());

let t: TestDatabase;
let app: TestApp;
/** What the cases of P3.23 send, found again before each request. */
let divided: { id: string; name: string; membershipIds: string[] }[] = [];
/** The concert's programme as seeded (P3.23 part B). */
let concertOrder: { workId: string; note: string | null }[] = [];
let detailed = "";
/** When the seeding was done (forgetBookingHistory). */
let measuringSince = "";
let ids: {
  activity: string;
  iknSession: string;
  series: string;
  event: string;
  programme: string;
  programmeDay: string;
  chat: string;
  message: string;
  folder: string;
  document: string;
  cup: string;
  announcement: string;
  minutes: string;
  assignment: string;
  /** SVK's registrar role (P3.2: a role's holders in the app). */
  role: string;
  /** An upload of Elsa's picture (P3.3). */
  picture: string;
  /** SVK's open fiscal year, last year (adopted, a reopening pending) and a posted voucher (P3.5). */
  year: string;
  lastYear: string;
  voucher: string;
  /** Erik's open request for Maja and Sara's paid payment for Alva (Höstcupen, P3.6). */
  /** "Aftonen"'s sheet music (P3.23 part B). */
  sheet: string;
  work: string;
  /** "Naturen", which nobody in Spejarna has (P3.23 part C). */
  badge: string;
  /** Erik's session, "Fingerslag i trianglar" with a second version, and his upload (P3.13). */
  session: string;
  exercise: string;
  exerciseVersion: string;
  trainingPicture: string;
  /** The session as SVK has shared it (part C). */
  sessionVersion: string;
  sharedItem: string;
  sharedVersion: string;
  sharedSlug: string;
  sharedReport: string;
  /** The next training of F2017's series, which has a plan from the series (P3.13 part B). */
  planned: string;
  sheetVersion: string;
  majaRequest: string;
  alvaPayment: string;
  /** Erik's overdue membership invoice with one reminder (P3.7). */
  erikInvoice: string;
  /** SVK's welcome letter and Peter's welcome to IKN's board (P3.18). */
  welcomeAutomation: string;
  peterMessage: string;
  /** The operators' security message, which FIL has not confirmed (P3.26 part C). */
  platformMessage: string;
  /** Sara's open support case, handled by Selma, and Kari's, which nobody has taken (part D). */
  supportCase: string;
  freeSupportCase: string;
  /** F2017's own reminder, and a fee run waiting to be sent (P3.10). */
  teamAutomation: string;
  previewedRun: string;
};

/** What Johan has asked about his data (P3.31), answered by Mikael. */
let privacyCaseId = "";

interface Case {
  /** "GET /api/v1/me/schedule" as the app writes it (path parameters in braces). */
  route: string;
  /** null: a visitor who is not signed in (the public pages, P3.11). */
  persona: string | null;
  method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  url: () => string;
  body?: () => Record<string, unknown>;
  headers?: () => Record<string, string>;
  /** At most this many SQL statements (transaction control and context settings not counted). */
  statements: number;
  /** At most this many 8 KB pages read (shared buffers hit or read) on the larger data. */
  pages: number;
  /** Pages more than 2.5 times plus 20 that do not grow further (the reason beside it). */
  settled?: number;
  /** The token carries a second factor (club managers' audit log, P1.9). */
  mfa?: boolean;
  /** The caller's address: a route with a limit of its own per address is asked more often than that. */
  from?: () => string;
  /**
   * Puts the data back before each request and once after the last (not
   * measured): a write that cannot repeat, leaving nothing for the other cases.
   */
  reset?: () => Promise<void>;
}

const range = () => {
  const from = new Date(Date.now() - 2 * 3_600_000).toISOString();
  const to = new Date(Date.now() + 28 * 86_400_000).toISOString();
  return `from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}&limit=500`;
};

/** An instant some days from now, for a query string. */
const daysFromNow = (days: number) =>
  encodeURIComponent(new Date(Date.now() + days * 86_400_000).toISOString());

/** Facility booking (P3.15): a local date some days from now, and 57 Saturday mornings of a court. */
const bookingDay = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const bookingSeries = () => {
  const first = 7 + ((6 - new Date().getUTCDay() + 7) % 7);
  return {
    spaceId: DEMO_BOOKING_IDS.court1,
    date: bookingDay(first),
    repeatUntil: bookingDay(first + 54 * 7),
    startTime: "07:00",
    endTime: "08:00",
  };
};

/** The operators' message as Kari gets it: neither read nor confirmed in FIL (P3.26 part C). */
const unreadPlatformMessage = async () => {
  await t.query(
    "admin",
    `WITH r AS (UPDATE platform_message_receipts SET read_at = NULL, confirmed_at = NULL
       WHERE club_id = $1),
     c AS (UPDATE platform_message_clubs SET read_by = 0, confirmed_at = NULL WHERE club_id = $1)
     UPDATE platform_messages SET read_people = 12, confirmed_clubs = sent_clubs - 1`,
    [key("fil")],
  );
};

/** The support cases as seeded, with nothing the cases below wrote (P3.26 part D). */
const supportNote = { reason: "Budget", explanation: "Budget" };
/** Their events (the club's page in the console reads the whole queue) and what the operator did. */
const forgetSupportEvents = async () => {
  await t.query(
    "admin",
    `WITH e AS (DELETE FROM outbox.events
       WHERE type LIKE 'support.case.%' AND created_at > $1 RETURNING id)
     DELETE FROM graphile_worker._private_jobs WHERE payload->>'eventId' IN (SELECT id::text FROM e)`,
    [measuringSince],
  );
  await t.query(
    "admin",
    "DELETE FROM ops.operator_actions WHERE resource_type = 'support_case' AND created_at > $1",
    [measuringSince],
  );
};
/** The job queue as the seed left it (the vacuum gives back the pages at its end). */
const forgetNewJobs = async () => {
  await t.query("admin", "DELETE FROM graphile_worker._private_jobs WHERE created_at > $1", [
    measuringSince,
  ]);
  await t.query("admin", "VACUUM graphile_worker._private_jobs");
};
const forgetSupportWrites = async () => {
  await forgetSupportEvents();
  await t.query("admin", "DELETE FROM support_case_messages WHERE created_at > $1", [
    measuringSince,
  ]);
  await t.query("admin", "DELETE FROM support_case_notes WHERE created_at > $1", [measuringSince]);
  await t.query("admin", "DELETE FROM support_access_grants WHERE created_at > $1", [
    measuringSince,
  ]);
  await t.query("admin", "UPDATE support_access_grants SET revoked_at = NULL WHERE case_id = $1", [
    ids.supportCase,
  ]);
  await t.query(
    "admin",
    `UPDATE support_cases SET status = 'open', closed_at = NULL,
       handled_by_person_id = CASE WHEN id = $1 THEN first_handled_by_person_id END
     WHERE id IN ($1, $2)`,
    [ids.supportCase, ids.freeSupportCase],
  );
};

/** Billing (P1.13, BILLING_ENABLED only): the club's billing page and the operator console. */
const BILLING_CASES: Case[] = [
  {
    route: "GET /api/v1/clubs/{clubId}/subscription",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/subscription`,
    statements: 6,
    pages: 60,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/billing/plans",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/billing/plans`,
    statements: 7,
    pages: 60,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/billing/account",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/billing/account`,
    statements: 2,
    pages: 30,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/invoices",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/invoices`,
    statements: 4,
    pages: 60,
  },
  {
    route: "GET /api/v1/billing/subscriptions",
    persona: "operator",
    method: "GET",
    // A page of three: the cost of a page, never of all clubs.
    url: () => "/api/v1/billing/subscriptions?limit=3",
    statements: 3,
    pages: 60,
    mfa: true,
  },
  {
    route: "GET /api/v1/billing/invoices",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/billing/invoices?limit=3",
    statements: 4,
    pages: 60,
    mfa: true,
  },
];

/** The requests of the apps, with their budgets. */
/** An award that is given before it is taken back. */
const DEMO_AWARD_ID = "0199a000-0000-7000-8025-000000000001";

/** "Aftonen" as seeded (P3.23 part B): in the repertoire, with its sheet music. */
const resetWork = async () => {
  await t.query(
    "admin",
    "UPDATE repertoire_works SET archived_at = NULL, minutes = 4 WHERE id = $1",
    [ids.work],
  );
  await t.query(
    "admin",
    `INSERT INTO repertoire_work_documents (club_id, work_id, document_id)
     SELECT $1, $2, $3 WHERE NOT EXISTS
       (SELECT FROM repertoire_work_documents WHERE work_id = $2 AND document_id = $3)`,
    [key("smf"), ids.work, ids.sheet],
  );
};

/** The public page's cached answers are old at the next request (P3.11). */
async function resetPublicPage(): Promise<void> {
  const valkey = new Redis(process.env.VALKEY_URL ?? "redis://127.0.0.1:6379");
  await valkey.incr(publicSiteVersionKey(key("svk")));
  await valkey.quit();
}

/** One of Erik's published posts, with a picture of Elsa (P3.11 part B). */
const POST_SLUG = "budget-1";
const publicPost = { id: "", picture: "" };
let edits = 0;
let visitors = 0;

/**
 * Erik's posts of F2017 (P3.11 part B), published in the past hours
 * `from`..`to`, each about Elsa and Maja and with a picture of Elsa.
 */
async function addPublicPosts(from: number, to: number): Promise<void> {
  // Their history is left out: the budget of the club's own history follows the demo.
  const history = async (on: boolean) => {
    for (const table of [
      "public_posts",
      "public_post_mentions",
      "public_pictures",
      "public_picture_people",
    ]) {
      await t.query(
        "admin",
        `ALTER TABLE ${table} ${on ? "ENABLE" : "DISABLE"} TRIGGER record_history_insert`,
      );
    }
  };
  await history(false);
  const [club, team] = [key("svk"), key("svk-f2017")];
  await t.query(
    "admin",
    `WITH p AS (
       INSERT INTO public_posts (id, club_id, group_id, kind, title, body, author_person_id,
         status, submitted_as, submitted_at, published_at, slug)
       SELECT uuidv7(), $1, $2, 'blog', 'Budget ' || n, $3, $4, 'published', 'group', now(),
         now() - interval '5 days' - n * interval '1 hour', 'budget-' || n
       FROM generate_series($7::int, $8::int) n RETURNING id),
     m AS (
       INSERT INTO public_post_mentions (club_id, post_id, token, person_id)
       SELECT $1, p.id, who, who FROM p, unnest(ARRAY[$5, $6]::uuid[]) who),
     i AS (
       INSERT INTO public_pictures (id, club_id, purpose, post_id, content_type, size, status,
         width, height, visibility, recognisable, alt)
       SELECT uuidv7(), $1, 'post', p.id, 'image/jpeg', 1000, 'ready', 1600, 900, 'shown',
         'picked', 'Budget' FROM p RETURNING id)
     INSERT INTO public_picture_people (club_id, picture_id, person_id) SELECT $1, i.id, $5 FROM i`,
    [
      club,
      team,
      `${mentionToken(key("elsa"))} och ${mentionToken(key("maja"))}`,
      key("erik"),
      key("elsa"),
      key("maja"),
      from,
      to,
    ],
  );
  await history(true);
}

/** Johan's post in Herr senior as he, or whoever reads it, finds it. */
const resetWaitingPost = (status: "draft" | "waiting") => async () => {
  await t.query(
    "admin",
    `UPDATE public_posts SET status = $2, approved_at = NULL, approved_by_person_id = NULL,
       waiting_reason = CASE WHEN $2 = 'waiting' THEN 'needs_approval' END WHERE id = $1`,
    [DEMO_POST_IDS.waitingSenior, status],
  );
};
/** The post and its picture as visitors see them, after the writes below. */
const resetShownPost = async () => {
  await t.query(
    "admin",
    "UPDATE public_posts SET status = 'published', pending = NULL, waiting_reason = NULL WHERE id = $1",
    [publicPost.id],
  );
  await t.query(
    "admin",
    `UPDATE public_pictures SET status = 'ready', visibility = 'shown', held_reason = NULL,
       held_at = NULL, version = 1, width = 1600, height = 900 WHERE id = $1`,
    [publicPost.picture],
  );
  await resetPublicPage();
};
const resetPostPicture = (status: "uploading" | "ready") => async () => {
  await t.query("admin", "UPDATE public_pictures SET status = $2 WHERE id = $1", [
    publicPost.picture,
    status,
  ]);
};

const CASES: Case[] = [
  // Grant reports (P2.7): SVK's LOK report for this half-year, evaluated
  // again (a draft): the club's held sessions by its date index, who was
  // present, the people's data and memberships by key, one upsert.
  {
    route: "GET /api/v1/clubs/{clubId}/grants/report",
    persona: "anna",
    method: "GET",
    url: () => {
      const now = new Date();
      const period = `${now.getUTCFullYear()}-${now.getUTCMonth() < 6 ? 1 : 2}`;
      return `/api/v1/clubs/${key("svk")}/grants/report?pluginId=se.rf.lok&scheme=lok&period=${period}`;
    },
    statements: 15,
    pages: 450,
  },
  // Bookkeeping (P3.5, web): SVK's books as Sara (treasurer). Its year of
  // about thirty vouchers; each by the club's and the year's indexes.
  {
    route: "GET /api/v1/clubs/{clubId}/accounting/fiscal-years",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/accounting/fiscal-years`,
    // 2 statements, 6→6 pages.
    statements: 2,
    pages: 30,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/accounting/vouchers",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/accounting/vouchers?fiscalYearId=${ids.year}`,
    // a page of 50 with their totals by the year's index: 2 statements, 70→70 pages.
    // P3.8: the demo's cash desk vouchers (series K, lines with cost centres)
    // and contribution payments (series B) are on the page: 172→132 pages.
    statements: 2,
    pages: 180,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/accounting/vouchers/{voucherId}",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/accounting/vouchers/${ids.voucher}`,
    // the voucher, lines, attachments and people by key: 5 statements, 15→16 pages.
    statements: 5,
    pages: 40,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/accounting/reports/trial-balance",
    persona: "sara",
    method: "GET",
    url: () =>
      `/api/v1/clubs/${key("svk")}/accounting/reports/trial-balance?fiscalYearId=${ids.year}`,
    // the year's lines by its index: 3 statements, 12→12 pages.
    statements: 3,
    pages: 40,
  },
  // The chart, cost centres and projects (2026-12-26): the club's rows by its
  // indexes; writes repeat after a reset.
  {
    route: "GET /api/v1/clubs/{clubId}/accounting/accounts",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/accounting/accounts?limit=100&q=4`,
    // 10→11 pages.
    statements: 2,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/accounting/objects",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/accounting/objects`,
    // 2→2 pages.
    statements: 2,
    pages: 10,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/accounting/accounts",
    persona: "sara",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/accounting/accounts`,
    body: () => ({ number: "4999", name: "Budget" }),
    // 56→52 pages.
    statements: 6,
    pages: 85,
    reset: async () => {
      await t.query(
        "admin",
        "DELETE FROM accounting_accounts WHERE number = '4999' AND name = 'Budget'",
      );
    },
  },
  {
    route: "POST /api/v1/clubs/{clubId}/accounting/group-cost-centres",
    persona: "kari",
    method: "POST",
    url: () => `/api/v1/clubs/${key("fil")}/accounting/group-cost-centres`,
    body: () => ({ groupIds: [key("fil-veteran"), key("fil-j2014")] }),
    // Two groups at once: 64→68 pages.
    statements: 6,
    pages: 100,
    reset: async () => {
      await t.query("admin", "DELETE FROM accounting_objects WHERE group_id = $1", [
        key("fil-veteran"),
      ]);
    },
  },
  {
    route: "GET /api/v1/clubs/{clubId}/accounting/fiscal-years/{fiscalYearId}/reopenings",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/accounting/fiscal-years/${ids.lastYear}/reopenings`,
    // the request, its signatures and people: 5 statements, 13→16 pages.
    statements: 5,
    pages: 40,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/accounting/reopening-signers",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/accounting/reopening-signers`,
    // the club's role assignments and permissions, the people: 3 statements, 76→80 pages.
    statements: 3,
    pages: 120,
  },
  // Club budgets (P3.10, ADR 0076): SVK's budget for its open year, followed
  // in the books' monthly sums, and IK Norrbacka's, followed in what the
  // modules report (made before its books were turned on), read by whole
  // months through each module's club and date index.
  {
    route: "GET /api/v1/clubs/{clubId}/budgets",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/budgets`,
    // a page with their versions: 1 statement, 2→2 pages.
    statements: 1,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/budget-categories",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/budget-categories`,
    // 1 statement, 1→1 pages.
    statements: 1,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/budget-versions/{versionId}/lines",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/budget-versions/${clubBudgets.svk}/lines`,
    // the version and a page of its lines: 2 statements, 3→3 pages.
    statements: 2,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/budget-versions/{versionId}/sheet",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/budget-versions/${clubBudgets.svk}/sheet?unit=club`,
    // version, budget, lines, accounts, cost centres and groups: 7 statements, 14→15 pages.
    statements: 7,
    pages: 40,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/budget-versions/{versionId}/follow-up",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/budget-versions/${clubBudgets.svk}/follow-up`,
    // version, budget, tree, lines, accounts and the year's monthly sums, beside
    // the first adopted version's lines: 13 statements, 32→33 pages.
    statements: 13,
    pages: 70,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/budget-versions/{versionId}/follow-up (no books)",
    persona: "peter",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/budget-versions/${clubBudgets.ikn}/follow-up`,
    // as above with each module's sums instead of the books': 12 statements, 72→45 pages.
    // P3.9: one more module, the buy-outs (13 statements, 73→51 pages).
    statements: 13,
    pages: 140,
  },
  {
    route: "GET /api/v1/groups/{groupId}/budget",
    persona: "peter",
    method: "GET",
    url: () => `/api/v1/groups/${key("ikn-p2012")}/budget`,
    // the group, the budget of today, its follow-up and the drafts: 17 statements, 102→101 pages.
    // P3.9: one more module, the buy-outs (18 statements, 103→105 pages).
    statements: 18,
    pages: 200,
  },
  {
    route: "GET /api/v1/groups/{groupId}/budget-versions/{versionId}/lines",
    persona: "peter",
    method: "GET",
    url: () => `/api/v1/groups/${key("ikn-p2012")}/budget-versions/${clubBudgets.iknDraft}/lines`,
    // 6 statements, 30→54 pages.
    statements: 6,
    pages: 90,
  },
  {
    route: "PUT /api/v1/groups/{groupId}/budget-versions/{versionId}/lines",
    persona: "peter",
    method: "PUT",
    url: () => `/api/v1/groups/${key("ikn-p2012")}/budget-versions/${clubBudgets.iknDraft}/lines`,
    body: () => ({ lines: [{ categoryId: clubBudgets.category, amountMinor: 100_000 }] }),
    // one upsert for all lines, the audit event: 9 statements, 60→87 pages.
    statements: 9,
    pages: 140,
  },
  // "Väntar på min signatur": Mikael (SVK's auditor) is asked to sign.
  {
    route: "GET /api/v1/me/reopening-requests",
    persona: "mikael",
    method: "GET",
    url: () => "/api/v1/me/reopening-requests",
    // the caller's signatures across clubs: 1 statement, 10→14 pages.
    statements: 1,
    pages: 40,
  },
  // Volunteer duties (P2.6): the kiosk and score table at P2012's home match,
  // Anna signed up for Oskar and Ahmed's shift offered to another family.
  {
    route: "GET /api/v1/activities/{activityId}/duty-shifts",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/activities/${DEMO_DUTY_IDS.homeMatch}/duty-shifts`,
    // P2.8: the club's rules and the staff's checks for the "Sekretariat" shift
    // (two statements whatever the number of shifts): 9 statements, 76→128 pages.
    statements: 9,
    pages: 200,
  },
  {
    route: "GET /api/v1/me/duties",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/me/duties?clubId=${key("ikn")}`,
    // P2.8: as the activity's shifts, two statements for the background checks.
    // P3.9: buying out: the family's buy-outs, planned shifts and the currency (56→81 pages).
    statements: 17,
    pages: 120,
  },
  // Planning duty shifts and attesting claims in the app (P3.2 part C).
  {
    route: "GET /api/v1/clubs/{clubId}/groups/{groupId}/duty-shifts",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/groups/${key("ikn-p2012")}/duty-shifts?${dutyPeriod()}`,
    // P2012's shifts with their people and the staff's checks: 7 statements, 63→117 pages.
    statements: 7,
    pages: 160,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/duty-shifts",
    persona: "karin",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/duty-shifts?${dutyPeriod()}`,
    // IKN has no shifts of its own (2 statements, 2→3 pages); by the club's index.
    statements: 2,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/duty-types",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/duty-types`,
    // The club's catalogue: 2 statements, 2→3 pages.
    statements: 2,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/expense-claims",
    persona: "peter",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/expense-claims?status=submitted&limit=50`,
    // Anna's claim waiting for attest with its lines. P3.9: receipts and the
    // desks a claim may be charged to: 4 statements, 19→38 pages.
    // The projects and cost centres to choose from: 5 statements, 41 pages.
    statements: 5,
    pages: 65,
  },
  // Car pools (P2.5): Saturday's away match of IK Norrbacka P2012 with two
  // cars there and back; Ahmed drives one and his son has seats in Anna's.
  {
    route: "GET /api/v1/activities/{activityId}/carpool",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/activities/${DEMO_CARPOOL_IDS.awayMatch}/carpool`,
    // P2.7f: the caller's own minutes for the way home (their account).
    // P2.8: three more leaders in P2012 (168→261 pages).
    statements: 8,
    pages: 300,
  },
  // P2.7c: "Mitt schema" asks per club for its activities' car pools: the
  // activities, Ahmed's wards, his family on their rosters, their facts, the
  // cars (and the drivers' summaries), whatever the number of cars.
  {
    route: "GET /api/v1/clubs/{clubId}/carpool-summaries",
    persona: "ahmed",
    method: "GET",
    url: () =>
      `/api/v1/clubs/${key("ikn")}/carpool-summaries?activityIds=${DEMO_CARPOOL_IDS.awayMatch}`,
    // Measured 6 statements, 60→64 pages.
    statements: 6,
    pages: 100,
  },
  // Background checks (P2.8): IKN's follow-up (Karin, club manager), its
  // requirements, and Ahmed's own status. The overview reads the club's
  // roles that need a check and their holders (by their indexes), never
  // other clubs' data.
  {
    route: "GET /api/v1/clubs/{clubId}/background-checks/overview",
    persona: "karin",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/background-checks/overview`,
    // The rules, the holders with their records, the people's summaries: 3, 29→40 pages.
    statements: 3,
    pages: 90,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/background-checks/requirements",
    persona: "karin",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/background-checks/requirements`,
    // The rules, the roles, the duty types: 3 statements, 6→8 pages.
    statements: 3,
    pages: 30,
  },
  {
    route: "GET /api/v1/me/background-checks",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/me/background-checks?clubId=${key("ikn")}`,
    // One's roles and records, the role names, the verifiers: 3, 15→22 pages.
    statements: 3,
    pages: 50,
  },
  // Programmes (P2.9): one programme's header, days and places; one day of
  // it from (programme_id, starts_at); my family's coming programmes.
  {
    route: "GET /api/v1/clubs/{clubId}/programmes/{programmeId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/programmes/${ids.programme}`,
    statements: 14,
    pages: 200,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/programmes/{programmeId}/timeline",
    persona: "erik",
    method: "GET",
    url: () =>
      `/api/v1/clubs/${key("svk")}/programmes/${ids.programme}/timeline?day=${ids.programmeDay}`,
    statements: 10,
    pages: 200,
  },
  {
    route: "GET /api/v1/me/programmes",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/me/programmes?clubId=${key("svk")}`,
    statements: 4,
    pages: 60,
  },
  {
    route: "GET /api/v1/me/carpool-settings",
    persona: "ahmed",
    method: "GET",
    url: () => "/api/v1/me/carpool-settings",
    // Measured 2 statements, 4→6 pages.
    statements: 2,
    pages: 20,
  },
  // P2.7g: the app's group page (coming activities, who manages them), the
  // activity form's places, "Närvaro" (a group's sessions in the lock window)
  // and the announcement's reach before sending.
  {
    route: "GET /api/v1/groups/{groupId}/activities",
    persona: "erik",
    method: "GET",
    url: () =>
      `/api/v1/groups/${key("svk-f2017")}/activities?from=${daysFromNow(0)}&to=${daysFromNow(28)}&limit=50`,
    // The activities, their places, groups and answers' counts: 8 statements, 263→522 pages.
    // P2.10: the call-ups' branch of the schedule (ad hoc guests, revocations).
    // P2.10: the demo's activity and the Tuesday series now have a call-up (who is called up, per member).
    statements: 8,
    pages: 850,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/locations",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/locations?limit=200&usage=false`,
    // Without the use counts (usage=false): one statement.
    statements: 1,
    pages: 10,
  },
  // P3.33 part D: the kind a new activity starts with (the group's newest, by
  // its index), and how many a cancellation is told to (a function by index).
  {
    route: "GET /api/v1/groups/{groupId}/activity-defaults",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/activity-defaults`,
    // Measured 49→77 pages.
    statements: 2,
    pages: 90,
  },
  {
    route: "GET /api/v1/activities/{activityId}/cancellation",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/activities/${ids.activity}/cancellation`,
    // Measured 93→165 pages.
    statements: 4,
    pages: 190,
  },
  {
    // The sheet where the club tells parents (IKN): who hears about each child.
    route: "GET /api/v1/activities/{activityId}/attendance (absence notices)",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/activities/${ids.iknSession}/attendance`,
    // Measured 195→283 pages.
    statements: 9,
    pages: 320,
  },
  {
    route: "GET /api/v1/groups/{groupId}/attendance",
    persona: "erik",
    method: "GET",
    url: () =>
      `/api/v1/groups/${key("svk-f2017")}/attendance?from=${daysFromNow(-30)}&to=${daysFromNow(0)}&limit=1`,
    // The sessions and their marks; the member statistics' page is one person
    // (limit=1). Measured 16 statements, 230→534 pages; P2.8: 17, 250→599.
    // P3.34: who lacks a mark, in the statement that says what has any: 17, 348→632.
    statements: 17,
    pages: 660,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/groups/{groupId}/announcements/preview",
    persona: "sara",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/groups/${key("svk-f2017")}/announcements/preview`,
    body: () => ({ audience: [{ kind: "group", groupId: key("svk-f2017") }] }),
    // The group's people and their guardians by index (0058): 49→81 pages.
    statements: 2,
    pages: 120,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/announcements/preview",
    persona: "sara",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/announcements/preview`,
    body: () => ({ audience: [{ kind: "club" }] }),
    // Measured 50→68 pages.
    statements: 1,
    pages: 100,
  },
  {
    route: "GET /api/v1/me/carpools",
    persona: "ahmed",
    method: "GET",
    url: () => "/api/v1/me/carpools",
    // Per club of the caller and their wards, offers and bookings by the
    // person indexes: measured 44→81 pages (CI, 2026-12-06).
    statements: 2,
    pages: 120,
  },
  // Match documentation (P3.22): Ahmed's match two days ago, today's match
  // and the lists to choose from. The log is read whole, one index range; the
  // squad from the attendance, the numbers from the team's roster.
  {
    route: "GET /api/v1/activities/{activityId}/match",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/activities/${DEMO_MATCH_IDS.thisWeek}/match`,
    // Measured 134→213 pages.
    statements: 11,
    pages: 260,
  },
  {
    route: "PUT /api/v1/activities/{activityId}/match",
    persona: "ahmed",
    method: "PUT",
    url: () => `/api/v1/activities/${DEMO_MATCH_IDS.today}/match`,
    body: () => ({
      format: { key: "football_7" },
      formation: { key: "football_7-2-3-1" },
    }),
    // Measured 199→284 pages; with the team's profile (P3.23), read by the
    // write and by the answer, 254→360.
    statements: 18,
    pages: 410,
    reset: async () => {
      await t.query("admin", "DELETE FROM match_records WHERE activity_id = $1", [
        DEMO_MATCH_IDS.today,
      ]);
    },
  },
  {
    route: "POST /api/v1/activities/{activityId}/match/events",
    persona: "ahmed",
    method: "POST",
    url: () => `/api/v1/activities/${DEMO_MATCH_IDS.thisWeek}/match/events`,
    // A substitution as the app sends it, stored with the minutes that follow.
    body: () => ({
      deviceId: uuidv7(),
      sentAt: new Date().toISOString(),
      events: [
        {
          id: uuidv7(),
          tool: "playing_time",
          type: "lineup_changed",
          payload: { changes: [{ positionId: "st", personId: key("oskar") }] },
          replacesEventId: null,
          occurredAt: new Date(Date.now() - 2 * 86_400_000 + 3_600_000).toISOString(),
        },
      ],
    }),
    // Measured 127→196 pages.
    statements: 12,
    pages: 250,
  },
  // Part B: his notes at the match (one range of its index), a new one, and
  // the season from the derived minutes, never from the log.
  {
    route: "GET /api/v1/activities/{activityId}/match/notes",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/activities/${DEMO_MATCH_IDS.thisWeek}/match/notes`,
    // Measured 57→104 pages.
    // P3.23: the team's profile and the club's tools in one statement.
    statements: 6,
    pages: 145,
  },
  {
    route: "PUT /api/v1/activities/{activityId}/match/notes/{noteId}",
    persona: "ahmed",
    method: "PUT",
    url: () => `/api/v1/activities/${DEMO_MATCH_IDS.thisWeek}/match/notes/${uuidv7()}`,
    body: () => ({
      text: "Bra press",
      occurredAt: new Date(Date.now() - 2 * 86_400_000 + 3_600_000).toISOString(),
      sentAt: new Date().toISOString(),
    }),
    // Measured 86→137 pages; with the team's profile (P3.23) 111→173.
    statements: 8,
    pages: 200,
  },
  // The guide for new clubs (ADR 0087), read by the club page of its administrators.
  {
    route: "GET /api/v1/clubs/{clubId}/setup",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/setup`,
    statements: 1,
    pages: 10,
  },
  // The club's own look (ADR 0092). Everyone reads it with GET /me/clubs.
  {
    route: "GET /api/v1/clubs/{clubId}/look",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/look`,
    statements: 1,
    pages: 30,
  },
  {
    route: "PUT /api/v1/clubs/{clubId}/look",
    // Another club than the audit log's (below), whose latest page it would move.
    persona: "lars",
    method: "PUT",
    url: () => `/api/v1/clubs/${key("fil")}/look`,
    body: () => ({ variant: "water" }),
    statements: 6,
    pages: 60,
  },
  // Activity profiles (P3.23, ADR 0073).
  {
    route: "GET /api/v1/clubs/{clubId}/activity-profiles",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/activity-profiles`,
    // The club, its own profiles and its tool settings by their indexes.
    statements: 3,
    pages: 30,
  },
  {
    route: "GET /api/v1/groups/{groupId}/profile",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/groups/${key("ikn-p2012")}/profile`,
    // The check of who may see the group, then its profile: 49→85 pages.
    statements: 2,
    pages: 110,
  },
  {
    route: "GET /api/v1/groups/{groupId}/parts",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/groups/${key("ikn-p2012")}/parts`,
    // The parts, the group's members and their names.
    statements: 5,
    pages: 400,
  },
  {
    route: "PUT /api/v1/groups/{groupId}/profile",
    persona: "goran",
    method: "PUT",
    url: () => `/api/v1/groups/${key("ikn-f2015")}/profile`,
    body: () => ({ profile: { key: "football" } }),
    // Measured 81→103 pages.
    statements: 6,
    pages: 130,
    reset: async () => {
      await t.query(
        "admin",
        "UPDATE groups SET profile_key = NULL, profile_id = NULL WHERE id = $1",
        [key("ikn-f2015")],
      );
    },
  },
  {
    route: "PUT /api/v1/groups/{groupId}/parts",
    persona: "ahmed",
    method: "PUT",
    url: () => `/api/v1/groups/${key("ikn-p2012")}/parts`,
    // One member to the other part, as a tap in the app does.
    body: () => ({ parts: divided }),
    // The division as it was and as it is, with the members' names: 292→642 pages.
    statements: 11,
    pages: 750,
    reset: async () => {
      const { rows } = await t.query<{ id: string; name: string; moved: string }>(
        "admin",
        `SELECT p.id, p.name, (SELECT m.id FROM group_memberships m
           WHERE m.group_id = p.group_id AND m.person_id = $2 AND m.valid_to IS NULL) AS moved
         FROM group_parts p WHERE p.group_id = $1 ORDER BY p.sort_order`,
        [key("ikn-p2012"), key("liam")],
      );
      const [red, white] = [rows[0]!, rows[1]!];
      await t.query(
        "admin",
        "UPDATE group_part_members SET part_id = $1 WHERE membership_id = $2",
        [white.id, white.moved],
      );
      divided = [
        { id: red.id, name: red.name, membershipIds: [red.moved] },
        { id: white.id, name: white.name, membershipIds: [] },
      ];
    },
  },
  // Repertoire (P3.23 part B): the choir's six works, five with sheet music.
  {
    route: "GET /api/v1/groups/{groupId}/works",
    persona: "aron",
    method: "GET",
    url: () => `/api/v1/groups/${key("smf-strandkoren")}/works?limit=100`,
    // Measured 70→75 pages.
    statements: 5,
    pages: 120,
  },
  {
    route: "POST /api/v1/groups/{groupId}/works",
    persona: "britt",
    method: "POST",
    url: () => `/api/v1/groups/${key("smf-strandkoren")}/works`,
    body: () => ({ title: "Budget", documentIds: [ids.sheet] }),
    // Measured 128→141 pages.
    statements: 9,
    pages: 190,
    reset: async () => {
      await t.query(
        "admin",
        `DELETE FROM repertoire_work_documents WHERE work_id IN
           (SELECT id FROM repertoire_works WHERE title = 'Budget')`,
      );
      await t.query("admin", "DELETE FROM repertoire_works WHERE title = 'Budget'");
    },
  },
  // The training library (P3.13): SVK's seven items and Erik's draft, by the
  // club's index; a session with its six exercises; writing, copying, showing.
  {
    route: "GET /api/v1/clubs/{clubId}/training-items",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/training-items?q=boll&limit=20`,
    // Measured 2→6 pages.
    statements: 1,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/training-items/{itemId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/training-items/${ids.session}`,
    // Measured 8→19 pages.
    statements: 4,
    pages: 35,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/training-items",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/training-items`,
    body: () => ({
      kind: "session",
      title: "Budget",
      language: "sv",
      blocks: [{ minutes: 10, exerciseVersionId: ids.exerciseVersion }],
    }),
    // Measured 90→126 pages.
    statements: 9,
    pages: 190,
    reset: async () => {
      await t.query("admin", "DELETE FROM training_items WHERE title = 'Budget'");
    },
  },
  {
    route: "PUT /api/v1/clubs/{clubId}/training-items/{itemId}",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/clubs/${key("svk")}/training-items/${ids.exercise}`,
    body: () => ({
      ifVersion: ids.exerciseVersion,
      title: "Fingerslag i trianglar",
      language: "sv",
    }),
    // Measured 71→99 pages.
    statements: 10,
    pages: 150,
    reset: async () => {
      await t.query("admin", "UPDATE training_items SET current_version_id = $2 WHERE id = $1", [
        ids.exercise,
        ids.exerciseVersion,
      ]);
      await t.query("admin", "DELETE FROM training_item_versions WHERE item_id = $1 AND id <> $2", [
        ids.exercise,
        ids.exerciseVersion,
      ]);
    },
  },
  {
    route: "PATCH /api/v1/clubs/{clubId}/training-items/{itemId}",
    persona: "erik",
    method: "PATCH",
    url: () => `/api/v1/clubs/${key("svk")}/training-items/${ids.session}`,
    body: () => ({ status: "club" }),
    // Measured 52→75 pages.
    statements: 8,
    pages: 110,
    reset: async () => {
      await t.query("admin", "UPDATE training_items SET status = 'archived' WHERE id = $1", [
        ids.session,
      ]);
      await forgetTrainingEvents();
    },
  },
  {
    route: "DELETE /api/v1/clubs/{clubId}/training-items/{itemId}",
    persona: "erik",
    method: "DELETE",
    url: () => `/api/v1/clubs/${key("svk")}/training-items/${ids.exercise}`,
    // Measured 40→48 pages.
    statements: 3,
    pages: 75,
    reset: async () => {
      await t.query("admin", "UPDATE training_items SET status = 'club' WHERE id = $1", [
        ids.exercise,
      ]);
      await forgetTrainingEvents();
    },
  },
  {
    route: "POST /api/v1/clubs/{clubId}/training-items/{itemId}/copies",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/training-items/${ids.session}/copies`,
    body: () => ({ title: "Budget" }),
    // Measured 220→279 pages.
    statements: 11,
    pages: 400,
    reset: async () => {
      await t.query("admin", "DELETE FROM training_items WHERE title = 'Budget'");
    },
  },
  {
    route: "POST /api/v1/clubs/{clubId}/training-pictures",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/training-pictures`,
    body: () => ({ contentType: "image/png", size: 1000 }),
    // Measured 28→31 pages.
    statements: 2,
    pages: 50,
    reset: async () => {
      await t.query("admin", "DELETE FROM training_pictures WHERE size = 1000");
    },
  },
  {
    route: "POST /api/v1/clubs/{clubId}/training-pictures/{pictureId}/uploaded",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/training-pictures/${ids.trainingPicture}/uploaded`,
    // Measured 47→48 pages.
    statements: 3,
    pages: 75,
    reset: async () => {
      await t.query("admin", "UPDATE training_pictures SET status = 'uploading' WHERE id = $1", [
        ids.trainingPicture,
      ]);
    },
  },
  // Shared between clubs (part C): the newest page by the list's index, SVK's
  // session with its six exercises, a copy of it, and sharing it with them.
  {
    route: "GET /api/v1/shared-training-items",
    persona: "ahmed",
    method: "GET",
    url: () => "/api/v1/shared-training-items?limit=20",
    // Measured 1→4 pages.
    statements: 1,
    pages: 10,
  },
  {
    route: "GET /api/v1/shared-training-items/{sharedItemId}",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/shared-training-items/${ids.sharedItem}`,
    // Measured 27→51 pages.
    statements: 3,
    pages: 75,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/training-items/from-shared",
    persona: "ahmed",
    method: "POST",
    url: () => `/api/v1/clubs/${key("ikn")}/training-items/from-shared`,
    body: () => ({ sharedVersionId: ids.sharedVersion, title: "Budget" }),
    // Measured 322→402 pages.
    statements: 11,
    pages: 600,
    reset: async () => {
      await t.query("admin", "DELETE FROM training_items WHERE title = 'Budget'");
      await forgetTrainingEvents();
    },
  },
  {
    // Under another licence: everything is written anew.
    route: "POST /api/v1/clubs/{clubId}/training-items/{itemId}/publication",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/training-items/${ids.session}/publication`,
    body: () => ({
      ifVersion: ids.sessionVersion,
      reach: "public",
      licence: "cc-by-sa-4.0",
      confirmRights: true,
      confirmNoNames: true,
      confirmPicturesShowNobody: true,
    }),
    // Measured 281→558 pages.
    statements: 19,
    pages: 835,
    reset: async () => {
      // The showing case above leaves it archived.
      await t.query("admin", "UPDATE training_items SET status = 'club' WHERE id = $1", [
        ids.session,
      ]);
      await t.query(
        "admin",
        "UPDATE shared_training_items SET current_version_id = $2, licence = 'cc-by-4.0' WHERE id = $1",
        [ids.sharedItem, ids.sharedVersion],
      );
      await t.query(
        "admin",
        `WITH gone AS (DELETE FROM training_publications p USING shared_training_versions v
           WHERE v.id = p.shared_version_id AND v.licence = 'cc-by-sa-4.0' RETURNING v.id)
         DELETE FROM shared_training_versions WHERE id IN (SELECT id FROM gone)`,
      );
      await forgetTrainingEvents();
    },
  },
  {
    route: "DELETE /api/v1/clubs/{clubId}/training-items/{itemId}/publication",
    persona: "erik",
    method: "DELETE",
    url: () => `/api/v1/clubs/${key("svk")}/training-items/${ids.session}/publication`,
    // Measured 41→45 pages.
    statements: 3,
    pages: 70,
    reset: async () => {
      await t.query("admin", "UPDATE shared_training_items SET status = 'listed' WHERE id = $1", [
        ids.sharedItem,
      ]);
      await forgetTrainingEvents();
    },
  },
  // Shared with everyone (part D): the list and SVK's session as visitors read
  // them, a report without an account, and the operators' queue.
  {
    route: "GET /api/v1/public/training-items",
    persona: null,
    method: "GET",
    url: () => "/api/v1/public/training-items?limit=20",
    statements: 1,
    pages: 10,
  },
  {
    route: "GET /api/v1/public/training-items/{slug}",
    persona: null,
    method: "GET",
    url: () => `/api/v1/public/training-items/${ids.sharedSlug}`,
    statements: 4,
    pages: 75,
  },
  {
    route: "POST /api/v1/public/training-items/{slug}/reports",
    persona: null,
    method: "POST",
    url: () => `/api/v1/public/training-items/${ids.sharedSlug}/reports`,
    body: () => ({ reason: "people" }),
    from: () => `198.51.100.${(visitors = (visitors % 250) + 1)}`,
    // Measured 10→14 pages.
    statements: 2,
    pages: 30,
    reset: async () => {
      await t.query("admin", "DELETE FROM shared_content_reports WHERE reason = 'people'");
    },
  },
  {
    route: "GET /api/v1/ops/shared-content-reports",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/shared-content-reports",
    mfa: true,
    statements: 1,
    pages: 30,
  },
  {
    route: "GET /api/v1/ops/shared-content-reports/{reportId}",
    persona: "operator",
    method: "GET",
    url: () => `/api/v1/ops/shared-content-reports/${ids.sharedReport}`,
    mfa: true,
    statements: 5,
    pages: 120,
  },
  // Plans (P3.13 part B): F2017's next training with the session its series has,
  // whole with six exercises; the series' plan by date; and choosing others.
  {
    route: "GET /api/v1/activities/{activityId}/training-plans",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/activities/${ids.planned}/training-plans`,
    // Measured 63→130 pages.
    statements: 6,
    pages: 195,
  },
  {
    route: "PUT /api/v1/activities/{activityId}/training-plans",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/activities/${ids.planned}/training-plans`,
    body: () => ({ items: [{ versionId: ids.exerciseVersion, note: "Budget" }] }),
    // Measured 163→238 pages.
    statements: 11,
    pages: 355,
    reset: async () => {
      await t.query("admin", "DELETE FROM activity_training_plans WHERE activity_id = $1", [
        ids.planned,
      ]);
      await forgetPlanChanges();
    },
  },
  {
    route: "GET /api/v1/activity-series/{seriesId}/training-plans",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/activity-series/${DEMO_ACTIVITY_IDS.svkF2017Series}/training-plans`,
    // Measured 77→148 pages.
    statements: 6,
    pages: 220,
  },
  {
    route: "PUT /api/v1/activity-series/{seriesId}/training-plans",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/activity-series/${DEMO_ACTIVITY_IDS.svkF2017Series}/training-plans`,
    body: () => ({ fromDate: "2090-01-10", items: [{ versionId: ids.exerciseVersion }] }),
    // Measured 158→259 pages.
    statements: 12,
    pages: 390,
    reset: async () => {
      await t.query("admin", "DELETE FROM series_training_plans WHERE from_date = '2090-01-10'");
      await forgetPlanChanges();
    },
  },
  // Badges (P3.23 part C): Spejarna's fifteen people and what they have, by the
  // person index; one person's; and "Naturen" to one, taken away again.
  {
    route: "GET /api/v1/groups/{groupId}/badge-awards",
    persona: "aron",
    method: "GET",
    url: () => `/api/v1/groups/${key("sjs-spejarna")}/badge-awards`,
    // Measured 116→172 pages.
    statements: 6,
    pages: 260,
  },
  {
    route: "POST /api/v1/groups/{groupId}/badge-awards",
    persona: "aron",
    method: "POST",
    url: () => `/api/v1/groups/${key("sjs-spejarna")}/badge-awards`,
    body: () => ({
      badgeId: ids.badge,
      personIds: [key("sofie")],
      awardedOn: new Date().toISOString().slice(0, 10),
    }),
    // Measured 226→333 pages.
    statements: 11,
    pages: 480,
    reset: async () => {
      await t.query("admin", "DELETE FROM badge_awards WHERE badge_id = $1", [ids.badge]);
    },
  },
  {
    route: "DELETE /api/v1/groups/{groupId}/badge-awards/{awardId}",
    persona: "aron",
    method: "DELETE",
    url: () => `/api/v1/groups/${key("sjs-spejarna")}/badge-awards/${DEMO_AWARD_ID}`,
    // Measured 88→124 pages.
    statements: 5,
    pages: 190,
    reset: async () => {
      await t.query(
        "admin",
        `INSERT INTO badge_awards (id, club_id, badge_id, person_id, awarded_on)
         VALUES ($1, $2, $3, $4, current_date) ON CONFLICT DO NOTHING`,
        [DEMO_AWARD_ID, key("sjs"), ids.badge, key("aron")],
      );
    },
  },
  {
    route: "GET /api/v1/people/{personId}/badges",
    persona: "camilla",
    method: "GET",
    url: () => `/api/v1/people/${key("sofie")}/badges?clubId=${key("sjs")}`,
    // Measured 25→39 pages.
    statements: 3,
    pages: 60,
  },
  // Public pages (P3.11), read by visitors who are not signed in. Measured as built, not
  // from the cache: the reset makes the cached answers old.
  {
    // Measured 236→497 pages (with the latest posts, part B).
    route: "GET /api/v1/public/clubs/{slug}/site",
    persona: null,
    method: "GET",
    url: () => "/api/v1/public/clubs/strandvikens-vk/site",
    statements: 2,
    pages: 670,
    reset: resetPublicPage,
  },
  {
    // Measured 146→249 pages.
    route: "GET /api/v1/public/clubs/{slug}/groups",
    persona: null,
    method: "GET",
    url: () => "/api/v1/public/clubs/strandvikens-vk/groups",
    statements: 2,
    pages: 340,
    reset: resetPublicPage,
  },
  {
    // Measured 248→570 pages.
    route: "GET /api/v1/public/clubs/{slug}/groups/{groupSlug}",
    persona: null,
    method: "GET",
    url: () => "/api/v1/public/clubs/strandvikens-vk/groups/herr-senior",
    statements: 2,
    pages: 760,
    reset: resetPublicPage,
  },
  {
    // Measured 157→295 pages.
    route: "GET /api/v1/public/clubs/{slug}/groups/{groupSlug}/squad",
    persona: null,
    method: "GET",
    url: () => "/api/v1/public/clubs/strandvikens-vk/groups/herr-senior/squad",
    statements: 2,
    pages: 400,
    reset: resetPublicPage,
  },
  {
    // Measured 30→31 pages: the page's state is checked in each function, which
    // looks the club up; a small clubs table is read whole, a large one by its index.
    route: "GET /api/v1/public/clubs/{slug}/events",
    persona: null,
    method: "GET",
    url: () => "/api/v1/public/clubs/strandvikens-vk/events",
    statements: 2,
    pages: 45,
    reset: resetPublicPage,
  },
  {
    // Measured 27→81 pages.
    route: "GET /api/v1/public/clubs/{slug}/contacts",
    persona: null,
    method: "GET",
    url: () => "/api/v1/public/clubs/strandvikens-vk/contacts",
    statements: 2,
    pages: 110,
    reset: resetPublicPage,
  },
  {
    // Measured 33→33 pages, for the same reason.
    route: "GET /api/v1/public/clubs/{slug}/privacy-policy",
    persona: null,
    method: "GET",
    url: () => "/api/v1/public/clubs/strandvikens-vk/privacy-policy",
    statements: 2,
    pages: 45,
    reset: resetPublicPage,
  },
  // Posts and pictures (part B): a club with twenty and then 600 of them.
  {
    // Measured 113→284 pages.
    route: "GET /api/v1/public/clubs/{slug}/posts",
    persona: null,
    method: "GET",
    url: () => "/api/v1/public/clubs/strandvikens-vk/posts",
    reset: resetShownPost,
    statements: 2,
    pages: 390,
  },
  {
    // Measured 58→194 pages.
    route: "GET /api/v1/public/clubs/{slug}/posts/{postSlug}",
    persona: null,
    method: "GET",
    url: () => `/api/v1/public/clubs/strandvikens-vk/posts/${POST_SLUG}`,
    reset: resetShownPost,
    statements: 2,
    pages: 260,
    // Reading the names: 14→25 pages, and 14→48 to plan it, from the larger
    // tables' statistics, which do not grow with a post or a club.
    settled: 40,
  },
  {
    // Measured 44→114 pages.
    route: "GET /api/v1/public/clubs/{slug}/media/{pictureId}/{size}",
    persona: null,
    method: "GET",
    url: () => `/api/v1/public/clubs/strandvikens-vk/media/${publicPost.picture}/480`,
    // A browser that has it: the bytes come from the storage, not from the database.
    headers: () => ({ "if-none-match": `"${publicPost.picture}-1-480"` }),
    reset: resetShownPost,
    statements: 2,
    pages: 155,
  },
  {
    // Measured 128→195 pages.
    route: "GET /api/v1/groups/{groupId}/public-posts",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/public-posts`,
    statements: 7,
    pages: 260,
  },
  {
    // Measured 43→38 pages.
    route: "GET /api/v1/clubs/{clubId}/public-posts",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/public-posts?status=waiting`,
    mfa: true,
    statements: 6,
    pages: 70,
  },
  {
    // Measured 112→138 pages.
    route: "GET /api/v1/public-posts/{postId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/public-posts/${publicPost.id}`,
    statements: 8,
    pages: 190,
  },
  {
    // Measured 216→222 pages.
    route: "PUT /api/v1/groups/{groupId}/public-posts/{postId}",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/groups/${key("svk-f2017")}/public-posts/${publicPost.id}`,
    body: () => ({ kind: "blog", title: "Budget", body: `Budget ${edits++}` }),
    statements: 13,
    pages: 300,
  },
  {
    // Measured 199→245 pages.
    route: "POST /api/v1/public-posts/{postId}/submit",
    persona: "johan",
    method: "POST",
    url: () => `/api/v1/public-posts/${DEMO_POST_IDS.waitingSenior}/submit`,
    reset: resetWaitingPost("draft"),
    statements: 13,
    pages: 330,
  },
  {
    // Measured 275→310 pages.
    route: "POST /api/v1/public-posts/{postId}/approve",
    persona: "anna",
    method: "POST",
    url: () => `/api/v1/public-posts/${DEMO_POST_IDS.waitingSenior}/approve`,
    body: () => ({ revision: 1 }),
    mfa: true,
    reset: resetWaitingPost("waiting"),
    statements: 15,
    pages: 420,
  },
  {
    // Measured 290→325 pages.
    route: "PUT /api/v1/public-posts/{postId}/pictures/{pictureId}",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/public-posts/${publicPost.id}/pictures/${publicPost.picture}`,
    body: () => ({
      alt: `Budget ${edits++}`,
      recognisable: "picked",
      personIds: [key("elsa")],
    }),
    reset: resetPostPicture("ready"),
    statements: 19,
    pages: 430,
  },
  {
    // Measured 187→226 pages.
    route: "POST /api/v1/public-posts/{postId}/pictures/{pictureId}/uploaded",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/public-posts/${publicPost.id}/pictures/${publicPost.picture}/uploaded`,
    reset: resetPostPicture("uploading"),
    statements: 14,
    pages: 300,
  },
  {
    // Measured 294→846 pages: a page of 20 is read through one more index level,
    // and planned from larger statistics; 4,407 before it went from club to club.
    route: "GET /api/v1/me/public-appearances",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/public-appearances",
    statements: 2,
    pages: 1050,
    settled: 120,
  },
  {
    // Measured 60→104 pages.
    route: "GET /api/v1/clubs/{clubId}/public-site",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/public-site`,
    mfa: true,
    statements: 5,
    pages: 150,
  },
  {
    // Measured 63→107 pages.
    route: "PATCH /api/v1/clubs/{clubId}/public-site",
    persona: "anna",
    method: "PATCH",
    url: () => `/api/v1/clubs/${key("svk")}/public-site`,
    body: () => ({ theme: "bold" }),
    mfa: true,
    statements: 6,
    pages: 150,
  },
  {
    // Measured 383→838 pages.
    route: "GET /api/v1/clubs/{clubId}/public-site/preview",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/public-site/preview`,
    mfa: true,
    statements: 2,
    pages: 1100,
  },
  {
    // Measured 9→10 pages.
    route: "GET /api/v1/clubs/{clubId}/public-contacts",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/public-contacts`,
    mfa: true,
    statements: 2,
    pages: 20,
  },
  {
    // Measured 59→152 pages.
    route: "GET /api/v1/groups/{groupId}/public-page",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/public-page`,
    mfa: true,
    statements: 6,
    pages: 210,
  },
  {
    // Measured 84→169 pages.
    route: "PATCH /api/v1/groups/{groupId}/public-page",
    persona: "erik",
    method: "PATCH",
    url: () => `/api/v1/groups/${key("svk-f2017")}/public-page`,
    body: () => ({ shows: "names" }),
    mfa: true,
    statements: 10,
    pages: 230,
  },
  {
    // Measured 29→69 pages.
    route: "GET /api/v1/clubs/{clubId}/public-marks/{item}/{sourceId}",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/public-marks/groups/${key("svk-herr")}`,
    mfa: true,
    statements: 3,
    pages: 100,
  },
  {
    // Measured 35→78 pages.
    route: "PUT /api/v1/clubs/{clubId}/public-marks/{item}/{sourceId}",
    persona: "anna",
    method: "PUT",
    url: () => `/api/v1/clubs/${key("svk")}/public-marks/groups/${key("svk-herr")}`,
    body: () => ({ shown: true }),
    mfa: true,
    statements: 4,
    pages: 110,
  },
  // Facility booking (P3.15, ADR 0079) on Strandvikens sporthall.
  {
    route: "GET /api/v1/clubs/{clubId}/booking-places",
    persona: "mats",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/booking-places`,
    // Measured 10→14 pages.
    statements: 3,
    pages: 40,
  },
  {
    // A month of the hall.
    route: "GET /api/v1/clubs/{clubId}/booking-places/{placeId}/calendar",
    persona: "mats",
    method: "GET",
    url: () =>
      `/api/v1/clubs/${key("svk")}/booking-places/${DEMO_BOOKING_IDS.hall}/calendar?from=${bookingDay(7)}&to=${bookingDay(37)}`,
    // Measured 68→153 pages.
    statements: 3,
    pages: 220,
  },
  {
    // A weekly series over a year: a fixed number of statements.
    route: "POST /api/v1/clubs/{clubId}/booking-checks",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/booking-checks`,
    body: () => bookingSeries(),
    // One index probe per date and unit: about 240→330 pages.
    statements: 2,
    pages: 420,
  },
  {
    // The same series, confirmed at once.
    route: "POST /api/v1/groups/{groupId}/booking-requests",
    persona: "mats",
    method: "POST",
    url: () => `/api/v1/groups/${key("svk-f2017")}/booking-requests`,
    body: () => ({ ...bookingSeries(), purpose: "training", note: "budget" }),
    // Measured 8400→9000 (55 bookings and 110 taken units with their history) pages.
    statements: 16,
    pages: 11000,
    reset: async () => {
      await t.query("admin", "DELETE FROM booking_requests WHERE note = 'budget'");
      await forgetBookingHistory();
    },
  },
  {
    route: "GET /api/v1/clubs/{clubId}/booking-requests",
    persona: "mats",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/booking-requests?status=approved&limit=50`,
    // Measured 178→190 pages.
    statements: 1,
    pages: 260,
  },
  {
    route: "GET /api/v1/groups/{groupId}/booking-requests",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/booking-requests?limit=50`,
    // Measured 192→240 pages.
    statements: 2,
    pages: 320,
  },
  {
    route: "GET /api/v1/me/booking-requests",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/booking-requests",
    // Measured 56→84 pages.
    statements: 1,
    pages: 120,
  },
  {
    // Ten times, two of them taken.
    route: "GET /api/v1/booking-requests/{bookingRequestId}",
    persona: "mats",
    method: "GET",
    url: () => `/api/v1/booking-requests/${DEMO_BOOKING_IDS.sundays}`,
    // Measured 187→261 pages.
    statements: 7,
    pages: 340,
  },
  {
    route: "POST /api/v1/booking-requests/{bookingRequestId}/decision",
    persona: "mats",
    method: "POST",
    url: () => `/api/v1/booking-requests/${DEMO_BOOKING_IDS.sundays}/decision`,
    body: () => ({ decision: "approve_free" }),
    // Measured 1800→2070 pages.
    statements: 18,
    pages: 2700,
    reset: async () => {
      await t.query(
        "admin",
        `WITH gone AS (DELETE FROM booking_occupancies WHERE booking_id IN
             (SELECT id FROM bookings WHERE request_id = $1)),
           b AS (UPDATE bookings SET status = 'requested' WHERE request_id = $1)
         UPDATE booking_requests SET status = 'requested', decided_at = NULL,
           decided_by_person_id = NULL WHERE id = $1`,
        [DEMO_BOOKING_IDS.sundays],
      );
      await forgetBookingHistory();
    },
  },
  {
    route: "PATCH /api/v1/groups/{groupId}/works/{workId}",
    persona: "britt",
    method: "PATCH",
    url: () => `/api/v1/groups/${key("smf-strandkoren")}/works/${ids.work}`,
    body: () => ({ minutes: 6, documentIds: [] }),
    // Measured 106→105 pages.
    statements: 10,
    pages: 150,
    reset: resetWork,
  },
  {
    route: "DELETE /api/v1/groups/{groupId}/works/{workId}",
    persona: "britt",
    method: "DELETE",
    url: () => `/api/v1/groups/${key("smf-strandkoren")}/works/${ids.work}`,
    // Measured 60→72 pages.
    statements: 5,
    pages: 110,
    reset: resetWork,
  },
  {
    route: "GET /api/v1/activities/{activityId}/works",
    persona: "aron",
    method: "GET",
    url: () => `/api/v1/activities/${DEMO_CONCERT_ID}/works`,
    // Measured 53→68 pages.
    statements: 5,
    pages: 110,
  },
  {
    route: "PUT /api/v1/activities/{activityId}/works",
    persona: "britt",
    method: "PUT",
    url: () => `/api/v1/activities/${DEMO_CONCERT_ID}/works`,
    body: () => ({ items: concertOrder.toReversed() }),
    // Measured 275→299 pages.
    statements: 12,
    pages: 380,
    reset: async () => {
      const { rows } = await t.query<{ workId: string; note: string | null }>(
        "admin",
        `SELECT work_id AS "workId", note FROM activity_works WHERE activity_id = $1
         ORDER BY sort_order`,
        [DEMO_CONCERT_ID],
      );
      concertOrder = rows;
    },
  },
  {
    route: "GET /api/v1/clubs/{clubId}/documents/{documentId}/versions/{versionId}/download",
    persona: "aron",
    method: "GET",
    url: () =>
      `/api/v1/clubs/${key("smf")}/documents/${ids.sheet}/versions/${ids.sheetVersion}/download`,
    // Measured 39→50 pages.
    statements: 6,
    pages: 90,
  },
  {
    route: "PUT /api/v1/groups/{groupId}/memberships/{membershipId}/fields",
    persona: "goran",
    method: "PUT",
    url: () => `/api/v1/groups/${key("ikn-f2015")}/memberships/${detailed}/fields`,
    body: () => ({ fields: { own_skor: true } }),
    // Measured 85→103 pages.
    statements: 5,
    pages: 130,
    reset: async () => {
      await t.query(
        "admin",
        `UPDATE groups g SET profile_key = NULL, profile_id = p.id
         FROM activity_profiles p WHERE g.id = $1 AND p.club_id = g.club_id AND p.name = 'Gåfotboll'`,
        [key("ikn-f2015")],
      );
      const { rows } = await t.query<{ id: string }>(
        "admin",
        `UPDATE group_memberships SET profile_fields = '{}' WHERE id = (
           SELECT id FROM group_memberships
           WHERE group_id = $1 AND function = 'member' AND valid_to IS NULL ORDER BY id LIMIT 1)
         RETURNING id`,
        [key("ikn-f2015")],
      );
      detailed = rows[0]!.id;
    },
  },
  {
    route: "GET /api/v1/groups/{groupId}/playing-time",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/groups/${key("ikn-p2012")}/playing-time`,
    // Measured 48→90 pages.
    // P3.23: the team's profile and the club's tools in one statement.
    statements: 8,
    pages: 140,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/match-formats",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/match-formats`,
    // Measured 2→2 pages.
    statements: 2,
    pages: 20,
  },
  // The forms a team plays, with the club's notes on their rules (P3.24).
  {
    route: "GET /api/v1/groups/{groupId}/match-formats",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/match-formats`,
    statements: 4,
    pages: 110,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/match-formats/{format}/rules",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/match-formats/volleyball_4v4_5/rules`,
    statements: 3,
    pages: 20,
  },
  // Governing documents and tasks (P2.4): Peter on IK Norrbacka's board, with
  // an action item and the board's minutes waiting for his signature.
  {
    route: "GET /api/v1/me/tasks",
    persona: "peter",
    method: "GET",
    url: () => "/api/v1/me/tasks",
    // app.my_tasks: 57 pages with a reused plan, 93 when PostgreSQL plans its
    // queries at each call (reading the catalogue). It chooses by sampled
    // statistics, so both occur on the same data; neither grows with it.
    statements: 2,
    pages: 100,
  },
  {
    route: "POST /api/v1/me/task-assignments/{assignmentId}/status",
    persona: "peter",
    method: "POST",
    url: () => `/api/v1/me/task-assignments/${ids.assignment}/status`,
    body: () => ({ status: "planned" }),
    statements: 3,
    pages: 70,
  },
  {
    route: "GET /api/v1/me/signature-requests",
    persona: "peter",
    method: "GET",
    url: () => "/api/v1/me/signature-requests",
    statements: 1,
    pages: 40,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/governing-documents/{documentId}",
    persona: "peter",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/governing-documents/${ids.minutes}`,
    statements: 11,
    pages: 90,
  },
  // Announcements (P2.3, ADR 0053): Erik in IK Norrbacka's F2015.
  {
    route: "GET /api/v1/me/announcements",
    persona: "erik",
    method: "GET",
    url: () => "/api/v1/me/announcements",
    statements: 3,
    // P2.7b: more people in the demo (applicants, their parents). Measured
    // 270 locally and 283 on a CI runner (2026-11-30): the pages read vary a
    // little between machines, so the budget leaves room above both.
    pages: 320,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/groups/{groupId}/announcements",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/groups/${key("ikn-f2015")}/announcements`,
    statements: 4,
    pages: 90,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/announcements/{announcementId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/announcements/${ids.announcement}`,
    statements: 5,
    pages: 80,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/announcements/{announcementId}/read",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/clubs/${key("ikn")}/announcements/${ids.announcement}/read`,
    statements: 4,
    pages: 50,
  },
  // The file archive (P2.2, ADR 0049): Erik in IK Norrbacka's F2015.
  {
    route: "GET /api/v1/me/documents",
    persona: "erik",
    method: "GET",
    url: () => "/api/v1/me/documents",
    // One uploader lookup per club with files (Erik: SVK's welcome folder too, P3.18).
    statements: 3,
    // P3.8: Erik reads F2017's cash desk, so its receipt folder is his too.
    // Measured 287 on a CI runner (2026-12-13), above the earlier 280.
    pages: 320,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/folders",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/folders`,
    statements: 1,
    // P3.20: Volleybollsektionen's cash desk adds a receipt folder to SVK (was 30).
    pages: 35,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/groups/{groupId}/folders",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/groups/${key("ikn-f2015")}/folders`,
    statements: 2,
    pages: 90,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/folders/{folderId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/folders/${ids.folder}`,
    statements: 8,
    pages: 90,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/documents/{documentId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/documents/${ids.document}`,
    statements: 7,
    pages: 90,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/documents/{documentId}/download",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/documents/${ids.document}/download`,
    statements: 5,
    pages: 80,
  },
  {
    route: "GET /api/v1/activities/{activityId}/attachments",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/activities/${ids.cup}/attachments`,
    statements: 5,
    pages: 160,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/documents/seen",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/clubs/${key("ikn")}/documents/seen`,
    body: () => ({ groupId: key("ikn-f2015") }),
    statements: 1,
    pages: 20,
  },
  // The club's access state and plan (banners; P1.13 in the apps).
  {
    route: "GET /api/v1/clubs/{clubId}/entitlements",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/entitlements`,
    statements: 4,
    pages: 40,
  },
  ...(BILLING ? BILLING_CASES : []),
  // Group administration (P1.10a; the app adds members from P3.2 part C).
  {
    route: "GET /api/v1/groups/{groupId}/candidates",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/candidates?q=an&function=member`,
    // The name search's trigram pages vary by a few between runs (CI
    // measured 144 with SVK's two more members of P1.15 A3, 131 before);
    // the growth check below still bounds it against the data's size.
    statements: 3,
    pages: 160,
  },
  {
    route: "GET /api/v1/groups/{groupId}/archive-preview",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/archive-preview`,
    statements: 4,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups (was 60).
    pages: 80,
  },
  {
    route: "GET /api/v1/groups/{groupId}/seasons",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/seasons`,
    statements: 2,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups (was 50).
    pages: 70,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/seasons",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/seasons`,
    statements: 2,
    pages: 10,
  },
  // Protected identity (P1.12): Samira reads who opened Nadia's profile
  // (demo views in IKN); Anna, with a second factor, reads SVK's log.
  {
    route: "GET /api/v1/people/{personId}/access-log",
    persona: "samira",
    method: "GET",
    url: () => `/api/v1/people/${key("nadia")}/access-log`,
    statements: 3,
    pages: 30,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/profile-views",
    persona: "anna",
    method: "GET",
    mfa: true,
    url: () => `/api/v1/clubs/${key("svk")}/profile-views`,
    statements: 4,
    pages: 40,
  },
  // Calendar subscriptions (P1.11): the list (web and app) and the feeds
  // calendar apps fetch: Anna's "My schedule" for two children in two clubs,
  // Erik's F2017 group calendar (demo secrets, docs/seed-data.md). Both feeds
  // run the schedule query of the owner's family (answer links), as
  // GET /api/v1/me/schedule does. The answer links (GET/POST
  // /api/v1/calendar-answers/{token}) read one schedule entry and are left out.
  {
    route: "GET /api/v1/me/calendar-feeds",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/calendar-feeds",
    statements: 2,
    pages: 8,
  },
  {
    // P1.14: SVK F2017 runs until further notice, so the feed's 370 days ahead
    // hold about 105 of its sessions (12 before): the pages follow the feed's
    // size, which the window bounds, not the amount of data.
    route: "GET /cal/{secret}.ics (my schedule)",
    persona: "anna",
    method: "GET",
    url: () => "/cal/demo-anna-my-schedule.ics",
    // P2.10: the call-ups' branch of the schedule (ad hoc guests, revocations).
    statements: 7,
    pages: 640,
  },
  {
    route: "GET /cal/{secret}.ics (group)",
    persona: "erik",
    method: "GET",
    url: () => "/cal/demo-erik-f2017.ics",
    statements: 10,
    // 643 pages measured on a CI runner (2026-12-02): the pages read vary a
    // little between machines.
    pages: 700,
  },
  // Waiting lists (P1.10b; in the app from P3.2 part C). Writes that change the queue
  // (apply, offer, admit, accept) cannot run twice on the same data; their
  // statements are counted in waitlists.integration.test.ts.
  {
    route: "GET /api/v1/groups/{groupId}/waitlist",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/waitlist`,
    statements: 3,
    // P2.7b: the owner sees every applicant (six in F2017, two before).
    pages: 450,
  },
  {
    route: "GET /api/v1/groups/{groupId}/waitlist/summary",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/waitlist/summary`,
    statements: 3,
    pages: 110,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/waitlists",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/waitlists`,
    statements: 3,
    pages: 320,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/open-groups",
    persona: "henrik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/open-groups`,
    statements: 1,
    pages: 90,
  },
  {
    route: "GET /api/v1/me/waitlists",
    persona: "henrik",
    method: "GET",
    url: () => "/api/v1/me/waitlists",
    statements: 6,
    // P2.7b: the demo's queued children have their parents and join requests.
    // P3.23: 58→131 pages with the demo's two new clubs.
    pages: 150,
  },
  // Club-defined roles (P1.15 A2): the app's "my roles" (the relationship
  // set plus the club's roles by club), the roles page (roles with their
  // permissions and holder counts by the role indexes, and the people who
  // gave themselves a role) and who holds a permission (keyset by person).
  {
    route: "GET /api/v1/me/permissions",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/me/permissions?clubId=${key("svk")}`,
    // P2.7: the template roles' new permissions (plugins, grants, background
    // checks) are more role_permissions rows for each club's roles.
    // P2.11: one more template role (Klädansvarig) and three permissions.
    // P3.5: four bookkeeping permissions on seven template roles.
    // P3.8: the cash desk permissions on the template roles.
    // P3.22: the match permissions on the template roles.
    statements: 1,
    pages: 260,
  },
  // What the caller may do per group (the function search, once when its box
  // is first used): the club's groups by name, their profiles, their scopes.
  {
    route: "GET /api/v1/me/group-permissions",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/me/group-permissions?clubId=${key("svk")}&limit=200`,
    statements: 3,
    pages: 400,
  },
  {
    route: "GET /api/v1/club-types",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/club-types",
    // P1.15 B: the active club types with their roles (a small global catalogue,
    // one statement; each role's permissions by its key, about 75 pages).
    statements: 1,
    pages: 100,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/invitation-options",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/invitation-options`,
    // P1.15 A4: the club's active groups (groups_club_idx), its roles with
    // their permissions, the groups' ancestors in one statement. It grows
    // with the club's groups, not with the data (about 90 pages, 125 on the
    // larger data; P2.7's template permissions about 155).
    // P2.11: one more template role (Klädansvarig) and three permissions.
    // P3.5: four bookkeeping permissions on seven template roles.
    // P3.8: the cash desk permissions and SVK's group role "Läser lagkassan"
    // (125→213 pages).
    statements: 3,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups. P3.23: the roles'
    // permissions are read once for the club (250→165 pages), then from an
    // index alone (96 pages).
    pages: 150,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/administrators",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/administrators`,
    // P1.15 A3: the administrators (app.club_administrators by the role and
    // person indexes) with the club's grace period, the open suspension
    // requests, the people's summaries.
    statements: 3,
    pages: 90,
  },
  // Administration in the app (P3.2): a role's holders, a member search to
  // give a role, the managers, the group roles one may give, a role's preview.
  {
    route: "GET /api/v1/clubs/{clubId}/role-matrix",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/role-matrix?roleId=${ids.role}&limit=50`,
    // Measured 3 statements, 8→13 pages.
    statements: 3,
    pages: 40,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/members",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/members?q=an&limit=10`,
    // The register's search (P1.9): measured 2 statements, 86→185 pages.
    // Sara may read fees: one more for the page's membership fees (P3.7,
    // by person index).
    statements: 3,
    pages: 260,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/managers",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/managers`,
    // Measured 2 statements, 7→11 pages.
    statements: 2,
    pages: 30,
  },
  {
    route: "GET /api/v1/groups/{groupId}/assignable-roles",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/assignable-roles`,
    // The club's group roles and my permissions (no escalation): measured 2
    // statements, 139→211 pages.
    statements: 2,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups (was 280).
    // P3.23: a permission more in the club managers' role, wider rows in groups
    // (301 measured, was 300).
    pages: 320,
  },
  // Members and joining in the app (P3.2 part B, #17).
  {
    route: "GET /api/v1/clubs",
    persona: "emma",
    method: "GET",
    url: () => "/api/v1/clubs?q=strand&limit=20",
    // The listed clubs by name (clubs_search index): measured 1 statement, 3→6 pages.
    statements: 1,
    pages: 20,
  },
  {
    route: "GET /api/v1/invitations/lookup",
    persona: "emma",
    method: "GET",
    url: () => "/api/v1/invitations/lookup?code=KNB7DEMA",
    // The invitation by its code's hash, its club, groups and roles, and the
    // club's language (one row by key; the text is written in it): measured
    // 4 statements, 11→6 pages.
    statements: 4,
    pages: 20,
  },
  {
    route: "GET /api/v1/me/join-requests",
    persona: "henrik",
    method: "GET",
    url: () => "/api/v1/me/join-requests",
    // Mine and my wards' requests with their clubs and people: measured 3
    // statements, 23→53 pages.
    statements: 3,
    pages: 90,
  },
  {
    route: "GET /api/v1/me/manager-handovers",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/manager-handovers",
    // Proposals to or from me (by the person indexes): measured 1 statement, 1 page.
    statements: 1,
    pages: 15,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/join-requests",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/join-requests?status=pending&limit=50`,
    // The club's pending requests (club and status index), the people and the
    // preferred groups: measured 3 statements, 88→189 pages.
    statements: 3,
    pages: 260,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/invitations",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/invitations`,
    // The club's invitations (club index), their group rows and creators:
    // measured 4 statements, 79→115 pages.
    statements: 4,
    pages: 180,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/roles/{roleId}/preview",
    persona: "sara",
    method: "POST",
    mfa: true,
    url: () => `/api/v1/clubs/${key("svk")}/roles/${ids.role}/preview`,
    body: () => ({ permissions: ["club.members.read"] }),
    // The role, its holders and their other roles: measured 4 statements, 50→63 pages;
    // 95→101 with the permissions of facility booking (P3.15).
    statements: 4,
    pages: 120,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/roles",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/roles`,
    // P1.15 B: plus the club type's template (by the club's row and the
    // template's keys) and the archived roles' keys; P2.7's template
    // permissions add a few pages.
    // P2.11: one more template role (Klädansvarig) and three permissions.
    // P3.5: four bookkeeping permissions on seven template roles.
    // P3.8: the cash desk permissions on the template roles.
    statements: 5,
    pages: 350,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/permissions/{permission}/holders",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/permissions/group.participate/holders?limit=50`,
    statements: 2,
    pages: 90,
  },
  // History panels and the audit log (P1.9, web only; ADR 0042). Read
  // through the history pool: the scope, the club rows' history, the global
  // rows' history, the current rows behind the page and the names it
  // mentions in one read-only transaction (at most five statements), then
  // the people for the presenter; the rest is authorization. The pages are
  // mostly one index probe per record and monthly partition: bounded by the
  // scope and the retention, not by the club's size.
  {
    route: "GET /api/v1/people/{personId}/history",
    // A member's history is the registrar's (P1.15 A2): Anna is also SVK's registrar.
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/people/${key("elsa")}/history?clubId=${key("svk")}`,
    statements: 9,
    pages: 900,
  },
  {
    route: "GET /api/v1/groups/{groupId}/history",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/history`,
    statements: 6,
    pages: 300,
  },
  {
    route: "GET /api/v1/activities/{activityId}/history",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/activities/${ids.activity}/history`,
    statements: 7,
    // P3.9: its load data makes the history larger, not the queries (170→252 pages).
    pages: 280,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/history",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/history`,
    // P2.9: 4 statements, 87→103 pages (SVK's history holds its programme now).
    // 2026-12-21: 73→104 locally, up to 78→122 in CI. The page of 51 changes is
    // read through record_changes_club_table_idx; with the load clubs writing
    // at the same time, SVK's newest rows lie on more heap pages, at most one
    // per row: bounded by the page size, not by the data.
    statements: 4,
    // P3.15: 110→143 (the hall's bookings are among the latest rows).
    // P3.9: 135→181 (so are the seed's claims, batch and buy-outs).
    // P3.11 part B: 157→243 (and the posts written while measuring).
    pages: 320,
    mfa: true,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/audit-events",
    persona: "sara",
    method: "GET",
    // A long page of what the seed did, which has something to name (one
    // statement more), and not what the other cases wrote last.
    url: () =>
      `/api/v1/clubs/${key("svk")}/audit-events?limit=100&to=${new Date(measuringSince).toISOString()}`,
    statements: 4,
    pages: 60,
    mfa: true,
  },
  {
    route: "GET /api/v1/me",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me",
    // The person, the account (with the right to the test server, S.4) and a
    // pending deletion (P1.8b).
    statements: 3,
    pages: 10,
  },
  {
    route: "GET /api/v1/me/clubs",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/clubs",
    statements: 1,
    pages: 25,
  },
  {
    route: "GET /api/v1/me/groups",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/groups",
    statements: 3,
    pages: 35,
  },
  {
    route: "GET /api/v1/me/wards",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/wards",
    statements: 3,
    pages: 50,
  },
  {
    route: "GET /api/v1/me/wards/{personId}/guardians",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/me/wards/${key("elsa")}/guardians`,
    statements: 8,
    pages: 90,
  },
  {
    route: "GET /api/v1/me/schedule",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/me/schedule?${range()}`,
    // P2.10: one statement for the page's revoked call-ups.
    statements: 6,
    // P2.7c: SVK F2017's away match added one more activity (226 measured in CI).
    pages: 280,
  },
  {
    route: "GET /api/v1/me/events",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/events?limit=50",
    statements: 17,
    pages: 350,
  },
  {
    route: "GET /api/v1/me/sessions",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/sessions",
    statements: 0,
    pages: 0,
  },
  {
    route: "GET /api/v1/me/notifications",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/notifications",
    statements: 4,
    pages: 20,
  },
  {
    route: "GET /api/v1/me/notifications/unread-count",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/notifications/unread-count",
    statements: 1,
    pages: 10,
  },
  {
    route: "GET /api/v1/me/notification-settings",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/notification-settings",
    statements: 1,
    pages: 10,
  },
  {
    // The memberships of the reader and their children, then each of those clubs' automations.
    route: "GET /api/v1/me/message-automations",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/message-automations",
    statements: 1,
    pages: 60,
  },
  {
    route: "GET /api/v1/clubs/{clubId}",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}`,
    statements: 4,
    pages: 25,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/groups",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/groups?limit=200`,
    statements: 1,
    pages: 10,
  },
  {
    route: "GET /api/v1/groups/{groupId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}`,
    // The group, its owners, the number waiting (P1.10b) and (owners: Erik) its
    // places and whether it can be deleted (P1.10a).
    // P3.23: its activity profile in one statement.
    statements: 8,
    pages: 150,
  },
  {
    route: "GET /api/v1/groups/{groupId}/members",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/members?limit=50`,
    statements: 3,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups (was 250).
    pages: 265,
  },
  {
    route: "GET /api/v1/people/{personId}",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/people/${key("elsa")}?clubId=${key("svk")}`,
    // P2.7d: the guardians' login emails for the registrar (one statement).
    statements: 8,
    pages: 110,
  },
  {
    route: "GET /api/v1/activities/{activityId}",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/activities/${ids.activity}`,
    // P2.10: one statement for my and my wards' revoked call-ups.
    // P3.23: the profile's details about the activity in one statement.
    statements: 9,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups (was 150).
    pages: 220,
  },
  {
    route: "GET /api/v1/activities/{activityId}/responses/summary",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/activities/${ids.activity}/responses/summary`,
    // P2.10: the demo's activity and the Tuesday series now have a call-up (who is called up, per member).
    // P3.23: the answers by part of the group in one statement.
    statements: 7,
    pages: 240,
  },
  {
    route: "GET /api/v1/activities/{activityId}/responses",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/activities/${ids.activity}/responses?limit=200`,
    // P2.10: the demo's activity and the Tuesday series now have a call-up (who is called up, per member).
    statements: 6,
    pages: 400,
  },
  {
    route: "GET /api/v1/activities/{activityId}/attendance",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/activities/${ids.activity}/attendance`,
    // P2.10: the demo's activity and the Tuesday series now have a call-up (who is called up, per member).
    // P3.23: the parts of the group in one statement.
    statements: 9,
    pages: 300,
  },
  {
    route: "GET /api/v1/events/{eventId}",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/events/${ids.event}`,
    // One more with a fee (P3.6): the family's payment requests by registration.
    statements: 15,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups (was 170).
    pages: 190,
  },
  {
    route: "GET /api/v1/meta/client",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/meta/client",
    statements: 0,
    pages: 0,
  },
  {
    route: "GET /api/v1/meta/source",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/meta/source",
    statements: 0,
    pages: 0,
  },
  // The hosting organisation: every web page's footer. Kept in memory for
  // half a minute, so at most one read of its single row. The operators'
  // page reads and saves the same row. Changing a name: the person's row.
  {
    route: "GET /api/v1/meta/hosting",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/meta/hosting",
    statements: 1,
    pages: 5,
  },
  {
    route: "GET /api/v1/ops/hosting",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/hosting",
    mfa: true,
    statements: 1,
    pages: 10,
  },
  {
    route: "PUT /api/v1/ops/hosting",
    persona: "operator",
    method: "PUT",
    url: () => "/api/v1/ops/hosting",
    body: () => ({ name: "Hosting", url: null, texts: { sv: "Text", en: null, nb: null } }),
    mfa: true,
    statements: 5,
    pages: 40,
  },
  {
    route: "PATCH /api/v1/people/{personId}/name",
    persona: "anna",
    method: "PATCH",
    url: () => `/api/v1/people/${key("anna")}/name`,
    body: () => ({ givenName: "Anna", familyName: "Berg" }),
    statements: 5,
    pages: 60,
  },
  {
    route: "PUT /api/v1/activities/{activityId}/responses/{personId}",
    persona: "anna",
    method: "PUT",
    url: () => `/api/v1/activities/${ids.activity}/responses/${key("elsa")}`,
    body: () => ({ status: "attending" }),
    // P2.10: the roster's branch of those called up from other groups.
    // P3.23: the answers by part of the group in one statement.
    statements: 10,
    pages: 270,
  },
  {
    route: "POST /api/v1/me/notifications/read",
    persona: "anna",
    method: "POST",
    url: () => "/api/v1/me/notifications/read",
    body: () => ({ ids: [ids.activity] }),
    statements: 2,
    pages: 10,
  },
  // Chat (P2.1): "Mina chattar", a group's channels, a chat and its pages,
  // sending, read receipts. SVK F2017's team channel as Erik.
  {
    route: "GET /api/v1/me/chats",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/chats",
    statements: 12,
    pages: 150,
  },
  // A child's chats for their parent (P2.1 part B): Anna for Elsa.
  {
    route: "GET /api/v1/me/wards/{personId}/chats",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/me/wards/${key("elsa")}/chats`,
    statements: 12,
    pages: 150,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/groups/{groupId}/chats",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/groups/${key("svk-f2017")}/chats`,
    statements: 9,
    pages: 160,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/groups/{groupId}/leaders-chat",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/groups/${key("svk-f2017")}/leaders-chat`,
    statements: 2,
    pages: 160,
  },
  {
    // Whether "Send message" is shown on a person's page: a parent and the coach (P3.33).
    route: "GET /api/v1/clubs/{clubId}/direct-chats/{personId}",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/direct-chats/${key("erik")}`,
    statements: 2,
    pages: 110,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/groups/{groupId}/leaders-chat",
    // The chat he has (the seed's): found by its index, its leaders brought up to date.
    persona: "mikael",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/groups/${key("svk-f2017")}/leaders-chat`,
    statements: 18,
    pages: 560,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/chats/{chatId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/chats/${ids.chat}`,
    statements: 11,
    pages: 350,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/chats/{chatId}/messages",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/chats/${ids.chat}/messages`,
    statements: 7,
    pages: 60,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/chats/{chatId}/messages",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/chats/${ids.chat}/messages`,
    body: () => ({ body: "Budget" }),
    // The mute check (P2.1 B) and the outbox event for push (P2.1 C) included.
    statements: 10,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups (was 140).
    pages: 155,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/chats/{chatId}/read",
    persona: "anna",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/chats/${ids.chat}/read`,
    body: () => ({ messageId: ids.message }),
    statements: 5,
    pages: 50,
  },
  {
    route: "POST /api/v1/realtime/tickets",
    persona: "anna",
    method: "POST",
    url: () => "/api/v1/realtime/tickets",
    statements: 2,
    pages: 20,
  },
  // Privacy (P1.8a).
  {
    route: "GET /api/v1/me/consents",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/consents",
    statements: 4,
    pages: 160,
  },
  {
    route: "GET /api/v1/people/{personId}/consents",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/people/${key("elsa")}/consents?clubId=${key("svk")}`,
    statements: 7,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups (was 60).
    pages: 80,
  },
  {
    route: "PUT /api/v1/people/{personId}/consents/{purpose}",
    persona: "anna",
    method: "PUT",
    url: () => `/api/v1/people/${key("elsa")}/consents/video_publication?clubId=${key("svk")}`,
    body: () => ({ textVersion: "default:1" }),
    statements: 6,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups (was 60).
    pages: 80,
  },
  {
    route: "GET /api/v1/groups/{groupId}/consents",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/consents`,
    statements: 5,
    pages: 400,
  },
  // Questions about personal data (P3.31): Mikael, SVK's contact, and what
  // Johan asked, which he has answered (the club's index by state, the case's
  // conversation by its own).
  {
    route: "GET /api/v1/clubs/{clubId}/privacy/overview",
    persona: "mikael",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/privacy/overview`,
    mfa: true,
    statements: 5,
    pages: 90,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/privacy/cases",
    persona: "mikael",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/privacy/cases?state=answered`,
    mfa: true,
    statements: 2,
    pages: 30,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/privacy/cases/{caseId}",
    persona: "mikael",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/privacy/cases/${privacyCaseId}`,
    mfa: true,
    statements: 4,
    pages: 70,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/privacy/cases/{caseId}/messages",
    persona: "mikael",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/privacy/cases/${privacyCaseId}/messages`,
    mfa: true,
    statements: 4,
    pages: 35,
  },
  {
    route: "GET /api/v1/me/privacy-cases",
    persona: "johan",
    method: "GET",
    url: () => "/api/v1/me/privacy-cases",
    statements: 2,
    pages: 15,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/privacy/my-cases/{caseId}",
    persona: "johan",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/privacy/my-cases/${privacyCaseId}`,
    statements: 3,
    pages: 35,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/privacy/my-cases/{caseId}/messages",
    persona: "johan",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/privacy/my-cases/${privacyCaseId}/messages`,
    statements: 2,
    pages: 30,
  },
  {
    route: "GET /api/v1/public/clubs/{slug}/privacy",
    persona: null,
    method: "GET",
    url: () => "/api/v1/public/clubs/strandvikens-vk/privacy",
    statements: 2,
    pages: 60,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/privacy",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/privacy`,
    statements: 4,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/privacy-policy",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/privacy-policy`,
    statements: 3,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/setting-decisions",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/setting-decisions`,
    statements: 2,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/consent-texts",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/consent-texts?purpose=photo_publication`,
    statements: 6,
    pages: 30,
  },
  {
    route: "GET /api/v1/me/clubs/{clubId}/assignments",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/me/clubs/${key("svk")}/assignments`,
    statements: 4,
    pages: 25,
  },
  {
    route: "GET /api/v1/me/clubs/{clubId}/leave-preview",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/me/clubs/${key("svk")}/leave-preview?personId=${key("elsa")}`,
    // One more since P3.7: the person's open fee invoices (by payer index).
    statements: 6,
    pages: 30,
  },
  {
    route: "GET /api/v1/me/data-exports",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/data-exports",
    // The requests, their subjects through the presenter (P1.8b).
    statements: 3,
    pages: 20,
  },
  {
    route: "GET /api/v1/me/account/deletion",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/account/deletion",
    // Wards and their logins, assignments in every club, a pending request.
    // Anna also holds the registrar role in her club since P1.15 A2: one more
    // assignment to explain, a few pages, not a cost that grows with the data.
    // One more since P3.7: open fee invoices per club (by payer index).
    statements: 4,
    pages: 90,
  },
  {
    route: "GET /api/v1/me/wards/{personId}/erasure",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/me/wards/${key("elsa")}/erasure`,
    // As the deletion preview, for one ward.
    statements: 5,
    pages: 75,
  },
  // Call-ups across groups (P2.10): the call-up page (the activity's groups,
  // guests and a search of the club), one person's toggle and the series'
  // grid of eight sessions, as Erik. The toggle is last: it sets the call-up.
  {
    route: "GET /api/v1/activities/{activityId}/invitees",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/activities/${ids.activity}/invitees?q=wi`,
    statements: 12,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups (was 420).
    pages: 440,
  },
  {
    route: "GET /api/v1/activity-series/{seriesId}/invitees",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/activity-series/${ids.series}/invitees`,
    statements: 10,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups (was 220).
    pages: 235,
  },
  {
    route: "PUT /api/v1/activities/{activityId}/invitees/{personId}",
    persona: "erik",
    method: "PUT",
    url: () => `/api/v1/activities/${ids.activity}/invitees/${key("elsa")}`,
    body: () => ({ calledUp: true }),
    statements: 19,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups (was 360).
    pages: 380,
  },
  // Clothing sizes (P2.11): mine and my wards' (the app's settings), the
  // twice-yearly "Stämmer" and the team's list for its leaders.
  {
    route: "GET /api/v1/me/sizes",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/sizes",
    statements: 5,
    pages: 130,
  },
  {
    route: "POST /api/v1/me/sizes/{personId}/confirm",
    persona: "anna",
    method: "POST",
    url: () => `/api/v1/me/sizes/${key("elsa")}/confirm`,
    statements: 4,
    pages: 90,
  },
  {
    route: "PUT /api/v1/me/sizes/{personId}",
    persona: "anna",
    method: "PUT",
    url: () => `/api/v1/me/sizes/${key("elsa")}`,
    body: () => ({ top: "140" }),
    statements: 4,
    pages: 90,
  },
  {
    route: "GET /api/v1/groups/{groupId}/sizes",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/sizes`,
    statements: 4,
    // P3.20: SVK F2017 is two levels below Volleybollsektionen; the ancestor
    // chain (authorization) reads two more groups (was 130).
    pages: 145,
  },
  // Payments (P3.6): Erik's open request for Maja (Höstcupen, 150 kr), his
  // list, starting a payment with the fake provider (the attempt removed
  // before each request) and asking about Sara's paid one, as the
  // app does while it waits; the event's paid column for its organiser and
  // the club's payments for Sara (treasurer, web). Each starts from the
  // person, the request or the club.
  {
    route: "GET /api/v1/me/payments",
    persona: "erik",
    method: "GET",
    url: () => "/api/v1/me/payments",
    statements: 6,
    pages: 120,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/payment-requests/{requestId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/payment-requests/${ids.majaRequest}`,
    statements: 8,
    pages: 120,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/payment-requests/{requestId}/payments",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/payment-requests/${ids.majaRequest}/payments`,
    body: () => ({ method: "fake" }),
    reset: async () => {
      await t.query("admin", "DELETE FROM payments WHERE request_id = $1", [ids.majaRequest]);
    },
    statements: 25,
    pages: 300,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/payments/{paymentId}/refresh",
    persona: "sara",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/payments/${ids.alvaPayment}/refresh`,
    statements: 10,
    pages: 150,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/events/{eventId}/payments",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/events/${ids.event}/payments`,
    statements: 11,
    pages: 170,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/payments",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/payments`,
    statements: 5,
    pages: 120,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/payments/{paymentId}",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/payments/${ids.alvaPayment}`,
    statements: 5,
    pages: 120,
  },
  // Member fees (P3.7): a parent's fees and invoices ("Avgifter och
  // betalningar"), Erik's overdue invoice with its reminder, the payer of a
  // child; the treasurer's invoices, plans, settings, the summary and the
  // reminder preview (from the partial index of unpaid invoices); a
  // leader's paid-or-not list for the group. Each starts from the person,
  // the invoice, the group or the club.
  {
    route: "GET /api/v1/me/fees",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/fees",
    statements: 6,
    pages: 90,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/fee-invoices/{invoiceId}",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/fee-invoices/${ids.erikInvoice}`,
    statements: 9,
    pages: 60,
  },
  {
    route: "GET /api/v1/people/{personId}/fee-payer",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/people/${key("elsa")}/fee-payer?clubId=${key("svk")}`,
    statements: 8,
    pages: 90,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/fee-invoices",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/fee-invoices`,
    statements: 5,
    pages: 100,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/fee-plans",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/fee-plans`,
    statements: 3,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/fee-settings",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/fee-settings`,
    statements: 3,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/fees/summary",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/fees/summary`,
    statements: 3,
    pages: 20,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/invoice-reminders",
    persona: "sara",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/invoice-reminders`,
    body: () => ({ send: false }),
    statements: 7,
    pages: 80,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/groups/{groupId}/fees",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/groups/${key("svk-f2017")}/fees`,
    statements: 7,
    pages: 180,
  },
  // Fee runs in a job and the export (P3.10): the runs waiting (partial
  // index), one run, its invoices a page at a time, and the file of a year,
  // which starts from the club's invoices by issue date.
  {
    route: "GET /api/v1/clubs/{clubId}/invoice-runs",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/invoice-runs?state=open`,
    statements: 2,
    pages: 15,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/invoice-runs/{runId}",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/invoice-runs/${ids.previewedRun}`,
    statements: 2,
    pages: 15,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/invoice-runs/{runId}/drafts",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/invoice-runs/${ids.previewedRun}/drafts?limit=50`,
    statements: 4,
    pages: 110,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/fees/export",
    persona: "sara",
    method: "GET",
    url: () => {
      const year = new Date().getFullYear();
      return `/api/v1/clubs/${key("svk")}/fees/export?from=${year}-01-01&to=${year}-12-31&kind=invoices`;
    },
    statements: 2,
    pages: 50,
  },
  // One group's automations (P3.10): what its leader can add, those added
  // and one with its runs.
  {
    route: "GET /api/v1/groups/{groupId}/applets",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/applets`,
    statements: 3,
    pages: 110,
  },
  {
    route: "GET /api/v1/groups/{groupId}/automations",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/automations`,
    statements: 3,
    pages: 90,
  },
  {
    route: "GET /api/v1/groups/{groupId}/automations/{automationId}",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/automations/${ids.teamAutomation}`,
    statements: 3,
    pages: 90,
  },
  {
    route: "GET /api/v1/groups/{groupId}/automations/{automationId}/runs",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/automations/${ids.teamAutomation}/runs`,
    statements: 3,
    pages: 90,
  },
  // Automations (P3.18): the catalogue, the club's applets and its
  // installed automations with one's runs (the run log), switching one on
  // with one tap, a member's message from an automation and the operator's
  // review queue. Each starts from the club, the installation, the
  // message or the review status (partial indexes).
  {
    route: "GET /api/v1/applets",
    persona: "sara",
    method: "GET",
    url: () => "/api/v1/applets?limit=50",
    statements: 2,
    pages: 30,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/applets",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/applets`,
    statements: 2,
    pages: 15,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/automations",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/automations`,
    statements: 3,
    pages: 30,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/automations/{automationId}",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/automations/${ids.welcomeAutomation}`,
    statements: 3,
    pages: 30,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/automations/{automationId}/runs",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/automations/${ids.welcomeAutomation}/runs`,
    statements: 4,
    pages: 50,
  },
  {
    route: "PATCH /api/v1/clubs/{clubId}/automations/{automationId}",
    persona: "sara",
    method: "PATCH",
    url: () => `/api/v1/clubs/${key("svk")}/automations/${ids.welcomeAutomation}`,
    body: () => ({ enabled: true }),
    statements: 8,
    pages: 90,
  },
  {
    route: "GET /api/v1/me/automation-messages/{clubId}/{messageId}",
    persona: "peter",
    method: "GET",
    url: () => `/api/v1/me/automation-messages/${key("ikn")}/${ids.peterMessage}?locale=sv`,
    statements: 4,
    pages: 30,
  },
  {
    route: "GET /api/v1/ops/applet-reviews",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/applet-reviews",
    mfa: true,
    statements: 3,
    pages: 30,
  },
  // Watches (P3.19): the club's sources and watches, the inbox (keyset)
  // with its unread count, marking an item read or handled, forwarding it
  // as a draft, and the operators' source list. Each starts from the club's
  // subscriptions and each source's items by (source, time) (indexes),
  // never from all items; the unread count stops at 100.
  {
    route: "GET /api/v1/clubs/{clubId}/watch-sources",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/watch-sources`,
    statements: 1,
    pages: 30,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/watches",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/watches`,
    statements: 1,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/watches/items",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/watches/items?limit=30`,
    statements: 1,
    // A page per followed source from its item index (the next 31 of
    // each, about one heap page per item as items of many sources arrive
    // together), merged: the cost follows the subscriptions and the page.
    pages: 260,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/watches/items/unread-count",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/watches/items/unread-count`,
    statements: 1,
    pages: 50,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/watches/items/{itemId}/read",
    persona: "sara",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/watches/items/${watch.item}/read`,
    statements: 2,
    pages: 40,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/watches/items/{itemId}/handled",
    persona: "sara",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/watches/items/${watch.item}/handled`,
    statements: 2,
    pages: 40,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/watches/items/{itemId}/forward",
    persona: "sara",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/watches/items/${watch.item}/forward`,
    body: () => ({}),
    statements: 9,
    pages: 220,
  },
  {
    route: "GET /api/v1/ops/watch-sources",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/watch-sources?limit=50",
    mfa: true,
    statements: 1,
    pages: 50,
  },
  // The operator console's pages (P3.26 part B): they read last night's
  // numbers and the failed jobs, never the clubs' large tables.
  {
    route: "GET /api/v1/ops/overview",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/overview",
    mfa: true,
    // Twelve of them are the backup status (the last run of each kind).
    statements: 17,
    pages: 40,
  },
  {
    route: "GET /api/v1/ops/clubs",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/clubs?limit=50",
    mfa: true,
    statements: 2,
    pages: 30,
  },
  {
    route: "GET /api/v1/ops/clubs/{clubId}",
    persona: "operator",
    method: "GET",
    url: () => `/api/v1/ops/clubs/${key("svk")}`,
    mfa: true,
    // Also with an open invitation from an operator: its waiting time and whether it was seen.
    statements: 6,
    // The job queue is read whole: here everything the seed enqueued, no worker
    // running, and not what the cases above enqueued.
    pages: 110,
    reset: forgetNewJobs,
  },
  {
    route: "GET /api/v1/ops/club-creation-requests",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/club-creation-requests?status=pending&limit=50",
    mfa: true,
    statements: 1,
    pages: 20,
  },
  {
    route: "GET /api/v1/ops/jobs",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/jobs",
    mfa: true,
    statements: 3,
    // The job queue is read whole: here everything the seed enqueued, no worker
    // running, and not what the cases above enqueued.
    pages: 110,
    reset: forgetNewJobs,
  },
  {
    route: "GET /api/v1/ops/applets",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/applets?limit=50",
    mfa: true,
    statements: 2,
    pages: 70,
  },
  {
    route: "GET /api/v1/ops/database-report",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/database-report?days=7",
    mfa: true,
    statements: 2,
    pages: 30,
  },
  {
    route: "GET /api/v1/ops/operators",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/operators",
    mfa: true,
    statements: 1,
    pages: 20,
  },
  {
    route: "GET /api/v1/ops/operator-actions",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/operator-actions?limit=50",
    mfa: true,
    statements: 1,
    pages: 20,
  },
  // Who may switch the app to the test server (S.4).
  {
    route: "GET /api/v1/ops/test-users",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/test-users?limit=50",
    mfa: true,
    statements: 1,
    pages: 20,
  },
  // Messages to the clubs (part C): the counts are kept on the message and per
  // club, so no page counts the clubs or the receipts.
  {
    route: "GET /api/v1/ops/platform-messages",
    persona: "operator",
    method: "GET",
    url: () => "/api/v1/ops/platform-messages?limit=50",
    mfa: true,
    statements: 2,
    pages: 20,
  },
  {
    route: "GET /api/v1/ops/platform-messages/{messageId}",
    persona: "operator",
    method: "GET",
    url: () => `/api/v1/ops/platform-messages/${ids.platformMessage}`,
    mfa: true,
    statements: 2,
    pages: 30,
  },
  {
    route: "GET /api/v1/ops/platform-messages/{messageId}/unconfirmed",
    persona: "operator",
    method: "GET",
    url: () => `/api/v1/ops/platform-messages/${ids.platformMessage}/unconfirmed?limit=50`,
    mfa: true,
    statements: 3,
    pages: 30,
  },
  // Support cases (part D): each by its keys, the lists by their indexes; what
  // the access opens is one page at a time, with its line in the club's log first.
  {
    route: "GET /api/v1/clubs/{clubId}/support-cases",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/support-cases?limit=50`,
    mfa: true,
    statements: 1,
    pages: 30,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/support-cases/{caseId}",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/support-cases/${ids.supportCase}`,
    mfa: true,
    statements: 3,
    pages: 40,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/support-cases",
    persona: "sara",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/support-cases`,
    body: () => ({ subject: "Budget", body: "Budget", page: "/clubs" }),
    mfa: true,
    reset: async () => {
      await forgetSupportWrites();
      await t.query("admin", "DELETE FROM support_cases WHERE created_at > $1 AND club_id = $2", [
        measuringSince,
        key("svk"),
      ]);
    },
    statements: 7,
    pages: 165,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/support-cases/{caseId}/messages",
    persona: "sara",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/support-cases/${ids.supportCase}/messages`,
    body: () => ({ body: "Budget" }),
    mfa: true,
    reset: forgetSupportWrites,
    statements: 5,
    pages: 110,
  },
  {
    route: "PUT /api/v1/clubs/{clubId}/support-cases/{caseId}/access",
    persona: "sara",
    method: "PUT",
    url: () => `/api/v1/clubs/${key("svk")}/support-cases/${ids.supportCase}/access`,
    body: () => ({ hours: 24 }),
    mfa: true,
    reset: forgetSupportWrites,
    statements: 5,
    pages: 150,
  },
  {
    route: "DELETE /api/v1/clubs/{clubId}/support-cases/{caseId}/access",
    persona: "sara",
    method: "DELETE",
    url: () => `/api/v1/clubs/${key("svk")}/support-cases/${ids.supportCase}/access`,
    mfa: true,
    reset: forgetSupportWrites,
    statements: 3,
    pages: 55,
  },
  {
    route: "GET /api/v1/ops/support/cases",
    persona: "volunteer",
    method: "GET",
    url: () => "/api/v1/ops/support/cases?limit=50",
    mfa: true,
    statements: 1,
    pages: 120,
  },
  {
    route: "GET /api/v1/ops/support/cases/{caseId}",
    persona: "volunteer",
    method: "GET",
    url: () => `/api/v1/ops/support/cases/${ids.supportCase}`,
    mfa: true,
    statements: 4,
    pages: 50,
  },
  {
    route: "POST /api/v1/ops/support/cases/{caseId}/take",
    persona: "volunteer",
    method: "POST",
    url: () => `/api/v1/ops/support/cases/${ids.freeSupportCase}/take`,
    body: () => supportNote,
    mfa: true,
    reset: forgetSupportWrites,
    statements: 5,
    pages: 90,
  },
  {
    route: "POST /api/v1/ops/support/cases/{caseId}/messages",
    persona: "volunteer",
    method: "POST",
    url: () => `/api/v1/ops/support/cases/${ids.supportCase}/messages`,
    body: () => ({ ...supportNote, body: "Budget" }),
    mfa: true,
    reset: forgetSupportWrites,
    statements: 8,
    pages: 180,
  },
  {
    route: "POST /api/v1/ops/support/cases/{caseId}/notes",
    persona: "volunteer",
    method: "POST",
    url: () => `/api/v1/ops/support/cases/${ids.supportCase}/notes`,
    body: () => ({ body: "Budget" }),
    mfa: true,
    reset: forgetSupportWrites,
    statements: 4,
    pages: 70,
  },
  {
    route: "POST /api/v1/ops/support/cases/{caseId}/close",
    persona: "volunteer",
    method: "POST",
    url: () => `/api/v1/ops/support/cases/${ids.supportCase}/close`,
    body: () => supportNote,
    mfa: true,
    reset: forgetSupportWrites,
    statements: 6,
    pages: 130,
  },
  {
    route: "GET /api/v1/ops/support/cases/{caseId}/access/settings",
    persona: "volunteer",
    method: "GET",
    url: () => `/api/v1/ops/support/cases/${ids.supportCase}/access/settings`,
    mfa: true,
    statements: 4,
    pages: 60,
  },
  {
    route: "GET /api/v1/ops/support/cases/{caseId}/access/groups",
    persona: "volunteer",
    method: "GET",
    url: () => `/api/v1/ops/support/cases/${ids.supportCase}/access/groups`,
    mfa: true,
    statements: 4,
    pages: 70,
  },
  {
    route: "GET /api/v1/ops/support/cases/{caseId}/access/roles",
    persona: "volunteer",
    method: "GET",
    url: () => `/api/v1/ops/support/cases/${ids.supportCase}/access/roles`,
    mfa: true,
    statements: 4,
    pages: 70,
  },
  {
    route: "GET /api/v1/ops/support/cases/{caseId}/access/members",
    persona: "volunteer",
    method: "GET",
    url: () => `/api/v1/ops/support/cases/${ids.supportCase}/access/members`,
    mfa: true,
    // A page of members with their groups, each by its keys: measured 352→646 pages.
    statements: 5,
    pages: 800,
  },
  {
    route: "GET /api/v1/me/platform-messages/{messageId}",
    persona: "kari",
    method: "GET",
    url: () => `/api/v1/me/platform-messages/${ids.platformMessage}?locale=sv`,
    statements: 1,
    pages: 30,
  },
  {
    route: "POST /api/v1/me/platform-messages/{messageId}/read",
    persona: "kari",
    method: "POST",
    url: () => `/api/v1/me/platform-messages/${ids.platformMessage}/read`,
    reset: unreadPlatformMessage,
    statements: 3,
    pages: 40,
  },
  {
    route: "POST /api/v1/me/platform-messages/{messageId}/confirm",
    persona: "kari",
    method: "POST",
    url: () => `/api/v1/me/platform-messages/${ids.platformMessage}/confirm`,
    reset: unreadPlatformMessage,
    statements: 4,
    // Three tables with their checks, the record history and the club's log.
    pages: 130,
  },
  // Dietary needs (P3.4): mine and my wards' (the app's settings), a
  // parent saves and withdraws a child's, the team's list for its leaders.
  // The family's age rules are read in one go (not per person).
  {
    route: "GET /api/v1/me/dietary",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/dietary",
    statements: 5,
    pages: 90,
  },
  {
    route: "PUT /api/v1/me/dietary/{personId}",
    persona: "anna",
    method: "PUT",
    url: () => `/api/v1/me/dietary/${key("elsa")}`,
    body: () => ({
      choices: ["vegetarian", "nut_allergy"],
      severe: ["nut_allergy"],
      consent: true,
    }),
    statements: 7,
    pages: 130,
  },
  {
    route: "DELETE /api/v1/me/dietary/{personId}",
    persona: "anna",
    method: "DELETE",
    url: () => `/api/v1/me/dietary/${key("elsa")}`,
    statements: 4,
    pages: 80,
  },
  {
    route: "GET /api/v1/groups/{groupId}/dietary",
    persona: "erik",
    method: "GET",
    url: () => `/api/v1/groups/${key("svk-f2017")}/dietary`,
    statements: 4,
    pages: 100,
  },
  // Profile pictures (P3.3): a parent sets their child's picture (the
  // upload link, the "uploaded" call, the state while the worker processes
  // it) and removes it. Repeated calls of "uploaded" take its cheapest path
  // (already processing); its first call adds the audit event and the
  // outbox event (2 statements more).
  {
    route: "POST /api/v1/people/{personId}/picture/uploads",
    persona: "anna",
    method: "POST",
    url: () => `/api/v1/people/${key("elsa")}/picture/uploads`,
    body: () => ({ contentType: "image/jpeg", size: 250_000 }),
    statements: 8,
    pages: 120,
  },
  {
    route: "POST /api/v1/people/{personId}/picture/uploads/{pictureId}/complete",
    persona: "anna",
    method: "POST",
    url: () => `/api/v1/people/${key("elsa")}/picture/uploads/${ids.picture}/complete`,
    statements: 4,
    pages: 60,
  },
  {
    route: "GET /api/v1/people/{personId}/picture",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/people/${key("elsa")}/picture`,
    statements: 4,
    pages: 60,
  },
  {
    route: "DELETE /api/v1/people/{personId}/picture",
    persona: "anna",
    method: "DELETE",
    url: () => `/api/v1/people/${key("elsa")}/picture?clubId=${key("svk")}`,
    statements: 4,
    pages: 60,
  },
  // Team cash desks (P3.8): IKN P2012's desk, kept by Peter (its team
  // manager and IKN's treasurer, books kept for the budgets) and read by
  // Ahmed (head coach, also through the families' summary). In IKN, so the
  // desks' writes do not fill SVK's history, audit log and vouchers. Each starts from the desk (by ID or its group's
  // unique index), its entries' (desk, date) and its contributions' indexes;
  // the overview from the club's desks. Writes lock the desk's row.
  {
    route: "GET /api/v1/clubs/{clubId}/cash-desks",
    persona: "peter",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desks`,
    statements: 7,
    pages: 40,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/cash-desks",
    persona: "peter",
    method: "POST",
    mfa: true,
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desks`,
    body: () => ({ groupId: cashDesk.spareGroup, holding: "cash" }),
    reset: () => resetSpareDesk(),
    statements: 17,
    pages: 450,
  },
  {
    route: "PATCH /api/v1/clubs/{clubId}/cash-desks/{deskId}",
    persona: "peter",
    method: "PATCH",
    mfa: true,
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}`,
    body: () => ({ sharesSummary: true }),
    statements: 4,
    pages: 50,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/cash-desk-transfers",
    persona: "peter",
    method: "POST",
    mfa: true,
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desk-transfers`,
    body: () => ({
      fromDeskId: cashDesk.id,
      toDeskId: null,
      amountMinor: 100,
      date: budgetDay(0),
      text: "Till föreningen",
    }),
    // Three for the books' monthly sums at the commit (P3.10): two locks and the sums.
    // A voucher just written is not read back before it gets its number.
    statements: 32,
    pages: 500,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/cash-desks/{deskId}/reconciliations",
    persona: "peter",
    method: "POST",
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/reconciliations`,
    body: () => ({ throughDate: budgetDay(-1), statementMinor: 0 }),
    statements: 8,
    pages: 120,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/cash-desks/{deskId}/reconciliations",
    persona: "peter",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/reconciliations`,
    statements: 2,
    pages: 15,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/cash-desks/export",
    persona: "peter",
    method: "GET",
    url: () =>
      `/api/v1/clubs/${key("ikn")}/cash-desks/export?deskId=${cashDesk.id}&from=${budgetDay(-30)}&to=${budgetDay(-1)}`,
    statements: 2,
    pages: 40,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/cash-desk-categories",
    persona: "peter",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desk-categories`,
    statements: 1,
    pages: 10,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/cash-desk-categories",
    persona: "peter",
    method: "POST",
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desk-categories`,
    body: () => ({ kind: "income", names: { sv: "Lotter", en: "Raffle", nb: "Lodd" } }),
    statements: 5,
    pages: 100,
  },
  {
    route: "PATCH /api/v1/clubs/{clubId}/cash-desk-categories/{categoryId}",
    persona: "peter",
    method: "PATCH",
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desk-categories/${cashDesk.kiosk}`,
    body: () => ({ sortOrder: 5 }),
    statements: 5,
    pages: 40,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/groups/{groupId}/cash-desk",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/groups/${key("ikn-p2012")}/cash-desk`,
    // And the club's projects: 9 statements, 38 pages.
    statements: 9,
    pages: 50,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/groups/{groupId}/cash-desk/summary",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/groups/${key("ikn-p2012")}/cash-desk/summary`,
    // version, budget, lines, accounts, cost centres and groups: 7 statements, 14→15 pages.
    statements: 7,
    pages: 40,
  },
  // Sections and collections (P3.20): IK Norrbacka's football section (P2012
  // below it, Karin owns it and keeps the register) and a collection of its
  // two youth groups (made in the setup).
  {
    route: "POST /api/v1/groups/{groupId}/move",
    persona: "goran",
    method: "POST",
    url: () => `/api/v1/groups/${key("ikn-p2012")}/move`,
    body: () => ({ parentGroupId: key("ikn-innebandy") }),
    // The scope and the new parent's (authorization); in the transaction the
    // lock, the parent, the reach it changes, the update (its closure and
    // cost centre by triggers), the audit and two events, and the group.
    statements: 10,
    pages: 350,
    reset: async () => {
      await t.query("admin", "UPDATE groups SET parent_group_id = $1 WHERE id = $2", [
        key("ikn-fotboll"),
        key("ikn-p2012"),
      ]);
    },
  },
  {
    route: "GET /api/v1/groups/{groupId}/tree",
    persona: "karin",
    method: "GET",
    url: () => `/api/v1/groups/${key("ikn-fotboll")}/tree?limit=50`,
    statements: 3,
    pages: 80,
  },
  {
    route: "GET /api/v1/groups/{groupId}/collection",
    persona: "goran",
    method: "GET",
    url: () => `/api/v1/groups/${sections.collection}/collection`,
    statements: 5,
    pages: 90,
  },
  {
    route: "PUT /api/v1/groups/{groupId}/collection",
    persona: "goran",
    method: "PUT",
    url: () => `/api/v1/groups/${sections.collection}/collection`,
    // A preview of a rule: written and read back in a savepoint, rolled back.
    body: () => ({ rule: { kinds: ["team", "training_group"] }, preview: true }),
    statements: 8,
    pages: 160,
  },
  {
    route: "GET /api/v1/groups/{groupId}/reached-members",
    persona: "karin",
    method: "GET",
    url: () => `/api/v1/groups/${key("ikn-fotboll")}/reached-members?limit=50`,
    statements: 3,
    pages: 300,
  },
  {
    route: "GET /api/v1/groups/{groupId}/money-summary",
    persona: "peter",
    method: "GET",
    url: () => `/api/v1/groups/${key("ikn-fotboll")}/money-summary`,
    statements: 5,
    pages: 200,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/cash-desks/{deskId}/entries",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/entries`,
    statements: 7,
    pages: 70,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/cash-desks/{deskId}/entries",
    persona: "peter",
    method: "POST",
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/entries`,
    body: () => ({
      kind: "cost",
      date: budgetDay(0),
      amountMinor: 2_400,
      categoryId: cashDesk.cups,
      text: "Cupavgift",
      payee: "Vårcupen",
    }),
    // Three for the books' monthly sums at the commit (P3.10): two locks and the sums.
    // A voucher just written is not read back before it gets its number.
    statements: 36,
    pages: 480,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/cash-desks/{deskId}/entries/{entryId}/reversal",
    persona: "peter",
    method: "POST",
    url: () =>
      `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/entries/${cashDesk.fresh}/reversal`,
    body: () => ({ reason: "Fel belopp" }),
    reset: () => freshCashDeskEntry(),
    // Three for the books' monthly sums at the commit (P3.10): two locks and the sums.
    // Measured 499→523 pages, nearly all of them the indexes and the history of two vouchers' rows.
    statements: 43,
    pages: 600,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/cash-desks/{deskId}/entries/{entryId}/receipts",
    persona: "peter",
    method: "POST",
    url: () =>
      `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/entries/${cashDesk.fresh}/receipts`,
    body: () => ({ explanation: "Kvittot kom bort" }),
    reset: () => freshCashDeskEntry(),
    statements: 10,
    pages: 90,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/cash-desks/{deskId}/receipt-uploads",
    persona: "peter",
    method: "POST",
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/receipt-uploads`,
    body: () => ({ fileName: "kvitto.jpg", size: 250_000 }),
    statements: 8,
    pages: 120,
  },
  {
    route:
      "POST /api/v1/clubs/{clubId}/cash-desks/{deskId}/receipts/{documentId}/versions/{versionId}/uploaded",
    persona: "peter",
    method: "POST",
    url: () =>
      `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/receipts/${cashDesk.upload.documentId}/versions/${cashDesk.upload.versionId}/uploaded`,
    body: () => ({}),
    reset: () => freshReceiptUpload(),
    statements: 6,
    pages: 95,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/cash-desks/{deskId}/receipts/{documentId}/download",
    persona: "ahmed",
    method: "GET",
    url: () =>
      `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/receipts/${cashDesk.receipt}/download`,
    statements: 5,
    pages: 45,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/cash-desks/{deskId}/contributions",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/contributions`,
    statements: 3,
    pages: 55,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/cash-desks/{deskId}/contributions",
    persona: "peter",
    method: "POST",
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/contributions`,
    body: () => ({ title: "Cup i Göteborg", amountMinor: 30_000, dueDate: budgetDay(30) }),
    statements: 8,
    pages: 130,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/cash-desks/{deskId}/contributions/{contributionId}",
    persona: "ahmed",
    method: "GET",
    url: () =>
      `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/contributions/${cashDesk.contribution}`,
    statements: 4,
    pages: 35,
  },
  {
    route:
      "POST /api/v1/clubs/{clubId}/cash-desks/{deskId}/contributions/{contributionId}/reminders",
    persona: "peter",
    method: "POST",
    url: () =>
      `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/contributions/${cashDesk.contribution}/reminders`,
    body: () => ({}),
    reset: () =>
      t
        .query(
          "admin",
          "UPDATE cash_desk_contributions SET last_reminded_on = NULL WHERE id = $1",
          [cashDesk.contribution],
        )
        .then(() => undefined),
    statements: 9,
    pages: 100,
  },
  {
    route:
      "POST /api/v1/clubs/{clubId}/cash-desks/{deskId}/contributions/{contributionId}/cancellations",
    persona: "peter",
    method: "POST",
    url: () =>
      `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}/contributions/${cashDesk.fresh}/cancellations`,
    body: () => ({}),
    reset: () => freshContribution(),
    statements: 25,
    pages: 360,
  },
  // Paying claims and buying out duties (P3.9), in IKN: Anna claims, Peter
  // (treasurer) pays, Ahmed plans P2012's duties; Sara sees SVK's credits.
  {
    route: "GET /api/v1/me/expense-claims",
    persona: "anna",
    method: "GET",
    url: () => "/api/v1/me/expense-claims",
    // 56→99 pages.
    statements: 2,
    pages: 130,
  },
  {
    route: "GET /api/v1/me/expense-claims/claimable",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/me/expense-claims/claimable?clubId=${key("ikn")}`,
    // 40→72 pages.
    // And the club's projects: 6 statements, 72 pages.
    statements: 6,
    pages: 100,
  },
  {
    route: "POST /api/v1/me/expense-claims",
    persona: "anna",
    method: "POST",
    url: () => "/api/v1/me/expense-claims",
    body: () => ({
      kind: "purchase",
      clubId: key("ikn"),
      groupId: key("ikn-f2015"),
      lines: [
        {
          spentOn: budgetDay(-1),
          description: "Bollar",
          amountMinor: 25_000,
          categoryId: cashDesk.cups,
        },
      ],
      explanation: "Kvittot försvann",
    }),
    reset: () => resetClaims(),
    // 126→150 pages.
    statements: 8,
    pages: 220,
  },
  {
    route: "PATCH /api/v1/clubs/{clubId}/expense-claims/{claimId}/accounting",
    persona: "sara",
    method: "PATCH",
    url: () => `/api/v1/clubs/${key("svk")}/expense-claims/${payouts.svkClaim}/accounting`,
    body: () => ({ projectId: payouts.hostcup }),
    reset: async () => {
      await t.query("admin", "UPDATE expense_claims SET project_id = NULL WHERE id = $1", [
        payouts.svkClaim,
      ]);
    },
    // The claim locked, the objects by club, one update, audit: 71→91 pages.
    statements: 9,
    pages: 130,
  },
  {
    route: "GET /api/v1/me/payout-accounts/{clubId}",
    persona: "anna",
    method: "GET",
    url: () => `/api/v1/me/payout-accounts/${key("ikn")}`,
    // 12→24 pages.
    statements: 3,
    pages: 40,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/payout-batches",
    persona: "peter",
    method: "POST",
    mfa: true,
    url: () => `/api/v1/clubs/${key("ikn")}/payout-batches`,
    // The preview, which every batch starts with; nothing is written.
    body: () => ({ method: "bank_file" }),
    // 28→46 pages.
    statements: 5,
    pages: 70,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/payout-batches",
    persona: "peter",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/payout-batches`,
    // 3→6 pages.
    statements: 2,
    pages: 15,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/payout-batches/{batchId}",
    persona: "peter",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/payout-batches/${payouts.batch}`,
    // 24→35 pages.
    statements: 5,
    pages: 55,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/payout-batches/{batchId}/file",
    persona: "peter",
    method: "GET",
    mfa: true,
    url: () => `/api/v1/clubs/${key("ikn")}/payout-batches/${payouts.batch}/file`,
    // 38→43 pages.
    statements: 8,
    pages: 70,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/payout-batches/{batchId}/payment-list",
    persona: "peter",
    method: "GET",
    mfa: true,
    url: () => `/api/v1/clubs/${key("ikn")}/payout-batches/${payouts.batch}/payment-list`,
    // 40→52 pages.
    statements: 6,
    pages: 80,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/groups/{groupId}/duty-buyouts",
    persona: "ahmed",
    method: "GET",
    url: () =>
      `/api/v1/clubs/${key("ikn")}/groups/${key("ikn-p2012")}/duty-buyouts?seasonId=${payouts.season}`,
    // 31→66 pages.
    statements: 3,
    pages: 90,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/groups/{groupId}/duty-quotas",
    persona: "ahmed",
    method: "GET",
    url: () =>
      `/api/v1/clubs/${key("ikn")}/groups/${key("ikn-p2012")}/duty-quotas?seasonId=${payouts.season}`,
    // 56→100 pages.
    statements: 7,
    pages: 140,
  },
  // The app's writes (P3.9 part B): a claim's receipt, buying out one of
  // Elsa's shifts, undoing Maja's, one marked by hand, and a PDF receipt.
  {
    route: "POST /api/v1/clubs/{clubId}/expense-claims/receipt-uploads",
    persona: "anna",
    method: "POST",
    url: () => `/api/v1/clubs/${key("ikn")}/expense-claims/receipt-uploads`,
    body: () => ({ fileName: "kvitto.jpg", size: 250_000 }),
    // 108→122 pages.
    statements: 9,
    pages: 160,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/duty-buyouts",
    persona: "anna",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/duty-buyouts`,
    body: () => ({
      groupId: key("svk-f2017"),
      seasonId: payouts.svkSeason,
      countsForPersonId: key("elsa"),
      shares: 1,
      amountMinor: 25_000,
    }),
    reset: () => resetBuyouts(),
    // 144→160 pages.
    statements: 17,
    pages: 210,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/duty-buyouts/{buyoutId}/cancellation",
    persona: "erik",
    method: "POST",
    url: () => `/api/v1/clubs/${key("svk")}/duty-buyouts/${payouts.majaBuyout}/cancellation`,
    body: () => ({}),
    reset: () => resetBuyouts(),
    // 125 pages.
    statements: 12,
    pages: 170,
  },
  {
    route: "POST /api/v1/clubs/{clubId}/groups/{groupId}/duty-buyouts",
    persona: "ahmed",
    method: "POST",
    url: () => `/api/v1/clubs/${key("ikn")}/groups/${key("ikn-p2012")}/duty-buyouts`,
    body: () => ({
      seasonId: payouts.season,
      countsForPersonId: payouts.player,
      shares: 1,
      amountMinor: 30_000,
      paidOn: budgetDay(-1),
      received: "cash",
    }),
    reset: () => resetBuyouts(),
    // Posted at once, as a cost of a cash desk. 449→503 pages.
    statements: 41,
    pages: 650,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/payment-requests/{requestId}/receipt",
    persona: "anna",
    method: "GET",
    url: () =>
      `/api/v1/clubs/${key("svk")}/payment-requests/${payouts.elsaRequest}/receipt?kind=payment`,
    // 3 pages.
    statements: 3,
    pages: 10,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/fee-credits",
    persona: "sara",
    method: "GET",
    url: () => `/api/v1/clubs/${key("svk")}/fee-credits`,
    // 9→12 pages.
    statements: 2,
    pages: 20,
  },
  {
    route: "GET /api/v1/clubs/{clubId}/cash-desks/{deskId}",
    persona: "ahmed",
    method: "GET",
    url: () => `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}`,
    // 11→15 pages.
    statements: 2,
    pages: 25,
  },
  {
    route: "PATCH /api/v1/me/preferences",
    persona: "anna",
    method: "PATCH",
    url: () => "/api/v1/me/preferences",
    body: () => ({ theme: "dark" }),
    statements: 1,
    pages: 10,
  },
];

/**
 * Endpoints the app calls that are measured elsewhere or are not worth a
 * budget here, with the reason.
 */
/** The app's duty planner's period: two weeks back, six weeks ahead. */
function dutyPeriod(): string {
  const day = (offset: number) =>
    new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
  return `from=${day(-14)}&to=${day(42)}`;
}

const NOT_HERE: Record<string, string> = {
  // Shared training content (P3.13 part D).
  "GET /api/v1/public/training-items/{slug}/pictures/{pictureId}/{size}":
    "one query by the slug's and the picture's keys, then the object storage (training-sharing tests)",
  "POST /api/v1/shared-training-items/{sharedItemId}/reports": "as a visitor's (measured above)",
  "POST /api/v1/ops/shared-content-reports/{reportId}/decision":
    "a rare write by key: the item and its open reports by their index, audit and outbox",
  // Groups, money and duties in the app (P3.2 part C): writes the web makes
  // too, covered by the waitlists, expenses and duties tests; each reads or
  // locks its row by key, checks its policy and writes with audit and history.
  "POST /api/v1/groups/{groupId}/waitlist/{entryId}/offer":
    "the entry by key, the group's places and the queue before it (waitlists tests)",
  "POST /api/v1/groups/{groupId}/waitlist/{entryId}/admit": "as an offer, plus the membership",
  "POST /api/v1/groups/{groupId}/waitlist/{entryId}/withdraw-offer": "the entry by key",
  "POST /api/v1/groups/{groupId}/waitlist/{entryId}/remove": "the entry by key",
  "POST /api/v1/clubs/{clubId}/expense-claims/{claimId}/decision":
    "the claim by key, the attester's scope, one update (expenses tests)",
  "POST /api/v1/clubs/{clubId}/duty-shifts": "one shift (duties tests)",
  "PATCH /api/v1/clubs/{clubId}/duty-shifts/{shiftId}": "the shift by key",
  "DELETE /api/v1/clubs/{clubId}/duty-shifts/{shiftId}": "the shift by key and its assignments",
  "POST /api/v1/clubs/{clubId}/duty-shifts/{shiftId}/assignments":
    "the shift by key, the person's checks, one assignment",
  "DELETE /api/v1/clubs/{clubId}/duty-shifts/{shiftId}/assignments/{assignmentId}":
    "the assignment by key",
  "POST /api/v1/clubs/{clubId}/duty-shifts/{shiftId}/assignments/{assignmentId}/status":
    "the assignment by key",
  "POST /api/v1/clubs/{clubId}/groups/{groupId}/duty-shifts": "as the club's",
  "PATCH /api/v1/clubs/{clubId}/groups/{groupId}/duty-shifts/{shiftId}": "as the club's",
  "DELETE /api/v1/clubs/{clubId}/groups/{groupId}/duty-shifts/{shiftId}": "as the club's",
  "POST /api/v1/clubs/{clubId}/groups/{groupId}/duty-shifts/{shiftId}/assignments": "as the club's",
  "DELETE /api/v1/clubs/{clubId}/groups/{groupId}/duty-shifts/{shiftId}/assignments/{assignmentId}":
    "as the club's",
  "POST /api/v1/clubs/{clubId}/groups/{groupId}/duty-shifts/{shiftId}/assignments/{assignmentId}/status":
    "as the club's",
  // Members and joining in the app (P3.2 part B, #17): writes the web makes
  // too, covered by the joining, invitations, waitlists, onboarding and
  // memberships tests; each reads or locks its row by key, checks its
  // policy and writes with audit, history and outbox.
  "PATCH /api/v1/clubs/{clubId}/members/{personId}/membership":
    "one membership by key; ending it ends the person's groups and roles (memberships tests)",
  "POST /api/v1/clubs/{clubId}/invitations":
    "one invitation and its group rows (invitations tests)",
  "POST /api/v1/clubs/{clubId}/invitations/{invitationId}/revoke": "one invitation by key",
  "POST /api/v1/clubs/{clubId}/join-requests":
    "a request per applicant (at most ten), or a membership in an open club (joining tests)",
  "POST /api/v1/clubs/{clubId}/join-requests/{joinRequestId}/decision":
    "the request by key, a membership on approval, the linked queue entries (joining tests)",
  "POST /api/v1/groups/{groupId}/waitlist": "one queue entry (waitlists tests)",
  "POST /api/v1/invitations/accept":
    "the invitation by its hash, a membership and the preset groups and roles (invitations tests)",
  "POST /api/v1/manager-handovers/{handoverId}/accept":
    "the hand-over by key, the club's manager assignments swapped (onboarding tests)",
  "POST /api/v1/manager-handovers/{handoverId}/cancel": "the hand-over by key",
  "POST /api/v1/manager-handovers/{handoverId}/decline": "the hand-over by key",
  "POST /api/v1/me/join-requests/{joinRequestId}/withdraw": "the request by key (joining tests)",
  "POST /api/v1/me/waitlists/{entryId}/accept":
    "the entry by key, a membership or a join request (waitlists tests)",
  "POST /api/v1/me/waitlists/{entryId}/decline":
    "the entry by key, the next offer (waitlists tests)",
  "POST /api/v1/me/waitlists/{entryId}/withdraw": "the entry by key (waitlists tests)",
  // Administration in the app (P3.2): writes the web makes too, covered by
  // the roles, onboarding and memberships tests; each locks or reads its
  // resource by key, checks its policy (a second factor for roles) and
  // writes with audit, history and outbox.
  "POST /api/v1/clubs/{clubId}/roles": "a rare write: one role and its permissions (roles tests)",
  "PATCH /api/v1/clubs/{clubId}/roles/{roleId}":
    "the role locked by key, its permissions replaced, the holders' caches invalidated",
  "DELETE /api/v1/clubs/{clubId}/roles/{roleId}":
    "the role by key, its assignments moved or ended (roles tests)",
  "POST /api/v1/clubs/{clubId}/roles/from-template": "as creating a role, from the template",
  "POST /api/v1/clubs/{clubId}/role-assignments": "one assignment by key (roles tests)",
  "DELETE /api/v1/clubs/{clubId}/role-assignments/{assignmentId}": "one assignment by key",
  "POST /api/v1/clubs/{clubId}/managers":
    "the club locked by key, one assignment (onboarding tests)",
  "DELETE /api/v1/clubs/{clubId}/managers/{personId}":
    "the club locked by key, the managers counted, one assignment ended",
  "POST /api/v1/clubs/{clubId}/manager-handovers":
    "one hand-over and its notice (onboarding tests)",
  "POST /api/v1/groups/{groupId}/members":
    "the group's policy and places, one membership (memberships tests)",
  "DELETE /api/v1/groups/{groupId}/memberships/{membershipId}": "one membership by key",
  // Laying out a programme (P2.9) is a write that is not repeatable: a
  // constant number of statements per kind of item (one insert of all the
  // activities, their groups, the read model, audit, outbox; the same for the
  // shifts), about 40 whatever the size; timed with 300 items in
  // programmes.integration.test.ts. The web calls it, the app does not.
  "POST /api/v1/clubs/{clubId}/programme-templates/{templateId}/apply":
    "a rare write with bulk inserts (programmes tests, 300 items)",
  // The app's everyday actions (P2.7g): writes the web makes too, covered by
  // the activities, announcements, chat and car-pool tests; each reads its
  // resource by key, checks its policy and writes with audit and outbox.
  "POST /api/v1/groups/{groupId}/activities":
    "a rare write: the group's policy, one insert per group, the call-up's invitees",
  "PATCH /api/v1/activities/{activityId}": "a rare write by key (activities tests)",
  "POST /api/v1/activities/{activityId}/cancel": "as changing it",
  "POST /api/v1/activities/{activityId}/restore": "as changing it",
  "PUT /api/v1/me/carpool-settings": "one account row by key",
  "POST /api/v1/activities/{activityId}/match/notes/{noteId}/uploaded":
    "the note by its key, one update and an outbox event (matches tests)",
  "GET /api/v1/activities/{activityId}/match/notes/{noteId}/audio":
    "the note by its key; the link is signed offline",
  "DELETE /api/v1/activities/{activityId}/match/notes/{noteId}":
    "the note by its key and one delete (matches tests)",
  "PUT /api/v1/groups/{groupId}/match-formats":
    "a rare write: one row by the group, audit, and the answer as reading it",
  "PUT /api/v1/clubs/{clubId}/match-formats/{format}/rules":
    "a rare write: one row by the club and the form, audit",
  "POST /api/v1/groups/{groupId}/match-formations":
    "a rare write: the club's formats and formations by their index, one insert, audit",
  "PATCH /api/v1/activities/{activityId}/carpool/offers/{offerId}":
    "the offer locked by key and its bookings (carpools tests)",
  "DELETE /api/v1/activities/{activityId}/carpool/offers/{offerId}":
    "as changing it, plus the bookers' notices through the outbox",
  "POST /api/v1/clubs/{clubId}/announcements":
    "a rare write: one insert, the audience's rows, audit and outbox (announcements tests)",
  "POST /api/v1/clubs/{clubId}/groups/{groupId}/announcements": "as the club's",
  "PATCH /api/v1/clubs/{clubId}/announcements/{announcementId}": "a rare write by key",
  "POST /api/v1/clubs/{clubId}/announcements/{announcementId}/withdraw": "as changing it",
  "POST /api/v1/clubs/{clubId}/groups/{groupId}/chats":
    "a rare write: the group's policy, one chat and its members (chat tests)",
  // Volunteer duties (P2.6): writes that cannot repeat; the duties tests
  // cover them. Each locks the shift and reads it, its assignments and the
  // family's guardianships by key.
  "POST /api/v1/clubs/{clubId}/duty-shifts/{shiftId}/signups":
    "the shift locked by key, its assignments, the family, one insert, audit and outbox",
  "DELETE /api/v1/clubs/{clubId}/duty-shifts/{shiftId}/signups/{assignmentId}":
    "as a sign-up: one delete by key, audit and outbox",
  "POST /api/v1/clubs/{clubId}/duty-assignments/{assignmentId}/swaps":
    "the assignment by key, the family, one insert, audit and outbox",
  "POST /api/v1/clubs/{clubId}/duty-swaps/{swapId}/take":
    "the swap and its assignment locked by key, one update each, audit and outbox",
  "POST /api/v1/clubs/{clubId}/duty-swaps/{swapId}/accept": "as taking an offer",
  "POST /api/v1/clubs/{clubId}/duty-swaps/{swapId}/decline": "the swap by key, one update, audit",
  "POST /api/v1/clubs/{clubId}/duty-swaps/{swapId}/withdraw": "as declining",
  // Car pools (P2.5): writes that cannot repeat (each changes what the next
  // finds); the carpools tests cover them. Each locks the activity, reads the
  // car's seats by the offer's index and the people's guardians by key.
  "POST /api/v1/activities/{activityId}/carpool/offers":
    "the activity and the driver by key, one or two inserts, audit and outbox",
  "POST /api/v1/activities/{activityId}/carpool/offers/{offerId}/bookings":
    "the car's seats by its offer, the rule of two, one insert, audit and outbox",
  "DELETE /api/v1/activities/{activityId}/carpool/offers/{offerId}/bookings/{bookingId}":
    "as a booking: one update by key, the car's seats, audit and outbox",
  "POST /api/v1/me/carpool-bookings/{bookingId}/confirm":
    "as a booking: the guardian check by key, one update, audit and outbox",
  // The file archive (P2.2, ADR 0049): the reads the pages make are measured
  // above (CASES); these writes and rarer reads are covered by the documents tests.
  "GET /api/v1/clubs/{clubId}/documents/{documentId}/versions/{versionId}/download":
    "as the current version's download (measured above)",
  "POST /api/v1/clubs/{clubId}/folders": "a rare write: the audience, one insert, audit",
  "POST /api/v1/clubs/{clubId}/groups/{groupId}/folders": "as the club's",
  "POST /api/v1/clubs/{clubId}/folders/{folderId}/folders": "as a top-level folder, plus the path",
  "PATCH /api/v1/clubs/{clubId}/folders/{folderId}": "a rare write by key (documents tests)",
  "DELETE /api/v1/clubs/{clubId}/folders/{folderId}":
    "a rare write: the tree by its parent index, audit and outbox (documents tests)",
  "POST /api/v1/clubs/{clubId}/folders/{folderId}/uploads":
    "the club's storage lock and usage (its index), two inserts, audit (documents tests)",
  "POST /api/v1/clubs/{clubId}/documents/{documentId}/versions": "as an upload",
  "POST /api/v1/clubs/{clubId}/documents/{documentId}/versions/{versionId}/uploaded":
    "one version by key, audit and outbox",
  "PATCH /api/v1/clubs/{clubId}/documents/{documentId}": "a rare write by key (documents tests)",
  "DELETE /api/v1/clubs/{clubId}/documents/{documentId}": "one update by key, audit and outbox",
  "GET /api/v1/events/{eventId}/attachments": "as the activity's (measured above)",
  "PUT /api/v1/activities/{activityId}/attachments":
    "a rare write: each new document's policy, one delete and one insert, audit",
  "PUT /api/v1/events/{eventId}/attachments": "as the activity's",
  "POST /api/v1/activities/{activityId}/attachments/uploads":
    "as an upload, plus the notices folder (found by its index or created once)",
  "POST /api/v1/events/{eventId}/attachments/uploads": "as the activity's",
  "GET /api/v1/clubs/{clubId}/storage": "a settings page: usage per group by the usage index",
  "PUT /api/v1/clubs/{clubId}/storage": "a rare write under the club's storage lock",
  "GET /api/v1/public/clubs/{slug}/documents":
    "the club's public pages (Phase 3): its folders' tree and public audiences",
  "GET /api/v1/public/clubs/{slug}/documents/{documentId}/download": "as the list",
  "PUT /api/v1/people/{personId}/protection":
    "a rare write: one lock, one update, audit and outbox (protection tests)",
  "POST /api/v1/me/calendar-feeds":
    "once per subscription; the people check and one insert (calendar tests)",
  "POST /api/v1/me/account/deletion":
    "needs a recent login; the preview's statements and one insert (privacy tests)",
  "DELETE /api/v1/me/account/deletion": "one update by key, plus an audit row",
  "GET /api/v1/clubs/{clubId}/fee-invoices/{invoiceId}/pdf":
    "a signed link to the stored PDF on a tap: the invoice's access check by key (fees tests)",
  "GET /api/v1/clubs/{clubId}/fee-invoices/{invoiceId}/reminders/{reminderId}/pdf":
    "as the invoice's",
  "PUT /api/v1/me/push-devices": "needs a push provider; one upsert by token hash",
  "DELETE /api/v1/me/push-devices/{deviceId}": "one delete by primary key",
  "PUT /api/v1/me/notification-settings": "one account row",
  "DELETE /api/v1/me/sessions/{sessionId}": "Valkey, plus an audit row and the revocation",
  "PUT /api/v1/activities/{activityId}/attendance": "leaders after a session; attendance tests",
  "POST /api/v1/activities/{activityId}/attendance/done":
    "a rare write: the sheet as GET, one mark for the absent, audit and outbox (attendance tests)",
  "DELETE /api/v1/activities/{activityId}/responses/{personId}": "as the PUT",
  "PUT /api/v1/events/{eventId}/registrations/{personId}": "sign-up under a lock; events tests",
  "DELETE /api/v1/events/{eventId}/registrations/{personId}": "as the sign-up",
  "POST /api/v1/events/{eventId}/registrations/{personId}/accept": "as the sign-up",
  "POST /api/v1/events/{eventId}/registrations/{personId}/decline": "as the sign-up",
  "DELETE /api/v1/people/{personId}/consents/{purpose}": "as giving one",
  "POST /api/v1/me/clubs/{clubId}/leave": "once per membership; privacy tests",
  "DELETE /api/v1/me/clubs/{clubId}/assignments/{assignmentId}": "once per assignment",
  "POST /api/v1/clubs/{clubId}/chats/{chatId}/join":
    "once per chat; the membership upsert and the guardian rule (chat tests)",
  "POST /api/v1/clubs/{clubId}/chats/{chatId}/leave": "as joining",
  "PUT /api/v1/clubs/{clubId}/chats/{chatId}/settings": "one member row by key",
  "POST /api/v1/clubs/{clubId}/chats/{chatId}/messages/{messageId}/reactions":
    "one row by key in the message's partition",
  "PATCH /api/v1/clubs/{clubId}/chats/{chatId}/messages/{messageId}":
    "the message by key and one version row (chat tests)",
  "DELETE /api/v1/clubs/{clubId}/chats/{chatId}/messages/{messageId}": "as editing",
  "POST /api/v1/clubs/{clubId}/chats/{chatId}/reports":
    "a rare write: the message by key, one insert, audit and outbox (safeguarding tests)",
  "POST /api/v1/clubs/{clubId}/chats/{chatId}/messages/{messageId}/moderate":
    "a rare write by a chat's managers: the message by key, audit and outbox",
  "POST /api/v1/clubs/{clubId}/direct-chats":
    "once per pair; the refusal check and the lookup by both people (chat tests)",
  // Profile pictures (P3.3): a leader's moderation cannot be repeated (the
  // second call has nothing to take away: 404).
  "POST /api/v1/clubs/{clubId}/people/{personId}/picture/remove":
    "a rare write: the club profile and picture by key, audit and outbox (person-pictures tests)",
  "POST /api/v1/groups/{groupId}/members/{personId}/picture/remove":
    "as in the club, plus the group membership by key",
};

async function measure(c: Case): Promise<StatementCost> {
  const headers = c.persona
    ? {
        authorization: `Bearer ${await devToken(key(c.persona), {
          sid: `budget-${c.persona}`,
          ...(c.mfa ? { mfa: true } : {}),
        })}`,
      }
    : {};
  const request = async () => {
    const res = await app.app
      .getHttpAdapter()
      .getInstance()
      .inject({
        method: c.method,
        url: c.url(),
        headers: { ...headers, ...c.headers?.() },
        ...(c.body ? { payload: c.body() } : {}),
        ...(c.from ? { remoteAddress: c.from() } : {}),
      } satisfies InjectOptions);
    const refused = res.statusCode >= 300 && res.statusCode !== 304;
    expect(refused, `${c.route}: ${res.statusCode} ${res.body.slice(0, 200)}`).toBe(false);
  };
  // Warm: the connection's catalogue cache, the relationship set and the protected sets.
  // The public pages read through PL/pgSQL functions, whose statements PostgreSQL plans
  // anew on a connection's first five calls: the catalogue pages that reads are counted
  // with the function's own, and vary from run to run.
  for (let i = 0; i < (c.persona ? 2 : 6); i++) {
    await c.reset?.();
    await request();
  }
  // The steady state (packages/db/src/testing/statement-cost.ts).
  const cost = await cheapestCost(t, c.route, request, c.reset);
  if (process.env.BUDGET_DEBUG) {
    // eslint-disable-next-line no-console -- BUDGET_DEBUG only
    console.log(`### ${c.route}\n${await costDetails(t)}`);
  }
  await c.reset?.();
  return cost;
}

function mobileRoutes(): string[] {
  const root = join(import.meta.dirname, "../../mobile/src");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.tsx?$/.test(name) && !name.includes(".test.")) files.push(path);
    }
  };
  walk(root);
  const routes = new Set<string>();
  for (const file of files) {
    for (const m of readFileSync(file, "utf8").matchAll(
      /api\.(GET|POST|PUT|PATCH|DELETE)\("([^"]+)"/g,
    )) {
      routes.add(`${m[1]} ${m[2]}`);
    }
  }
  return [...routes].sort();
}

/** Watches (P3.19): the demo's (SVK follows RF and the volleyball feed with keywords), and more. */
const watch = { rf: "", feed: "", item: "" };

/**
 * Sources and items for the watches' cases, on the demo's: `perSource`
 * more items for each of SVK's two sources and `noise` sources of another
 * country with up to 300 items, followed (with read marks) by up to 20
 * other clubs. The item read, handled and forwarded is one of the demo's.
 */
async function addWatchData(stage: number, perSource: number, noise: number): Promise<void> {
  if (!watch.rf) {
    const { rows } = await t.query<{ rf: string; feed: string; item: string }>(
      "admin",
      `SELECT (SELECT id FROM watch_sources WHERE catalogue_key = 'se.rf') AS rf,
         (SELECT id FROM watch_sources WHERE added_by_club_id = $1 AND kind = 'feed'
          ORDER BY id LIMIT 1) AS feed,
         (SELECT id FROM watch_items WHERE guid = 'rf-2026-lok-stod-regler') AS item`,
      [key("svk")],
    );
    watch.rf = rows[0]!.rf;
    watch.feed = rows[0]!.feed;
    watch.item = rows[0]!.item;
    if (!watch.rf || !watch.feed || !watch.item) throw new Error("the demo's watches are missing");
  }
  const { rows: noiseSources } = await t.query<{ id: string }>(
    "admin",
    `INSERT INTO watch_sources (kind, url, catalogue, catalogue_key, country, name)
     SELECT 'feed', 'https://noise.example.org/' || $1 || '/' || n, true,
       'dk.noise' || $1 || '-' || n, 'DK', '{"sv":"Brus","en":"Noise","nb":"Støy"}'
     FROM generate_series(1, $2::int) n RETURNING id`,
    [stage, noise],
  );
  // Every other item mentions one of the feed's keywords: a page fills from the newest.
  const counts = [
    ...[watch.rf, watch.feed].map((id) => [id, perSource] as const),
    ...noiseSources.map((r) => [r.id, Math.min(perSource, 300)] as const),
  ];
  for (const [source, count] of counts) {
    await t.query(
      "admin",
      `INSERT INTO watch_items (source_id, guid, title, link, published_at, sort_at, summary,
         categories, fetched_at)
       SELECT $1, $2 || '-' || n,
         CASE WHEN n % 2 = 0 THEN 'Ungdomsläger ' || n ELSE 'Nyhet ' || n END,
         'https://www.rf.se/nyheter/' || $2 || '-' || n,
         now() - (n + $3::int) * interval '20 minutes', now() - (n + $3::int) * interval '20 minutes',
         'En kort sammanfattning av nyheten.', '{Idrott}', now()
       FROM generate_series(1, $4::int) n`,
      [source, `s${stage}`, (stage - 1) * 10_000, count],
    );
  }
  // Other clubs follow RF and the noise sources and read some items.
  await t.query(
    "admin",
    `INSERT INTO club_watch_subscriptions (club_id, source_id)
     SELECT c.id, s.id FROM (SELECT id FROM clubs WHERE id <> $1 ORDER BY id LIMIT 20) c
     CROSS JOIN (SELECT unnest($2::uuid[]) AS id) s
     ON CONFLICT DO NOTHING`,
    [key("svk"), [watch.rf, ...noiseSources.map((r) => r.id)]],
  );
  await t.query(
    "admin",
    `INSERT INTO club_watch_item_states (club_id, item_id, read_at)
     SELECT s.club_id, i.id, now() FROM club_watch_subscriptions s
     JOIN watch_items i ON i.source_id = s.source_id AND i.guid LIKE $2 || '-%'
     WHERE s.club_id <> $1 AND i.guid ~ '[05]$'
     ON CONFLICT DO NOTHING`,
    [key("svk"), `s${stage}`],
  );
}

// --- Team cash desks (P3.8) ---------------------------------------------------

/** IKN P2012's desk and what its cases need (made through the API in beforeAll). */
const cashDesk = {
  id: "",
  kiosk: "",
  cups: "",
  contribution: "",
  receipt: "",
  spareGroup: "",
  /** The entry or contribution a write case acts on, made again before each request. */
  fresh: "",
  upload: { documentId: "", versionId: "" },
};

/** IK Norrbacka's collection of its youth groups (P3.20), made in the setup. */
const sections = { collection: "" };

/** The collection: Göran (club manager) makes it and picks P2012 and F2015. */
async function addCollection(): Promise<void> {
  const made = await asPersona<{ id: string }>(
    "goran",
    "POST",
    `/api/v1/clubs/${key("ikn")}/groups`,
    { name: "Ungdom", kind: "collection" },
  );
  sections.collection = made.id;
  await asPersona("goran", "PUT", `/api/v1/groups/${made.id}/collection`, {
    groupIds: [key("ikn-p2012"), key("ikn-f2015")],
  });
}

/** A date `offset` days from today (UTC, as the cases' dates). */
const budgetDay = (offset: number) =>
  new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);

/** A request as a persona, not measured. */
async function asPersona<T>(
  persona: string,
  method: "GET" | "POST" | "PATCH" | "PUT",
  url: string,
  body?: Record<string, unknown>,
  mfa = false,
): Promise<T> {
  const token = await devToken(key(persona), { sid: `setup-${persona}`, ...(mfa ? { mfa } : {}) });
  const res = await app.app
    .getHttpAdapter()
    .getInstance()
    .inject({
      method,
      url,
      headers: { authorization: `Bearer ${token}` },
      ...(body ? { payload: body } : {}),
    } satisfies InjectOptions);
  if (res.statusCode >= 300) throw new Error(`${method} ${url}: ${res.body.slice(0, 300)}`);
  return (res.body ? res.json() : null) as T;
}

const deskUrl = () => `/api/v1/clubs/${key("ikn")}/cash-desks/${cashDesk.id}`;

async function freshCashDeskEntry(): Promise<void> {
  const entry = await asPersona<{ id: string }>("peter", "POST", `${deskUrl()}/entries`, {
    kind: "cost",
    date: budgetDay(0),
    amountMinor: 1_100,
    categoryId: cashDesk.cups,
    text: "Avslutning",
  });
  cashDesk.fresh = entry.id;
}

async function freshContribution(): Promise<void> {
  const made = await asPersona<{ contributionId: string }>(
    "peter",
    "POST",
    `${deskUrl()}/contributions`,
    { title: "Avslutning", amountMinor: 10_000, dueDate: budgetDay(20), confirm: true },
  );
  cashDesk.fresh = made.contributionId;
}

async function freshReceiptUpload(): Promise<void> {
  cashDesk.upload = await asPersona<{ documentId: string; versionId: string }>(
    "peter",
    "POST",
    `${deskUrl()}/receipt-uploads`,
    { fileName: "kvitto.jpg", size: 250_000 },
  );
}

/** Takes away the desk the "create" case made (and its receipt folder). */
async function resetSpareDesk(): Promise<void> {
  await t.query(
    "admin",
    `WITH d AS (DELETE FROM cash_desks WHERE group_id = $1 RETURNING receipt_folder_id)
     DELETE FROM document_folders WHERE id IN (SELECT receipt_folder_id FROM d)`,
    [cashDesk.spareGroup],
  );
}

/**
 * IKN P2012's desk from the demo (books kept from this year): kiosk takings, a
 * cup fee with a receipt (made readable here: no scanner in the test), a
 * contribution for the team, added through the API.
 */
async function addCashDesk(): Promise<void> {
  const ikn = `/api/v1/clubs/${key("ikn")}`;
  const year = new Date().getUTCFullYear();
  await asPersona(
    "peter",
    "POST",
    `${ikn}/accounting/enable`,
    {
      template: "se.sports_club",
      fiscalYear: {
        startsOn: `${year}-01-01`,
        endsOn: `${year}-12-31`,
        currency: "SEK",
        method: "cash",
      },
    },
    true,
  );
  // The demo's desk (Ahmed keeps it in the club's account; Peter reconciled
  // it through the end of last month). That reconciliation is taken away,
  // so the case's (through yesterday) is after it also on a month's first day.
  const { rows: desks } = await t.query<{ id: string }>(
    "admin",
    `WITH d AS (UPDATE cash_desks SET reconciled_through = NULL WHERE group_id = $1 RETURNING id),
     r AS (DELETE FROM cash_desk_reconciliations WHERE desk_id IN (SELECT id FROM d))
     SELECT id FROM d`,
    [key("ikn-p2012")],
  );
  cashDesk.id = desks[0]!.id;
  const { items } = await asPersona<{ items: { id: string; packKey: string | null }[] }>(
    "peter",
    "GET",
    `${ikn}/cash-desk-categories`,
  );
  cashDesk.kiosk = items.find((c) => c.packKey === "income.sales")!.id;
  cashDesk.cups = items.find((c) => c.packKey === "cost.cups")!.id;
  await freshReceiptUpload();
  await t.query(
    "admin",
    `WITH v AS (UPDATE document_versions SET status = 'clean' WHERE id = $1 RETURNING id, document_id)
     UPDATE documents d SET current_version_id = v.id FROM v WHERE d.id = v.document_id`,
    [cashDesk.upload.versionId],
  );
  cashDesk.receipt = cashDesk.upload.documentId;
  await asPersona("peter", "POST", `${deskUrl()}/entries`, {
    kind: "deposit",
    date: budgetDay(0),
    amountMinor: 185_000,
    categoryId: cashDesk.kiosk,
    text: "Kiosken",
  });
  await asPersona("peter", "POST", `${deskUrl()}/entries`, {
    kind: "cost",
    date: budgetDay(0),
    amountMinor: 240_000,
    categoryId: cashDesk.cups,
    text: "Vårcupen",
    receiptDocumentIds: [cashDesk.receipt],
  });
  const made = await asPersona<{ contributionId: string }>(
    "peter",
    "POST",
    `${deskUrl()}/contributions`,
    {
      title: "Cup i Göteborg",
      amountMinor: 30_000,
      dueDate: budgetDay(14),
      confirm: true,
    },
  );
  cashDesk.contribution = made.contributionId;
  // The export's period (the last month up to yesterday): 20 entries that
  // the cases' own entries (dated today) do not add to.
  await t.query(
    "admin",
    `WITH d AS (UPDATE cash_desks SET next_entry_number = next_entry_number + 20,
                  balance_minor = balance_minor + 2000
                WHERE id = $1 RETURNING id, club_id, next_entry_number - 20 AS first)
     INSERT INTO cash_desk_entries (club_id, desk_id, number, entry_date, kind, amount_minor,
       currency, text, receipt_status)
     SELECT d.club_id, d.id, d.first + n - 1, current_date - n, 'deposit', 100, 'SEK', 'Kiosk',
       'not_needed'
     FROM d CROSS JOIN generate_series(1, 20) n`,
    [cashDesk.id],
  );
  const { rows } = await t.query<{ id: string }>(
    "admin",
    `SELECT g.id FROM groups g WHERE g.club_id = $1 AND g.archived_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM cash_desks d WHERE d.group_id = g.id)
     ORDER BY g.id LIMIT 1`,
    [key("ikn")],
  );
  cashDesk.spareGroup = rows[0]!.id;
}

/**
 * More desks and entries: `desks` desks of other clubs' groups with
 * `perDesk` entries each over the last year, and `old` entries of IKN
 * P2012 from two years ago (outside the period).
 */
async function addCashDeskData(desks: number, perDesk: number, old: number): Promise<void> {
  await t.query(
    "admin",
    `WITH g AS (
       SELECT gr.id, gr.club_id FROM groups gr
       WHERE gr.club_id <> $1 AND gr.archived_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM cash_desks d WHERE d.group_id = gr.id)
       ORDER BY gr.id LIMIT $2),
     d AS (INSERT INTO cash_desks (club_id, group_id, name, holding, currency, balance_minor,
             next_entry_number)
           SELECT club_id, id, 'Lagkassa', 'club_account', 'SEK', $3::int * 100, $3::int + 1 FROM g
           RETURNING id, club_id)
     INSERT INTO cash_desk_entries (club_id, desk_id, number, entry_date, kind, amount_minor,
       currency, text, receipt_status)
     SELECT d.club_id, d.id, n, current_date - (n % 360), 'deposit', 100, 'SEK', 'Kiosk',
       'not_needed'
     FROM d CROSS JOIN generate_series(1, $3::int) n`,
    [key("ikn"), desks, perDesk],
  );
  await t.query(
    "admin",
    `WITH d AS (UPDATE cash_desks SET next_entry_number = next_entry_number + $2::int,
                  balance_minor = balance_minor + $2::int * 100
                WHERE id = $1 RETURNING id, club_id, next_entry_number - $2::int AS first)
     INSERT INTO cash_desk_entries (club_id, desk_id, number, entry_date, kind, amount_minor,
       currency, text, receipt_status)
     SELECT d.club_id, d.id, d.first + n - 1, current_date - 730 - (n % 300), 'deposit', 100,
       'SEK', 'Kiosk', 'not_needed'
     FROM d CROSS JOIN generate_series(1, $2::int) n`,
    [cashDesk.id, old],
  );
}

/** Versions of the budgets the cases read (P3.10): two adopted, one draft. */
const clubBudgets = { svk: "", ikn: "", iknDraft: "", category: "" };

async function addClubBudgets(): Promise<void> {
  const year = new Date().getUTCFullYear();
  const make = async (club: string, persona: string, startsOn: string, endsOn: string) => {
    const url = `/api/v1/clubs/${key(club)}`;
    const made = await asPersona<{ versions: { id: string }[] }>(
      persona,
      "POST",
      `${url}/budgets`,
      {
        startsOn,
        endsOn,
      },
    );
    return { url, id: made.versions[0]!.id };
  };
  const adopt = async (persona: string, url: string, id: string) => {
    await asPersona(persona, "POST", `${url}/budget-versions/${id}/proposal`, {});
    await asPersona(
      persona,
      "POST",
      `${url}/budget-versions/${id}/adoption`,
      { adoptedOn: `${year}-01-01` },
      true,
    );
  };
  const { rows: accounts } = await t.query<{ id: string }>(
    "admin",
    `SELECT id FROM accounting_accounts WHERE club_id = $1 AND kind IN ('income', 'expense')
       AND active AND number NOT LIKE '89%' ORDER BY number LIMIT 20`,
    [key("svk")],
  );
  // The seed's budget of this year, revised with twenty accounts for the club.
  const url = `/api/v1/clubs/${key("svk")}`;
  const { items: seeded } = await asPersona<{ items: { id: string; startsOn: string }[] }>(
    "sara",
    "GET",
    `${url}/budgets`,
  );
  const thisYear = seeded.find((b) => b.startsOn === `${year}-01-01`)!;
  const revision = await asPersona<{ id: string }>(
    "sara",
    "POST",
    `${url}/budgets/${thisYear.id}/versions`,
    {},
  );
  const svk = { url, id: revision.id };
  await asPersona("sara", "PUT", `${svk.url}/budget-versions/${svk.id}/lines`, {
    lines: accounts.map((x) => ({ accountId: x.id, amountMinor: 1_000_000 })),
  });
  await adopt("sara", svk.url, svk.id);
  clubBudgets.svk = svk.id;
  const ikn = await make("ikn", "peter", `${year}-01-01`, `${year}-12-31`);
  const { items } = await asPersona<{ items: { id: string }[] }>(
    "peter",
    "GET",
    `${ikn.url}/budget-categories`,
  );
  clubBudgets.category = items[0]!.id;
  const lines = items.flatMap((c) =>
    [null, key("ikn-p2012")].map((groupId) => ({
      groupId,
      categoryId: c.id,
      amountMinor: 1_000_000,
    })),
  );
  await asPersona("peter", "PUT", `${ikn.url}/budget-versions/${ikn.id}/lines`, { lines });
  await adopt("peter", ikn.url, ikn.id);
  clubBudgets.ikn = ikn.id;
  // The seed has next year's, proposed.
  const next = await make("ikn", "peter", `${year + 2}-01-01`, `${year + 2}-12-31`);
  await asPersona("peter", "PUT", `${next.url}/budget-versions/${next.id}/lines`, { lines });
  clubBudgets.iknDraft = next.id;
}

/** Paying claims (P3.9): IKN's sent batch and P2012's season with a quota. */
const payouts = {
  svkClaim: "",
  hostcup: "",
  batch: "",
  season: "",
  player: "",
  svkSeason: "",
  majaBuyout: "",
  elsaRequest: "",
};

/** Elsa's new buy-out taken away, Maja's open again, the P2012 player's marking undone. */
async function resetBuyouts(): Promise<void> {
  await t.query(
    "admin",
    `WITH gone AS (DELETE FROM duty_buyouts WHERE counts_for_person_id = $1 AND status = 'open'
       RETURNING payment_request_id)
     DELETE FROM payment_requests WHERE id IN (SELECT payment_request_id FROM gone)`,
    [key("elsa")],
  );
  await t.query(
    "admin",
    `WITH b AS (UPDATE duty_buyouts SET status = 'open', cancelled_at = NULL WHERE id = $1
       RETURNING payment_request_id)
     UPDATE payment_requests SET status = 'open', cancelled_at = NULL
     WHERE id IN (SELECT payment_request_id FROM b)`,
    [payouts.majaBuyout],
  );
  await t.query("admin", "DELETE FROM duty_buyouts WHERE counts_for_person_id = $1", [
    payouts.player,
  ]);
  // SVK's own history and audit log are measured too: forget these writes.
  await t.query(
    "admin",
    `DELETE FROM history.record_changes
     WHERE table_name IN ('public.duty_buyouts', 'public.payment_requests') AND changed_at > $1`,
    [measuringSince],
  );
  await t.query(
    "admin",
    `DELETE FROM audit.events
     WHERE (action LIKE 'duty.buyout.%' OR action LIKE 'payment_request.%') AND created_at > $1`,
    [measuringSince],
  );
}

/** Takes away the claims the "create" case made (those of setup are decided). */
async function resetClaims(): Promise<void> {
  await t.query(
    "admin",
    `DELETE FROM expense_claims WHERE claimant_person_id = $1 AND kind = 'purchase'
       AND status = 'submitted'`,
    [key("anna")],
  );
}

/** Anna's purchases approved by Peter: one in a batch, two to pay; buy-outs and a credit. */
async function addPayouts(): Promise<void> {
  const ikn = `/api/v1/clubs/${key("ikn")}`;
  await asPersona(
    "peter",
    "PUT",
    `${ikn}/fee-settings`,
    {
      bankAccount: { kind: "bankgiro", number: "5050-1055" },
      reminderFeeMinor: null,
      terms: null,
    },
    true,
  );
  await asPersona(
    "anna",
    "PUT",
    `/api/v1/me/payout-accounts/${key("ikn")}`,
    { kind: "bankgiro", number: "5805-6201", holder: "Anna Testsson" },
    true,
  );
  // Erik's claim in SVK, which keeps its books here: what it is booked on.
  const { projects, categories } = await asPersona<{
    projects: { id: string; name: string }[];
    categories: { id: string }[];
  }>("erik", "GET", `/api/v1/me/expense-claims/claimable?clubId=${key("svk")}`);
  payouts.hostcup = projects[0]!.id;
  const svkClaim = await asPersona<{ id: string }>("erik", "POST", "/api/v1/me/expense-claims", {
    kind: "purchase",
    clubId: key("svk"),
    groupId: key("svk-f2017"),
    lines: [
      {
        spentOn: budgetDay(-1),
        description: "Koner",
        amountMinor: 12_000,
        categoryId: categories[0]!.id,
      },
    ],
    explanation: "Kvittot försvann",
  });
  payouts.svkClaim = svkClaim.id;
  const claims: string[] = [];
  for (let n = 1; n <= 3; n++) {
    const { id } = await asPersona<{ id: string }>("anna", "POST", "/api/v1/me/expense-claims", {
      kind: "purchase",
      clubId: key("ikn"),
      groupId: key("ikn-f2015"),
      lines: [
        {
          spentOn: budgetDay(-1),
          description: "Bollar",
          amountMinor: 10_000 * n,
          categoryId: cashDesk.cups,
        },
      ],
      explanation: "Kvittot försvann",
    });
    await asPersona("peter", "POST", `${ikn}/expense-claims/${id}/decision`, {
      decision: "approve",
    });
    claims.push(id);
  }
  const { batch } = await asPersona<{ batch: { id: string } }>(
    "peter",
    "POST",
    `${ikn}/payout-batches`,
    { method: "bank_file", claimIds: [claims[0]!], confirm: true },
    true,
  );
  payouts.batch = batch.id;
  const { rows } = await t.query<{ season_id: string }>(
    "admin",
    `WITH q AS (UPDATE duty_quotas SET buyout_price_minor = 30000 WHERE group_id = $1
       RETURNING club_id, group_id, season_id)
     INSERT INTO duty_buyouts (club_id, group_id, season_id, counts_for_person_id, shares,
       amount_minor, currency, status, source, paid_on)
     SELECT q.club_id, q.group_id, q.season_id, m.person_id, 1, 30000, 'SEK', 'paid', 'manual',
       current_date
     FROM q JOIN (SELECT DISTINCT group_id, person_id FROM group_memberships
       WHERE valid_to IS NULL AND group_id = $1 ORDER BY person_id LIMIT 5) m
       ON m.group_id = q.group_id
     RETURNING season_id`,
    [key("ikn-p2012")],
  );
  payouts.season = rows[0]!.season_id;
  // A P2012 player with the whole quota left.
  const { rows: free } = await t.query<{ person_id: string }>(
    "admin",
    `SELECT m.person_id FROM group_memberships m
     WHERE m.group_id = $1 AND m.function = 'member' AND m.valid_to IS NULL
       AND NOT EXISTS (SELECT 1 FROM duty_buyouts b WHERE b.counts_for_person_id = m.person_id)
       AND NOT EXISTS (SELECT 1 FROM task_assignments a
         WHERE a.counts_for_person_id = m.person_id)
     ORDER BY m.person_id LIMIT 1`,
    [key("ikn-p2012")],
  );
  payouts.player = free[0]!.person_id;
  // The seed's buy-outs in F2017: Elsa's is paid (its PDF is the worker's), Maja's open.
  const { rows: seeded } = await t.query<{
    person: string;
    id: string;
    season: string;
    request: string;
  }>(
    "admin",
    `SELECT counts_for_person_id AS person, id, season_id AS season, payment_request_id AS request
     FROM duty_buyouts WHERE group_id = $1`,
    [key("svk-f2017")],
  );
  const elsas = seeded.find((b) => b.person === key("elsa"))!;
  payouts.svkSeason = elsas.season;
  payouts.elsaRequest = elsas.request;
  payouts.majaBuyout = seeded.find((b) => b.person === key("maja"))!.id;
  await t.query(
    "admin",
    `INSERT INTO payment_receipt_documents (club_id, payment_id, object_key, sha256)
     SELECT club_id, id, 'budget/receipt.pdf', repeat('a', 64) FROM payments
     WHERE request_id = $1 AND status = 'paid'`,
    [payouts.elsaRequest],
  );
  await t.query(
    "admin",
    `INSERT INTO fee_payer_credits (club_id, payer_person_id, source, amount_minor,
       remaining_minor, currency, invoice_id)
     SELECT club_id, payer_person_id, 'overpayment', 5000, 5000, 'SEK', id
     FROM fee_invoices WHERE id = $1`,
    [ids.erikInvoice],
  );
}

/** Other clubs' paid claims in batches and buy-outs: `perClub` of each in every load club. */
async function addPayoutData(perClub: number): Promise<void> {
  const others = data.clubs.map((c) => c.id);
  await t.query(
    "admin",
    `WITH p AS (
       SELECT DISTINCT ON (club_id) club_id, person_id FROM club_memberships
       WHERE status = 'active' AND NOT club_id = ANY ($1::uuid[]) ORDER BY club_id, person_id),
     b AS (
       INSERT INTO expense_payout_batches (club_id, number, method, status, pay_on, currency,
         total_minor, payment_count, paid_on, sent_at)
       SELECT club_id, n, 'manual', 'paid', current_date, 'SEK', 100, 1, current_date, now()
       FROM p CROSS JOIN generate_series(1, $2::int) n RETURNING id, club_id),
     c AS (
       INSERT INTO expense_claims (club_id, kind, claimant_person_id, amount_minor, currency,
         status, decided_by_person_id, decided_at, paid_on, payout_batch_id, receipt_status,
         explanation)
       SELECT b.club_id, 'purchase', p.person_id, 100, 'SEK', 'paid', $3, now(), current_date,
         b.id, 'explained', 'Tappat'
       FROM b JOIN p USING (club_id) RETURNING id, club_id, claimant_person_id, payout_batch_id)
     INSERT INTO expense_payout_items (club_id, batch_id, claim_id, person_id, payout_id,
       amount_minor, status)
     SELECT club_id, payout_batch_id, id, claimant_person_id, uuidv7(), 100, 'paid' FROM c`,
    [others, perClub, key("peter")],
  );
}

const KEYS = { masterKeys: `test:${generateKeyBase64()}`, blindIndexKey: generateKeyBase64() };
/** All of them; with BUDGET_ONLY only the routes that contain its text (while working on one). */
const MEASURED = CASES.filter((c) => c.route.includes(process.env.BUDGET_ONLY ?? ""));
const before = new Map<string, StatementCost>();
const after = new Map<string, StatementCost>();

/**
 * The audit events of the training cases. SVK's audit log is measured too: it
 * reads names only when an event on its page is about something with a name,
 * so these on the first page would change its number of statements (2 to 4).
 */
const forgetTrainingEvents = () =>
  t.query(
    "admin",
    "DELETE FROM audit.events WHERE resource_type = 'training_item' OR action LIKE '%.training_plans%'",
  );

/** The same of the plans' cases, and their history: the club's own is measured too. */
const forgetPlanChanges = async () => {
  await forgetTrainingEvents();
  await t.query(
    "admin",
    `DELETE FROM history.record_changes
     WHERE table_name IN ('public.activity_training_plans', 'public.series_training_plans')
       AND changed_at > $1`,
    [measuringSince],
  );
};

/** The history of the booking cases' writes: SVK's own history is measured too. */
const forgetBookingHistory = () =>
  t.query(
    "admin",
    `DELETE FROM history.record_changes
     WHERE table_name IN ('public.booking_requests', 'public.bookings') AND changed_at > $1`,
    [measuringSince],
  );

/**
 * Facility booking (P3.15): six hours of a court on each of the past days
 * `from`..`to`. Without triggers: the club's history is measured by itself.
 */
async function addBookings(from: number, to: number): Promise<void> {
  const [club, hall, court] = [key("svk"), DEMO_BOOKING_IDS.hall, DEMO_BOOKING_IDS.court2];
  await t.query(
    "admin",
    `BEGIN; SET LOCAL session_replication_role = replica;
     WITH times AS (
       SELECT uuidv7() AS request, uuidv7() AS booking,
         date_trunc('day', now()) - d * interval '1 day' + h * interval '1 hour' AS at
       FROM generate_series(${from}, ${to}) d, generate_series(8, 13) h),
     r AS (
       INSERT INTO booking_requests (id, club_id, place_id, space_id, renter_kind, group_id,
         purpose, status, first_starts_at, last_ends_at)
       SELECT request, '${club}', '${hall}', '${court}', 'group', '${key("svk-f2017")}',
         'training', 'approved', at, at + interval '1 hour' FROM times),
     o AS (
       INSERT INTO booking_occupancies (club_id, booking_id, place_id, unit, during)
       SELECT '${club}', booking, '${hall}', u, tstzrange(at, at + interval '1 hour')
       FROM times, unnest(ARRAY[3, 4]) u)
     INSERT INTO bookings (id, club_id, request_id, place_id, space_id, starts_at, ends_at, status)
     SELECT booking, '${club}', request, '${hall}', '${court}', at, at + interval '1 hour',
       'confirmed' FROM times;
     COMMIT`,
  );
}

beforeAll(async () => {
  t = await createTestDatabase();
  await t.query("admin", "CREATE EXTENSION IF NOT EXISTS pg_stat_statements");
  await t.query("admin", "INSERT INTO app_meta.seed_mode DEFAULT VALUES");
  const env = {
    db: t.db,
    // The app reads what the seed sealed (dietary needs, P3.4): one set of keys.
    services: createCoreServices(t.db, {
      encryption: new FieldEncryption(
        createKeyring({
          masterKeys: parseMasterKeys(KEYS.masterKeys),
          blindIndexKey: KEYS.blindIndexKey,
        }),
      ),
    }),
    clock: new SeedClock(),
    addPlatformOperator: async (personId: string, appointment?: OperatorAppointment) => {
      await addOperator(t, personId, appointment);
    },
    admin: async (sql: string) => {
      await t.query("admin", sql);
    },
    billingEnabled: BILLING,
  };
  await seed(env, { scenario: "demo", data });
  // An operator's open invitation (P3.26): what an operator and the club's
  // managers read about it.
  await t.query(
    "admin",
    `INSERT INTO invitations (club_id, kind, email, token_hash, role_preset, expires_at, max_uses,
       created_by_person_id, by_operator)
     VALUES ($1, 'email', 'budget@example.test', 'budget', 'club_manager',
       now() + interval '14 days', 1, $2, true)`,
    [key("svk"), key("anna")],
  );
  // With billing on, IK Norrbacka is on the free plan, which has no file
  // archive (402): the documents cases measure it on the standard plan.
  if (BILLING) {
    await t.db.withSystem("test:budgets", { clubId: key("ikn") }, (tx) =>
      tx.execute(sql`
        UPDATE billing.subscriptions
        SET plan_id = (SELECT id FROM billing.plans WHERE key = 'standard')
        WHERE club_id = ${key("ikn")}::uuid`),
    );
  }
  await t.query("admin", "ANALYZE");
  const { rows } = await t.query<{
    activity: string;
    event: string;
    chat: string;
    message: string;
    folder: string;
    document: string;
    cup: string;
    announcement: string;
    minutes: string;
    assignment: string;
    role: string;
    programme: string;
    programmeDay: string;
    series: string;
    year: string;
    lastYear: string;
    voucher: string;
    majaRequest: string;
    alvaPayment: string;
    erikInvoice: string;
    welcomeAutomation: string;
    peterMessage: string;
    platformMessage: string;
    supportCase: string;
    freeSupportCase: string;
    teamAutomation: string;
  }>(
    "admin",
    `SELECT
       (SELECT s.id FROM activity_series s JOIN activity_series_groups sg ON sg.series_id = s.id
        WHERE sg.group_id = $1 AND (s.ends_on IS NULL OR s.ends_on > now()::date)
        ORDER BY s.id LIMIT 1) AS series,
       (SELECT a.id FROM activities a JOIN activity_groups ag ON ag.activity_id = a.id
        WHERE ag.group_id = $1 AND a.status = 'scheduled' AND a.starts_at > now()
          AND a.response_mode = 'requested' ORDER BY a.starts_at LIMIT 1) AS activity,
       (SELECT id FROM events WHERE title = 'Höstcupen i Strandviken' AND status = 'published') AS event,
       (SELECT id FROM chats WHERE default_for_group_id = $1) AS chat,
       (SELECT last_message_id FROM chats WHERE default_for_group_id = $1) AS message,
       (SELECT id FROM document_folders WHERE group_id = $2 AND name = 'Matchschema') AS folder,
       (SELECT id FROM documents WHERE name = 'Matchschema vår.pdf') AS document,
       (SELECT id FROM activities WHERE title = 'Vårcupen i Norrbacka') AS cup,
       (SELECT id FROM announcements WHERE title = 'Planen är stängd den här veckan') AS announcement,
       (SELECT d.id FROM documents d JOIN document_folders f ON f.id = d.folder_id
        WHERE f.name = 'Styrelseprotokoll' AND d.kind = 'governing' LIMIT 1) AS minutes,
       (SELECT a.id FROM task_assignments a JOIN tasks t ON t.id = a.task_id
        WHERE t.title = 'Skicka budgeten till revisorerna') AS assignment,
       (SELECT p.id FROM programmes p JOIN events e ON e.id = p.event_id
        WHERE e.title = 'Höstcupen i Strandviken' AND e.status = 'published') AS programme,
       (SELECT p.first_day::text FROM programmes p JOIN events e ON e.id = p.event_id
        WHERE e.title = 'Höstcupen i Strandviken' AND e.status = 'published') AS "programmeDay",
       (SELECT id FROM roles WHERE club_id = $3 AND scope = 'club'
          AND template_key = 'registrar') AS role,
       (SELECT id FROM accounting_fiscal_years WHERE club_id = $3 AND status = 'open'
        ORDER BY starts_on DESC LIMIT 1) AS year,
       (SELECT id FROM accounting_fiscal_years WHERE club_id = $3 AND status = 'adopted'
        ORDER BY starts_on DESC LIMIT 1) AS "lastYear",
       (SELECT v.id FROM accounting_vouchers v JOIN accounting_fiscal_years y ON y.id = v.fiscal_year_id
        WHERE v.club_id = $3 AND y.status = 'open' AND v.status = 'posted'
        ORDER BY v.number DESC LIMIT 1) AS voucher,
       (SELECT id FROM payment_requests WHERE person_id = $4 AND status = 'open'
          AND purpose NOT IN ('cash_desk_contribution', 'duty_buyout')) AS "majaRequest",
       (SELECT p.id FROM payments p JOIN payment_requests r ON r.id = p.request_id
        WHERE r.person_id = $5 AND p.status = 'paid'
          AND r.purpose <> 'cash_desk_contribution') AS "alvaPayment",
       (SELECT id FROM fee_invoices WHERE payer_person_id = $6 AND reminder_step = 1) AS "erikInvoice",
       (SELECT id FROM platform_messages LIMIT 1) AS "platformMessage",
       (SELECT id FROM support_cases WHERE status = 'open' AND handled_by_person_id IS NOT NULL) AS "supportCase",
       (SELECT id FROM support_cases WHERE handled_by_person_id IS NULL) AS "freeSupportCase",
       (SELECT i.id FROM automation_installations i
        JOIN applet_versions v ON v.id = i.applet_version_id JOIN applets a ON a.id = v.applet_id
        WHERE i.club_id = $3 AND a.key = 'laganda.welcome-club') AS "welcomeAutomation",
       (SELECT id FROM automation_messages WHERE about_person_id = $7 AND kind = 'subject'
        LIMIT 1) AS "peterMessage",
       (SELECT id FROM automation_installations WHERE group_id = $1 LIMIT 1) AS "teamAutomation"`,
    [
      key("svk-f2017"),
      key("ikn-f2015"),
      key("svk"),
      key("maja"),
      key("alva"),
      key("erik"),
      key("peter"),
    ],
  );
  // A fee run as its job leaves it, with 60 invoices to look through (P3.10).
  const run = await t.query<{ id: string }>(
    "admin",
    `WITH run AS (
       INSERT INTO fee_invoice_runs (club_id, name, plan_ids, on_date, issue_date, grouping, currency,
         invoice_count, total_minor, status, by_person_id)
       SELECT club_id, 'Budget', ARRAY[id], now()::date, now()::date, 'per_payer', 'SEK', 60, 600000,
              'previewed', $2
       FROM fee_plans WHERE club_id = $1 ORDER BY id LIMIT 1
       RETURNING id, club_id, plan_ids[1] AS plan_id),
     drafts AS (
       INSERT INTO fee_run_drafts (club_id, run_id, position, batch, payer_person_id, due_date,
         total_minor, lines)
       SELECT run.club_id, run.id, m.n, 0, m.person_id, now()::date + 30, 10000,
         jsonb_build_array(jsonb_build_object('personId', m.person_id, 'planId', run.plan_id,
           'groupId', NULL, 'description', 'Avgift', 'periodStart', now()::date,
           'periodEnd', now()::date, 'amountMinor', 10000, 'discountMinor', 0,
           'discounts', '[]'::jsonb, 'vatCode', 'se.exempt'))
       FROM run CROSS JOIN LATERAL (
         SELECT person_id, row_number() OVER (ORDER BY person_id)::int AS n
         FROM club_memberships WHERE club_id = run.club_id AND status = 'active' LIMIT 60) m
       RETURNING run_id)
     SELECT id FROM run WHERE (SELECT count(*) FROM drafts) > 0`,
    [key("svk"), key("sara")],
  );
  // Peter's notice of his welcome (the worker makes it; the seed runs no worker).
  await t.query(
    "admin",
    `INSERT INTO notifications (recipient_person_id, club_id, category, type, subject_type,
       subject_id, about_person_ids, params, dedupe_key)
     VALUES ($1, $2, 'club', 'automation.message', 'automation_message', $3, $4, '{}', $5)`,
    [
      key("peter"),
      key("ikn"),
      rows[0]!.peterMessage,
      [key("peter")],
      `automation.message:${rows[0]!.peterMessage}`,
    ],
  );
  // Elsa's picture, uploaded by Anna (P3.3): the "uploaded" call's case.
  const picture = await t.query<{ id: string }>(
    "admin",
    `INSERT INTO person_pictures (person_id, content_type, size, uploaded_by_person_id)
     VALUES ($1, 'image/jpeg', 250000, $2) RETURNING id`,
    [key("elsa"), key("anna")],
  );
  const sheets = await t.query<{ sheet: string; sheetVersion: string; work: string }>(
    "admin",
    `SELECT d.id AS sheet, d.current_version_id AS "sheetVersion", l.work_id AS work
     FROM documents d JOIN repertoire_work_documents l ON l.document_id = d.id
     WHERE d.club_id = $1 AND d.name = 'Aftonen.pdf'`,
    [key("smf")],
  );
  const badge = await t.query<{ id: string }>(
    "admin",
    "SELECT id FROM badges WHERE club_id = $1 AND name = 'Naturen'",
    [key("sjs")],
  );
  const training = await t.query<
    Pick<
      typeof ids,
      | "session"
      | "sessionVersion"
      | "sharedItem"
      | "sharedVersion"
      | "sharedSlug"
      | "sharedReport"
      | "exercise"
      | "exerciseVersion"
      | "trainingPicture"
      | "planned"
    >
  >(
    "admin",
    `WITH p AS (INSERT INTO training_pictures (club_id, content_type, size, uploaded_by_person_id)
       VALUES ($1, 'image/png', 2000, $2) RETURNING id)
     SELECT s.id AS session, s.current_version_id AS "sessionVersion",
       tp.shared_item_id AS "sharedItem", tp.shared_version_id AS "sharedVersion",
       (SELECT slug FROM shared_training_items WHERE id = tp.shared_item_id) AS "sharedSlug",
       (SELECT r.id FROM shared_content_reports r WHERE r.shared_item_id = tp.shared_item_id LIMIT 1) AS "sharedReport", e.id AS exercise, e.current_version_id AS "exerciseVersion",
       p.id AS "trainingPicture",
       (SELECT a.id FROM activities a WHERE a.series_id = $3 AND a.starts_at > now() + interval '1 day'
        ORDER BY a.starts_at LIMIT 1) AS planned
     FROM p, training_items s, training_items e, training_publications tp
     WHERE tp.version_id = s.current_version_id AND s.club_id = $1 AND s.kind = 'session' AND e.club_id = $1
       AND e.title = 'Fingerslag i trianglar'`,
    [key("svk"), key("erik"), DEMO_ACTIVITY_IDS.svkF2017Series],
  );
  // One IKN P2012 session that has just begun, for "Done" in attendance (P3.33).
  const begun = await t.query<{ id: string }>(
    "admin",
    `SELECT a.id FROM activities a JOIN activity_groups g ON g.activity_id = a.id
     WHERE g.group_id = $1 AND a.starts_at > now() - interval '1 hour' AND a.status <> 'cancelled'
     ORDER BY a.starts_at LIMIT 1`,
    [key("ikn-p2012")],
  );
  await t.query(
    "admin",
    "UPDATE activities SET starts_at = now() - interval '10 minutes', ends_at = now() + interval '3 hours', meet_at = NULL WHERE id = $1",
    [begun.rows[0]!.id],
  );
  ids = {
    ...rows[0]!,
    iknSession: begun.rows[0]!.id,
    previewedRun: run.rows[0]!.id,
    ...sheets.rows[0]!,
    ...training.rows[0]!,
    badge: badge.rows[0]!.id,
    picture: picture.rows[0]!.id,
  };
  if (process.env.BUDGET_EXPLAIN) {
    // The plans of every statement into the PostgreSQL log (docker logs).
    for (const setting of [
      "session_preload_libraries = 'auto_explain'",
      "auto_explain.log_min_duration = 0",
      "auto_explain.log_analyze = on",
      "auto_explain.log_buffers = on",
      // Also the statements inside SQL functions (app.erasure_assignments, P1.8b).
      "auto_explain.log_nested_statements = on",
    ]) {
      await t.query("admin", `ALTER DATABASE ${t.name} SET ${setting}`);
    }
  }
  app = await createTestApp({
    ENCRYPTION_MASTER_KEYS: KEYS.masterKeys,
    BLIND_INDEX_KEY: KEYS.blindIndexKey,
    NODE_ENV: "development",
    DATABASE_URL: t.url("app"),
    DEV_AUTH: "true",
    DEV_AUTH_KEY: TEST_DEV_AUTH_KEY,
    // As in production: relationship and protected sets come from Valkey.
    VALKEY_URL: process.env.VALKEY_URL ?? "redis://127.0.0.1:6379",
    // One connection, warm after the first requests: a new connection reads the
    // catalogue first (hundreds of pages once), which says nothing about a request.
    DATABASE_POOL_MAX: "1",
    // Calendar feeds (P1.11) are measured as rendered, not from the cache.
    CALENDAR_TOKEN_KEY: "calendar-token-key-for-tests-0123456789",
    CALENDAR_FEED_CACHE_SECONDS: "0",
    // Download links are signed offline (P2.2); nothing is fetched from storage.
    S3_ENDPOINT: "http://127.0.0.1:9",
    S3_PUBLIC_ENDPOINT: "https://s3.laganda.test",
    S3_REGION: "garage",
    S3_ACCESS_KEY_ID: "GKtest",
    S3_SECRET_ACCESS_KEY: "test-secret",
    ...NO_RATE_LIMITS,
  });
  await addWatchData(1, 150, 60);
  // Before IKN's books: its budget follows the modules.
  await addClubBudgets();
  await addCashDesk();
  await addCashDeskData(20, 20, 20);
  await addCollection();
  await addBookings(1, 60);
  await addPayouts();
  await addPublicPosts(1, 20);
  const { rows: postRows } = await t.query<{ id: string; picture: string }>(
    "admin",
    `SELECT p.id, i.id AS picture FROM public_posts p JOIN public_pictures i ON i.post_id = p.id
     WHERE p.slug = $1`,
    [POST_SLUG],
  );
  Object.assign(publicPost, postRows[0]);
  const { rows: asked } = await t.query<{ id: string }>(
    "admin",
    "SELECT id FROM privacy_cases WHERE state = 'answered'",
  );
  privacyCaseId = asked[0]!.id;
  measuringSince = new Date().toISOString();
  await t.query("admin", "VACUUM (ANALYZE)");
  for (const c of MEASURED) before.set(c.route, await measure(c));
  // About 30 times the people, activities, answers and notices.
  await seed(env, { scenario: "load", size: LOAD_CLUBS });
  await addWatchData(2, 3000, 60);
  await addCashDeskData(600, 30, 600);
  await addBookings(61, 1800);
  await addPayoutData(100);
  await addPublicPosts(21, 600);
  // Badges (P3.23 part C): the load clubs' members have twenty each. Not the demo
  // clubs', whose history they would fill.
  await t.query(
    "admin",
    `WITH b AS (
       INSERT INTO badges (club_id, name)
       SELECT c.id, 'Budget ' || n FROM clubs c, generate_series(1, 20) n
       WHERE NOT c.id = ANY ($1::uuid[]) RETURNING id, club_id)
     INSERT INTO badge_awards (club_id, badge_id, person_id, awarded_on)
     SELECT b.club_id, b.id, m.person_id, current_date
     FROM b JOIN club_memberships m ON m.club_id = b.club_id AND m.status = 'active'
     ON CONFLICT DO NOTHING`,
    [data.clubs.map((c) => c.id)],
  );
  // The training library (P3.13): fifty exercises in every load club
  // (not the demo clubs, as above).
  await t.query(
    "admin",
    `WITH i AS (
       INSERT INTO training_items (club_id, kind, status, shown_at, current_version_id, title, language)
       SELECT c.id, 'exercise', 'club', now(), uuidv7(), 'Budget boll ' || n, 'sv'
       FROM clubs c, generate_series(1, 50) n WHERE NOT c.id = ANY ($1::uuid[])
       RETURNING id, club_id, current_version_id)
     INSERT INTO training_item_versions (id, club_id, item_id, number, content)
     SELECT current_version_id, club_id, id, 1, '{"title": "Budget"}' FROM i`,
    [data.clubs.map((c) => c.id)],
  );
  // Questions about personal data (P3.31): a hundred in every load club, a
  // third of them waiting, each with a conversation.
  await t.query(
    "admin",
    `WITH c AS (
       INSERT INTO privacy_cases (club_id, kind, asker_kind, address_sealed, locale, state, due_at)
       SELECT c.id, 'question', 'outsider', 'x', 'sv',
         CASE WHEN n % 3 = 0 THEN 'waiting' ELSE 'answered' END, now() + n * interval '1 hour'
       FROM clubs c, generate_series(1, 100) n WHERE NOT c.id = ANY ($1::uuid[])
       RETURNING id, club_id)
     INSERT INTO privacy_case_messages (club_id, case_id, from_club, body_sealed)
     SELECT club_id, id, n = 2, 'x' FROM c, generate_series(1, 2) n`,
    [data.clubs.map((c) => c.id)],
  );
  // What the load clubs have shared (part C), older and newer than SVK's.
  await t.query(
    "admin",
    `WITH n AS (
       SELECT c.id AS club, uuidv7(CASE WHEN n % 2 = 0 THEN interval '-1 year' ELSE interval '1 hour' END) AS id,
         uuidv7() AS version, n
       FROM clubs c, generate_series(1, 200) n WHERE NOT c.id = ANY ($1::uuid[])),
     v AS (INSERT INTO shared_training_versions (id, item_id, number, licence, content, checksum)
       SELECT version, id, 1, 'cc-by-4.0', '{"title": "Budget"}', repeat('a', 64) FROM n)
     INSERT INTO shared_training_items (id, publisher_club_id, publisher_name, kind, reach,
       current_version_id, licence, title, language)
     SELECT id, club, 'Budget', 'exercise', 'clubs', version, 'cc-by-4.0', 'Budget boll ' || n, 'sv' FROM n`,
    [data.clubs.map((c) => c.id)],
  );
  // Support cases (P3.26 part D): sixty that wait, and two thousand closed ones
  // (nothing here reads those: what they say is not sealed).
  const { rows: writers } = await t.query<{ clubId: string; personId: string }>(
    "admin",
    `SELECT DISTINCT ON (club_id) club_id AS "clubId", person_id AS "personId"
     FROM club_role_assignments WHERE role = 'club_manager' AND NOT club_id = ANY ($1::uuid[])
     ORDER BY club_id LIMIT 3`,
    [data.clubs.map((c) => c.id)],
  );
  for (const writer of writers) {
    for (let i = 0; i < 20; i += 1) {
      await env.services.support.create(
        { actorKind: "person", requestId: "budget", ...writer },
        { subject: "Budget", body: "Budget" },
      );
    }
  }
  await forgetSupportEvents();
  await t.query(
    "admin",
    `WITH c AS (
       INSERT INTO support_cases (club_id, app_version, status, status_since, closed_at)
       SELECT c.id, 'budget', 'closed', now(), now() FROM clubs c, generate_series(1, 50) n
       WHERE NOT c.id = ANY ($1::uuid[]) RETURNING id, club_id)
     INSERT INTO support_case_messages (club_id, case_id, from_support, body_sealed)
     SELECT club_id, id, false, 'budget' FROM c`,
    [data.clubs.map((c) => c.id)],
  );
  // VACUUM as well: a measurement must not depend on whether autovacuum has
  // set the visibility map yet (index-only scans read the heap until then).
  await t.query("admin", "VACUUM (ANALYZE)");
  for (const c of MEASURED) after.set(c.route, await measure(c));
  // Only against hanging, no budget: 6 to 14 minutes in CI, depending on the runner.
}, 1_800_000);
afterAll(async () => {
  await app?.close();
  await t?.drop();
});

describe("request budgets", () => {
  it("covers every endpoint the mobile app calls", () => {
    const listed = new Set([...CASES.map((c) => c.route), ...Object.keys(NOT_HERE)]);
    expect(mobileRoutes().filter((r) => !listed.has(r))).toEqual([]);
  });

  it.each(MEASURED.map((c) => [c.route, c] as const))(
    "%s stays within its budget and does not grow with the data",
    (_route, c) => {
      const small = before.get(c.route)!;
      const large = after.get(c.route)!;
      const summary = `${c.route}: ${small.statements}→${large.statements} statements, ${small.pages}→${large.pages} pages`;
      expect(large.statements, summary).toBeLessThanOrEqual(c.statements);
      expect(large.statements, summary).toBe(small.statements);
      expect(large.pages, summary).toBeLessThanOrEqual(c.pages);
      // About 30 times the data may add index levels and a few pages (up to
      // about twice as many for these small numbers), never pages in proportion to it.
      expect(large.pages, summary).toBeLessThanOrEqual(
        Math.ceil(small.pages * 2.5) + 20 + (c.settled ?? 0),
      );
    },
  );
});
