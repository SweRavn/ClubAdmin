// SPDX-License-Identifier: AGPL-3.0-only
// What "download my data" contains (P1.8b, docs/api/data-export.md): the
// subject's own rows, platform-wide and per club, read by the system in
// one transaction per part (a job, not a request). Other people appear
// only as IDs, named in `people` through the PersonPresenter as the
// requester may see them (ADR 0022). Left out: club notes, other people's
// contact details, invitation addresses, token hashes, the identity
// provider's subject, IP hashes. Sealed event answers are decrypted only
// into this file. Files the person gave (the document versions they
// uploaded, their profile pictures) are named in their rows (`file`, a path
// in the ZIP) and listed in the part's `files`; the job copies them in.

import { type Database, type SQL, sql, type Tx } from "@laganda/db";
import type { Locale } from "@laganda/i18n";
import { pickText, renderTemplate, variableValues } from "@laganda/server-kit/automations";
import {
  type ActivityProfileContent,
  type ConsentPurpose,
  DATA_EXPORT_SCHEMA_VERSION,
  DOCUMENT_MAX_BYTES,
  GENERAL_PROFILE,
  type PersonSummary,
  PICTURE_MAX_BYTES,
  pictureObjectKey,
  shippedProfile,
} from "@laganda/shared";

import type { PersonPresenter, RequestAuthorization } from "../../authorization/index.ts";
import type { DietaryService } from "../../dietary/index.ts";
import type { EventsService } from "../../events/index.ts";
import type { PeopleService } from "../../people/index.ts";
import type { PrivacyCasesService } from "../privacy-cases.service.ts";
import { renderDefaultText } from "../privacy-texts.ts";

/** A uuid[] parameter (IDs only, validated where they enter). */
const uuidArray = (ids: readonly string[]) => `{${ids.join(",")}}`;

const JOB = "privacy:export";

export type ExportRow = Record<string, unknown>;

export interface ExportSection {
  /** Stable key (docs/api/data-export.md, message keys dataExport.sections.<key>). */
  key: string;
  rows: ExportRow[];
}

/** A stored file copied into the ZIP at `path` (named in a row's `file`). */
export interface ExportFile {
  path: string;
  objectKey: string;
  maxBytes: number;
}

export interface PlatformPart {
  kind: "platform";
  sections: ExportSection[];
  files: ExportFile[];
}

export interface ClubPart {
  kind: "club";
  clubId: string;
  clubName: string;
  sections: ExportSection[];
  files: ExportFile[];
}

/** What rendering a club's messages needs (not written to the file). */
interface ClubFacts {
  locale: string;
  timeZone: string;
}

export interface ExportHeader {
  schemaVersion: number;
  generatedAt: string;
  locale: Locale;
  subjectPersonId: string;
  requestedByPersonId: string;
}

export interface CollectDeps {
  db: Database;
  /** History of global rows (people, accounts) is readable only by the retention role. */
  retentionDb: Database | null;
  people: PeopleService;
  events: EventsService;
  /** Dietary needs (P3.4): decrypted for the person's own file only. */
  dietary: DietaryService;
  /** The payout account (P3.9): in full in the person's own file only. */
  /** The expenses module's payout accounts (its service; a type of ours keeps the modules acyclic). */
  payouts: {
    ownAccountInTx(
      tx: Tx,
      personId: string,
    ): Promise<{ kind: string; number: string; holder: string; changedAt: Date } | null>;
  };
  /** What they wrote to the support (P3.26 part D), decrypted for their file only. */
  support: {
    writtenByInTx(
      tx: Tx,
      clubId: string,
      personId: string,
    ): Promise<{ caseId: string; subject: string | null; body: string; at: string }[]>;
  };
  presenter: PersonPresenter;
  /** Questions about personal data (P3.31), decrypted for the asker's own file only. */
  privacyCases: PrivacyCasesService;
}

/**
 * What the group's profile's fields say about the member (P3.23), with their
 * names; a value whose field the profile no longer has is named by its key.
 */
function memberDetails(row: ExportRow): Record<string, unknown> | null {
  const values = (row.profileFields ?? {}) as Record<string, string | number | boolean>;
  if (Object.keys(values).length === 0) return null;
  const content =
    (row.profileContent as ActivityProfileContent | null) ??
    shippedProfile((row.profileKey as string | null) ?? GENERAL_PROFILE)?.content;
  return Object.fromEntries(
    Object.entries(values).map(([key, value]) => {
      const field = content?.fields.find((f) => f.key === key && f.on === "member");
      const choice = field?.choices.find((c) => c.key === value);
      return [field?.name ?? key, choice?.name ?? value];
    }),
  );
}

const camel = (key: string) => key.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

function camelRow(row: Record<string, unknown>): ExportRow {
  const out: ExportRow = {};
  for (const [key, value] of Object.entries(row)) {
    out[camel(key)] = value instanceof Date ? value.toISOString() : value;
  }
  return out;
}

async function rows(tx: Tx, query: SQL): Promise<ExportRow[]> {
  const result = await tx.execute<Record<string, unknown>>(query);
  return result.rows.map(camelRow);
}

/** Keys removed from history values: secrets, hashes, other people's notes and addresses. */
const HISTORY_SCRUB = new Set([
  "personal_identity_number",
  "personal_identity_number_hash",
  "idp_subject",
  "token_hash",
  "token_sealed",
  "session_handle",
  "notes",
  "owner_note",
  "club_note",
  "leader_notes",
  "sensitive_answers",
  "email",
  // A cash desk share's cancellation reason (P3.8): only for the keepers.
  "cancellation_reason",
]);

/**
 * Keys removed from one table's history only, where the same name is
 * harmless elsewhere: an exemption's reason (P3.7) can reveal financial
 * hardship and is only for `club.fees.manage`.
 */
const TABLE_SCRUB: Readonly<Record<string, ReadonlySet<string>>> = {
  "public.fee_exemptions": new Set(["reason"]),
  // The plugin's reference at the check service (P2.8): the club's handle
  // for asking again, not the person's data.
  "public.background_check_requests": new Set(["plugin_reference"]),
};

function hidden(table: unknown, key: string): boolean {
  return HISTORY_SCRUB.has(key) || (typeof table === "string" && !!TABLE_SCRUB[table]?.has(key));
}

function scrub(table: unknown, values: unknown): unknown {
  if (!values || typeof values !== "object") return values;
  return Object.fromEntries(
    Object.entries(values as Record<string, unknown>)
      .filter(([key]) => !hidden(table, key))
      .map(([key, value]) => [camel(key), value]),
  );
}

const historyColumns = sql`
  changed_at, table_name, operation, changed_columns, old_values, new_values,
  actor_person_id, actor_kind`;

function historyRows(list: ExportRow[]): ExportRow[] {
  return list.map((r) => ({
    ...r,
    oldValues: scrub(r.tableName, r.oldValues),
    newValues: scrub(r.tableName, r.newValues),
    changedColumns: Array.isArray(r.changedColumns)
      ? (r.changedColumns as string[]).filter((c) => !hidden(r.tableName, c)).map(camel)
      : r.changedColumns,
  }));
}

/** Person IDs mentioned in rows (columns ending in PersonId, PersonIds or WardIds). */
export function personIdsIn(sections: readonly ExportSection[]): string[] {
  const ids = new Set<string>();
  const visit = (key: string, value: unknown) => {
    if (/PersonIds?$|WardIds$/.test(key)) {
      for (const v of Array.isArray(value) ? value : [value]) {
        if (typeof v === "string") ids.add(v);
      }
    }
  };
  for (const section of sections) {
    for (const row of section.rows) {
      for (const [key, value] of Object.entries(row)) visit(key, value);
    }
  }
  return [...ids];
}

/** A file name safe in a ZIP on every system (no folders, no control characters). */
export function zipFileName(name: string): string {
  const safe = name
    .normalize("NFC")
    .replace(/[\p{Cc}/\\:*?"<>|]/gu, "_")
    .replace(/^\.+/, "_")
    .trim()
    .slice(-120);
  return safe || "file";
}

/**
 * Profile pictures (P3.3): each ready picture's largest image goes in the
 * ZIP under `folder`; the row names it in `file`.
 */
function withPictureFiles(list: ExportRow[], folder: string, files: ExportFile[]): ExportRow[] {
  return list.map((row) => {
    const id = row.id as string;
    if (row.status !== "ready") return { ...row, file: null };
    const path = `${folder}/pictures/${id}.webp`;
    files.push({ path, objectKey: pictureObjectKey(id, "large"), maxBytes: PICTURE_MAX_BYTES });
    return { ...row, file: path };
  });
}

/** The clubs the subject has or had a relationship with. */
async function clubsOf(deps: CollectDeps, authz: RequestAuthorization, subjectId: string) {
  const system = await deps.db.withSystem(JOB, {}, (tx) =>
    tx.execute<{ club_id: string }>(sql`
      SELECT club_id FROM public.club_memberships WHERE person_id = ${subjectId}
      UNION SELECT club_id FROM public.event_registrations WHERE person_id = ${subjectId}
      UNION SELECT club_id FROM public.privacy_cases WHERE asked_by_person_id = ${subjectId}`),
  );
  // Join requests and waiting lists are visible to the person and their guardians.
  const own = await deps.db.withActor(authz.context, (tx) =>
    tx.execute<{ club_id: string }>(sql`
      SELECT club_id FROM public.join_requests WHERE person_id = ${subjectId}`),
  );
  return [...new Set([...system.rows, ...own.rows].map((r) => r.club_id))].sort();
}

/** The person's dietary needs (one row, or none). */
async function dietaryRows(deps: CollectDeps, tx: Tx, subjectId: string): Promise<ExportRow[]> {
  const needs = await deps.dietary.unsealedInTx(tx, subjectId);
  return needs
    ? [
        {
          choices: needs.choices,
          severe: needs.severe,
          note: needs.note,
          consentedAt: needs.consentedAt.toISOString(),
          updatedAt: needs.updatedAt.toISOString(),
        },
      ]
    : [];
}

/** The payout account in a club: the number in full only in the person's own file. */
async function payoutAccountRows(
  deps: CollectDeps,
  tx: Tx,
  subjectId: string,
  own: boolean,
): Promise<ExportRow[]> {
  const account = await deps.payouts.ownAccountInTx(tx, subjectId);
  if (!account) return [];
  return [
    {
      kind: account.kind,
      ...(own
        ? { number: account.number, holder: account.holder }
        : { lastDigits: account.number.slice(-4) }),
      changedAt: account.changedAt.toISOString(),
    },
  ];
}

/** The platform's part: the person, the account, guardianships, notices, requests. */
async function platformPart(
  deps: CollectDeps,
  subjectId: string,
): Promise<{ part: PlatformPart; accountId: string | null }> {
  return deps.db.withSystem(JOB, {}, async (tx) => {
    const person = await rows(
      tx,
      sql`
        SELECT id, given_name, family_name, birth_date::text, gender, protected_identity,
          phone, address, deceased_at, created_at, updated_at
        FROM public.people WHERE id = ${subjectId}`,
    );
    const pin = await deps.people.personalIdentityNumberInTx(tx, subjectId);
    if (person[0] && pin) person[0].personalIdentityNumber = pin;
    const account = await rows(
      tx,
      sql`
        SELECT id, email, email_verified_at, locale, time_zone, theme, notification_settings,
          carpool_settings, created_at FROM public.accounts WHERE person_id = ${subjectId}`,
    );
    const accountId = (account[0]?.id as string | undefined) ?? null;
    const files: ExportFile[] = [];
    // The common profile picture (P3.3) and the earlier ones still stored.
    const pictures = withPictureFiles(
      await rows(
        tx,
        sql`
          SELECT p.id, p.status, p.content_type, p.size, p.uploaded_by_person_id, p.processed_at,
            p.created_at, (p.id = pe.picture_id) AS current
          FROM public.person_pictures p JOIN public.people pe ON pe.id = p.person_id
          WHERE p.person_id = ${subjectId} AND p.club_id IS NULL ORDER BY p.created_at`,
      ),
      "files",
      files,
    );
    const sections: ExportSection[] = [
      { key: "person", rows: person },
      { key: "account", rows: account },
      {
        key: "pushDevices",
        rows: await rows(
          tx,
          sql`
            SELECT d.provider, d.platform, d.app_variant, d.last_seen_at, d.disabled_at,
              d.created_at
            FROM public.push_devices d JOIN public.accounts a ON a.id = d.account_id
            WHERE a.person_id = ${subjectId} ORDER BY d.created_at`,
        ),
      },
      // Calendar subscriptions (P1.11): never the secret or its hash.
      {
        key: "calendarFeeds",
        rows: await rows(
          tx,
          sql`
            SELECT f.id, f.scope, f.club_id, f.group_id, f.person_ids, f.label,
              f.last_fetched_at, f.access_lost_at, f.revoked_at, f.revoked_reason, f.created_at
            FROM public.calendar_feeds f
            WHERE f.person_id = ${subjectId} ORDER BY f.created_at`,
        ),
      },
      // The switch to the test server (S.4): never which operator gave it.
      {
        key: "testServer",
        rows: await rows(
          tx,
          sql`
            SELECT id, label, reason, valid_from, valid_to
            FROM public.test_server_users
            WHERE person_id = ${subjectId} ORDER BY valid_from`,
        ),
      },
      // Dietary needs (P3.4): decrypted for the file, as the person chose them.
      { key: "dietaryNeeds", rows: await dietaryRows(deps, tx, subjectId) },
      // Clothing sizes (P2.11): one row, shared by the person's clubs.
      {
        key: "clothingSizes",
        rows: await rows(
          tx,
          sql`
            SELECT id, top, bottom, shoe, confirmed_at, confirmed_by_person_id, created_at,
              updated_at
            FROM public.person_clothing_sizes WHERE person_id = ${subjectId}`,
        ),
      },
      { key: "pictures", rows: pictures },
      {
        key: "guardianships",
        rows: await rows(
          tx,
          sql`
            SELECT id, guardian_person_id, ward_person_id, kind, rights, status, valid_from,
              valid_to, adult_decision, adult_decided_at, created_at
            FROM public.guardianships
            WHERE guardian_person_id = ${subjectId} OR ward_person_id = ${subjectId}
            ORDER BY valid_from`,
        ),
      },
      {
        key: "guardianInvitations",
        rows: await rows(
          tx,
          sql`
            SELECT id, ward_person_id, kind, rights, created_at, expires_at, accepted_at,
              revoked_at
            FROM public.guardian_invitations WHERE invited_by_person_id = ${subjectId}
            ORDER BY created_at`,
        ),
      },
      {
        key: "notifications",
        rows: await rows(
          tx,
          sql`
            SELECT id, club_id, category, type, subject_type, subject_id, about_person_ids,
              params, read_at, created_at
            FROM public.notifications
            WHERE recipient_person_id = ${subjectId} AND created_at > now() - interval '90 days'
            ORDER BY created_at`,
        ),
      },
      {
        key: "dataExports",
        rows: await rows(
          tx,
          sql`
            SELECT id, subject_person_id, requested_by_person_id, status, size_bytes::float8,
              locale, ready_at, expires_at, created_at
            FROM public.data_exports
            WHERE subject_person_id = ${subjectId} OR requested_by_person_id = ${subjectId}
            ORDER BY created_at`,
        ),
      },
      {
        key: "erasureRequests",
        rows: await rows(
          tx,
          sql`
            SELECT id, person_id, requested_by_person_id, kind, status, scheduled_for,
              include_ward_ids, cancelled_at, done_at, created_at
            FROM public.erasure_requests
            WHERE person_id = ${subjectId} OR requested_by_person_id = ${subjectId}
              OR include_ward_ids @> ARRAY[${subjectId}::uuid]
            ORDER BY created_at`,
        ),
      },
    ];
    return { part: { kind: "platform", sections, files }, accountId };
  });
}

/** The record history of the person row and the account (the retention role reads it). */
async function platformHistory(
  deps: CollectDeps,
  part: PlatformPart,
  subjectId: string,
  accountId: string | null,
): Promise<ExportSection> {
  if (!deps.retentionDb) return { key: "history", rows: [] };
  // The person's own global rows: sizes and common pictures.
  const own = part.sections
    .filter((s) => s.key === "clothingSizes" || s.key === "pictures")
    .flatMap((s) => s.rows.map((r) => r.id).filter((id): id is string => typeof id === "string"));
  const list = await deps.retentionDb.withSystem(JOB, {}, (tx) =>
    rows(
      tx,
      sql`
        SELECT ${historyColumns} FROM history.record_changes
        WHERE (table_name = 'public.people' AND record_id = ${subjectId})
           OR (table_name = 'public.accounts' AND record_id = ${accountId}::uuid)
           OR (table_name IN ('public.person_clothing_sizes', 'public.person_pictures')
             AND record_id = ANY (${uuidArray(own)}::uuid[]))
        ORDER BY changed_at`,
    ),
  );
  return { key: "history", rows: historyRows(list) };
}

function consentText(
  locale: Locale,
  row: ExportRow,
  clubName: string,
  clubDefaultLocale: string,
): string | null {
  const version = typeof row.textVersion === "string" ? row.textVersion : "";
  const [source, number] = version.split(":");
  if (source === "default") {
    return renderDefaultText(locale, row.purpose as ConsentPurpose, Number(number), clubName);
  }
  const texts = row.clubTexts as Record<string, string> | null;
  if (!texts) return null;
  return texts[locale] ?? texts[clubDefaultLocale.slice(0, 2)] ?? Object.values(texts)[0] ?? null;
}

/** One club's part: profile, memberships, groups, roles, consents, answers, attendance, events. */
async function clubPart(
  deps: CollectDeps,
  locale: Locale,
  clubId: string,
  subjectId: string,
  /** The subject asked for it themselves (not a guardian or the club for them). */
  own: boolean,
): Promise<{ part: ClubPart; facts: ClubFacts }> {
  return deps.db.withSystem(JOB, { clubId }, async (tx) => {
    const { rows: club } = await tx.execute<{
      name: string;
      default_locale: string;
      time_zone: string;
    }>(sql`SELECT name, default_locale, time_zone FROM public.clubs WHERE id = ${clubId}`);
    const clubName = club[0]?.name ?? "";
    const facts: ClubFacts = {
      locale: club[0]?.default_locale ?? "sv",
      timeZone: club[0]?.time_zone ?? "Europe/Stockholm",
    };
    const files: ExportFile[] = [];
    const of = (query: SQL) => rows(tx, query);
    const consents = await of(sql`
      SELECT c.id, c.purpose, c.text_version, c.source, c.given_by_person_id, c.given_at,
        c.guardian_confirmed_at, c.guardian_confirmed_by_person_id,
        c.revoked_at, c.revoked_by_person_id, c.revoked_reason, ct.texts AS club_texts
      FROM public.consents c
      LEFT JOIN public.consent_texts ct ON ct.club_id = c.club_id AND ct.purpose = c.purpose
        AND 'club:' || ct.version = c.text_version
      WHERE c.club_id = ${clubId} AND c.person_id = ${subjectId} ORDER BY c.given_at`);
    for (const c of consents) {
      c.text = consentText(locale, c, clubName, club[0]?.default_locale ?? "sv");
      delete c.clubTexts;
    }
    const groupMemberships = await of(sql`
      SELECT gm.id, gm.group_id, g.name AS group_name, gm.function, gm.jersey_number,
        gm.valid_from, gm.valid_to, gm.profile_fields, gp.profile_key, ap.content AS profile_content
      FROM public.group_memberships gm JOIN public.groups g ON g.id = gm.group_id
      LEFT JOIN app.group_profiles(ARRAY(SELECT m.group_id FROM public.group_memberships m
        WHERE m.club_id = ${clubId} AND m.person_id = ${subjectId})) gp ON gp.group_id = gm.group_id
      LEFT JOIN public.activity_profiles ap ON ap.id = gp.profile_id
      WHERE gm.club_id = ${clubId} AND gm.person_id = ${subjectId} ORDER BY gm.valid_from`);
    for (const m of groupMemberships) {
      m.details = memberDetails(m);
      delete m.profileFields;
      delete m.profileKey;
      delete m.profileContent;
    }
    const registrations = await of(sql`
      SELECT r.id, r.event_id, e.title AS event_title, e.starts_at AS event_starts_at, r.status,
        r.answers, r.sensitive_answers, r.registered_by_person_id, r.queued_at, r.decided_at,
        r.created_at
      FROM public.event_registrations r JOIN public.events e ON e.id = r.event_id
      WHERE r.club_id = ${clubId} AND r.person_id = ${subjectId} ORDER BY r.created_at`);
    for (const r of registrations) {
      r.sensitiveAnswers =
        typeof r.sensitiveAnswers === "string"
          ? await deps.events.unsealAnswersInTx(tx, r.id as string, r.sensitiveAnswers)
          : null;
    }
    const sections: ExportSection[] = [
      {
        key: "clubProfile",
        rows: await of(sql`
          SELECT id, member_number, shared_fields, emergency_contacts, protected_identity_club,
            picture_id, hidden_picture_id, created_at FROM public.club_profiles
          WHERE club_id = ${clubId} AND person_id = ${subjectId}`),
      },
      {
        key: "memberships",
        rows: await of(sql`
          SELECT id, status, membership_type, valid_from, valid_to FROM public.club_memberships
          WHERE club_id = ${clubId} AND person_id = ${subjectId} ORDER BY valid_from`),
      },
      {
        key: "groupMemberships",
        rows: groupMemberships,
      },
      {
        key: "roles",
        rows: await of(sql`
          SELECT id, role, assigned_by_person_id, valid_from, valid_to
          FROM public.club_role_assignments
          WHERE club_id = ${clubId} AND person_id = ${subjectId} ORDER BY valid_from`),
      },
      {
        key: "employments",
        rows: await of(sql`
          SELECT id, title, employment_type, starts_on::text, ends_on::text, hours_per_week
          FROM public.employments
          WHERE club_id = ${clubId} AND person_id = ${subjectId} ORDER BY starts_on`),
      },
      { key: "consents", rows: consents },
      {
        key: "joinRequests",
        rows: await of(sql`
          SELECT id, status, message, decision_message, preferred_group_ids,
            requested_by_person_id, decided_at, created_at
          FROM public.join_requests
          WHERE club_id = ${clubId} AND person_id = ${subjectId} ORDER BY created_at`),
      },
      {
        key: "waitingLists",
        rows: await of(sql`
          SELECT w.id, w.group_id, g.name AS group_name, w.status, w.queued_at, w.applicant_note,
            w.requested_by_person_id, w.decided_at, w.created_at
          FROM public.group_waitlist_entries w JOIN public.groups g ON g.id = w.group_id
          WHERE w.club_id = ${clubId} AND w.person_id = ${subjectId} ORDER BY w.created_at`),
      },
      {
        key: "responses",
        rows: await of(sql`
          SELECT r.id, r.activity_id, a.title AS activity_title,
            a.starts_at AS activity_starts_at, r.status, r.note, r.responded_by_person_id,
            r.responded_at
          FROM public.activity_responses r JOIN public.activities a ON a.id = r.activity_id
          WHERE r.club_id = ${clubId} AND r.person_id = ${subjectId} ORDER BY a.starts_at`),
      },
      {
        key: "attendance",
        rows: await of(sql`
          SELECT ar.id, ar.activity_id, a.title AS activity_title,
            a.starts_at AS activity_starts_at, ar.status, ar.role, ar.guest,
            ar.recorded_by_person_id, ar.recorded_at, ar.corrected_reason,
            ar.guardians_told, ar.guardians_told_at
          FROM public.attendance_records ar JOIN public.activities a ON a.id = ar.activity_id
          WHERE ar.club_id = ${clubId} AND ar.person_id = ${subjectId} ORDER BY a.starts_at`),
      },
      {
        key: "callUps",
        rows: await of(sql`
          SELECT i.id, i.activity_id, a.title AS activity_title,
            a.starts_at AS activity_starts_at, i.invited_by_person_id, i.created_at
          FROM public.activity_invitees i JOIN public.activities a ON a.id = i.activity_id
          WHERE i.club_id = ${clubId} AND i.person_id = ${subjectId} ORDER BY a.starts_at`),
      },
      { key: "eventRegistrations", rows: registrations },
      // Payments (P3.6): what the person owes or paid for, and the attempts
      // they or their payer made (never the callback token).
      {
        key: "paymentRequests",
        rows: await of(sql`
          SELECT id, purpose, event_id, person_id, payer_person_id, description,
            amount_minor::float8, currency, due_at, status, paid_at, cancelled_at, created_at
          FROM public.payment_requests
          WHERE club_id = ${clubId}
            AND (person_id = ${subjectId} OR payer_person_id = ${subjectId})
          ORDER BY created_at`),
      },
      {
        key: "payments",
        rows: await of(sql`
          SELECT p.id, p.request_id, p.method, p.status, p.amount_minor::float8, p.currency,
            p.receipt_number, p.payment_reference, p.paid_at, p.error_code,
            p.started_by_person_id, p.created_at,
            (SELECT coalesce(sum(f.amount_minor), 0)::float8 FROM public.payment_refunds f
              WHERE f.payment_id = p.id AND f.status = 'refunded') AS refunded_minor
          FROM public.payments p JOIN public.payment_requests r ON r.id = p.request_id
          WHERE p.club_id = ${clubId}
            AND (r.person_id = ${subjectId} OR r.payer_person_id = ${subjectId}
              OR p.started_by_person_id = ${subjectId})
          ORDER BY p.created_at`),
      },
      // Member fees (P3.7): invoices they pay or are on, their lines, who
      // pays their fees and the exemptions they have (never an exemption's
      // reason: only for club.fees.manage, also scrubbed from the history).
      {
        key: "feeInvoices",
        rows: await of(sql`
          SELECT i.id, i.kind, i.number, i.credits_invoice_id, i.payer_person_id, i.issue_date,
            i.due_date, i.reference, i.total_minor::float8, i.paid_minor::float8,
            i.credited_minor::float8, i.reminder_fee_minor::float8, i.currency, i.status, i.reason,
            i.created_at
          FROM public.fee_invoices i
          WHERE i.club_id = ${clubId}
            AND (i.payer_person_id = ${subjectId} OR EXISTS (
              SELECT 1 FROM public.fee_invoice_lines l
              WHERE l.invoice_id = i.id AND l.person_id = ${subjectId}))
          ORDER BY i.created_at`),
      },
      {
        key: "feeInvoiceLines",
        rows: await of(sql`
          SELECT id, invoice_id, plan_id, description, period_start, period_end,
            base_minor::float8, discount_minor::float8, amount_minor::float8, discounts,
            vat_code, credited_minor::float8, created_at
          FROM public.fee_invoice_lines
          WHERE club_id = ${clubId} AND person_id = ${subjectId}
          ORDER BY created_at`),
      },
      {
        key: "feeInvoiceReminders",
        rows: await of(sql`
          SELECT r.id, r.invoice_id, r.step, r.sent_on, r.due_date, r.balance_minor::float8,
            r.fee_minor::float8, r.created_at
          FROM public.fee_invoice_reminders r JOIN public.fee_invoices i ON i.id = r.invoice_id
          WHERE r.club_id = ${clubId} AND i.payer_person_id = ${subjectId}
          ORDER BY r.created_at`),
      },
      {
        key: "feePayers",
        rows: await of(sql`
          SELECT id, person_id, payer_person_id, chosen_by_person_id, created_at, updated_at
          FROM public.fee_payers
          WHERE club_id = ${clubId}
            AND (person_id = ${subjectId} OR payer_person_id = ${subjectId})
          ORDER BY created_at`),
      },
      {
        key: "feeExemptions",
        rows: await of(sql`
          SELECT id, plan_id, period_start, created_at
          FROM public.fee_exemptions
          WHERE club_id = ${clubId} AND person_id = ${subjectId}
          ORDER BY created_at`),
      },
      // What the club owes the person from their fees (P3.9): kept, used, refunded.
      {
        key: "feeCredits",
        rows: await of(sql`
          SELECT id, source, amount_minor::float8, remaining_minor::float8, currency, credit_id,
            invoice_id, refunded_on::text, created_at
          FROM public.fee_payer_credits
          WHERE club_id = ${clubId} AND payer_person_id = ${subjectId}
          ORDER BY created_at`),
      },
      // Team cash desks (P3.8): the contributions asked of them and the
      // desk's entries of their payments (never a cancellation's reason).
      {
        key: "cashDeskContributions",
        rows: await of(sql`
          SELECT s.id, s.contribution_id, c.title, c.amount_minor::float8, c.currency, c.due_date,
            s.status, s.paid_at, s.cancelled_at, s.created_at
          FROM public.cash_desk_contribution_shares s
          JOIN public.cash_desk_contributions c ON c.id = s.contribution_id
          WHERE s.club_id = ${clubId} AND s.person_id = ${subjectId}
          ORDER BY s.created_at`),
      },
      {
        key: "cashDeskEntries",
        rows: await of(sql`
          SELECT id, desk_id, number, entry_date, kind, amount_minor::float8, currency, text,
            contribution_id, created_at
          FROM public.cash_desk_entries
          WHERE club_id = ${clubId} AND person_id = ${subjectId}
          ORDER BY created_at`),
      },
      // Match documentation (P3.22): one's own minutes, which only the
      // coaches otherwise see (ADR 0072 decision 7). Nobody else's.
      {
        key: "matchPlayingTimes",
        rows: await of(sql`
          SELECT t.id, r.activity_id, a.title, t.played_on, t.seconds, t.periods, t.started
          FROM public.match_playing_times t
          JOIN public.match_records r ON r.id = t.match_record_id
          JOIN public.activities a ON a.id = r.activity_id
          WHERE t.club_id = ${clubId} AND t.person_id = ${subjectId}
          ORDER BY t.played_on, t.id`),
      },
      // Notes the person made at matches (P3.22 part B): their own only.
      {
        key: "matchNotes",
        rows: await of(sql`
          SELECT n.id, n.activity_id, a.title, n.occurred_at, n.shared, n.text, n.audio_seconds
          FROM public.match_notes n JOIN public.activities a ON a.id = n.activity_id
          WHERE n.club_id = ${clubId} AND n.author_person_id = ${subjectId}
          ORDER BY n.occurred_at, n.id`),
      },
      // Badges the club gave them (P3.23 part C).
      {
        key: "badges",
        rows: await of(sql`
          SELECT a.id, b.name, b.description, a.awarded_on::text, a.awarded_by_person_id
          FROM public.badge_awards a JOIN public.badges b ON b.id = a.badge_id
          WHERE a.club_id = ${clubId} AND a.person_id = ${subjectId}
          ORDER BY a.awarded_on, a.id`),
      },
      // Exercises and session plans they wrote for the club's leaders, each
      // version of theirs (P3.13).
      {
        key: "trainingItems",
        rows: await of(sql`
          SELECT v.item_id AS id, i.kind, i.status, v.number AS version, v.content, v.created_at
          FROM public.training_item_versions v JOIN public.training_items i ON i.id = v.item_id
          WHERE v.club_id = ${clubId} AND v.created_by_person_id = ${subjectId}
          ORDER BY v.created_at, v.id`),
      },
      // Profile pictures the club has of the person (P3.3): the club's own;
      // the common one is in the platform's part.
      {
        key: "pictures",
        rows: withPictureFiles(
          await of(sql`
            SELECT p.id, p.status, p.content_type, p.size, p.uploaded_by_person_id,
              p.processed_at, p.created_at, EXISTS (
                SELECT 1 FROM public.club_profiles cp
                WHERE cp.club_id = p.club_id AND cp.person_id = p.person_id
                  AND cp.picture_id = p.id) AS current
            FROM public.person_pictures p
            WHERE p.club_id = ${clubId} AND p.person_id = ${subjectId} ORDER BY p.created_at`),
          `files/${clubId}`,
          files,
        ),
      },
      // Chat (P2.1): the messages the person wrote, hidden ones too, with
      // their earlier texts (never a moderator's identity or a report).
      {
        key: "chatMessages",
        rows: await of(sql`
          SELECT m.id, m.chat_id, c.kind AS chat_kind, c.name AS chat_name, m.body,
            m.reply_to_message_id, m.edited_at, m.hidden_at, m.hidden_reason, m.created_at,
            (SELECT coalesce(jsonb_agg(jsonb_build_object('body', v.body,
                'writtenAt', v.written_at) ORDER BY v.written_at), '[]'::jsonb)
              FROM public.chat_message_versions v WHERE v.message_id = m.id) AS earlier_versions
          FROM public.chat_messages m JOIN public.chats c ON c.id = m.chat_id
          WHERE m.club_id = ${clubId} AND m.sender_person_id = ${subjectId}
          ORDER BY m.id`),
      },
      // Documents (P2.2, P2.4): the versions the person uploaded (the file
      // itself while the document is kept and the scan passed) and their
      // signatures.
      {
        key: "documents",
        rows: (
          await of(sql`
            SELECT v.id, v.document_id, d.name AS document_name, d.folder_id,
              f.name AS folder_name, v.number, v.file_name, v.size::float8 AS size_bytes,
              v.content_type, v.status, v.uploaded_at, d.deleted_at AS document_deleted_at,
              v.object_deleted_at, v.created_at,
              CASE WHEN v.status = 'clean' AND v.object_deleted_at IS NULL
                AND d.deleted_at IS NULL THEN v.object_key END AS object_key
            FROM public.document_versions v
            JOIN public.documents d ON d.id = v.document_id
            JOIN public.document_folders f ON f.id = d.folder_id
            WHERE v.club_id = ${clubId} AND v.uploaded_by_person_id = ${subjectId}
            ORDER BY v.created_at`)
        ).map(({ objectKey, ...row }) => {
          if (typeof objectKey !== "string") return { ...row, file: null };
          const path = `files/${clubId}/documents/${row.id as string}/${zipFileName(String(row.fileName))}`;
          files.push({ path, objectKey, maxBytes: DOCUMENT_MAX_BYTES });
          return { ...row, file: path };
        }),
      },
      {
        key: "documentSignatures",
        rows: await of(sql`
          SELECT s.id, s.version_id, v.document_id, d.name AS document_name,
            v.number AS version_number, s.role, s.requested_by_person_id, s.level, s.provider,
            s.sha256, s.signed_at, s.created_at
          FROM public.document_signatures s
          JOIN public.document_versions v ON v.id = s.version_id
          JOIN public.documents d ON d.id = v.document_id
          WHERE s.club_id = ${clubId} AND s.signer_person_id = ${subjectId}
          ORDER BY s.created_at`),
      },
      // Car pools (P2.7c): the cars the person offered, with the seats
      // booked, and the seats booked for or by them.
      {
        key: "carpoolOffers",
        rows: await of(sql`
          SELECT o.id, o.activity_id, a.title AS activity_title,
            a.starts_at AS activity_starts_at, o.direction, o.willing_only, o.seats,
            (SELECT count(*)::int FROM public.carpool_bookings b
              WHERE b.offer_id = o.id AND b.status <> 'cancelled') AS seats_booked,
            o.departure_place, o.departure_at, o.distance_km::float8, o.note, o.created_at
          FROM public.carpool_offers o JOIN public.activities a ON a.id = o.activity_id
          WHERE o.club_id = ${clubId} AND o.driver_person_id = ${subjectId}
          ORDER BY a.starts_at`),
      },
      {
        key: "carpoolBookings",
        rows: await of(sql`
          SELECT b.id, b.offer_id, o.driver_person_id, o.direction, o.activity_id,
            a.title AS activity_title, a.starts_at AS activity_starts_at,
            b.passenger_person_id, b.booked_by_person_id, b.status, b.confirmed_by_person_id,
            b.confirmed_at, b.cancelled_at, b.created_at
          FROM public.carpool_bookings b
          JOIN public.carpool_offers o ON o.id = b.offer_id
          JOIN public.activities a ON a.id = o.activity_id
          WHERE b.club_id = ${clubId}
            AND (b.passenger_person_id = ${subjectId} OR b.booked_by_person_id = ${subjectId})
          ORDER BY a.starts_at`),
      },
      // Duties (P2.6): the shifts the person works or that count for them,
      // the quotas of their groups with their share, swaps, days away.
      {
        key: "dutyShifts",
        rows: await of(sql`
          SELECT a.id, a.task_id, dt.name AS duty_type, t.title, t.group_id,
            g.name AS group_name, t.starts_at, t.ends_at, a.person_id, a.counts_for_person_id,
            a.source, a.status, a.bought_out, a.marked_at, a.created_at
          FROM public.task_assignments a
          JOIN public.tasks t ON t.id = a.task_id
          LEFT JOIN public.duty_types dt ON dt.id = t.duty_type_id
          LEFT JOIN public.groups g ON g.id = t.group_id
          WHERE a.club_id = ${clubId} AND t.kind = 'duty_shift'
            AND a.id IN (
              SELECT x.id FROM public.task_assignments x WHERE x.person_id = ${subjectId}
              UNION SELECT x.id FROM public.task_assignments x
              WHERE x.counts_for_person_id = ${subjectId})
          ORDER BY t.starts_at`),
      },
      {
        key: "dutyQuotas",
        rows: await of(sql`
          SELECT q.group_id, g.name AS group_name, s.name AS season_name,
            s.starts_on::text AS season_starts_on, s.ends_on::text AS season_ends_on,
            q.shifts_per_player, n.done, n.planned, b.bought_out
          FROM public.duty_quotas q
          JOIN public.groups g ON g.id = q.group_id
          JOIN public.seasons s ON s.id = q.season_id
          JOIN public.clubs c ON c.id = q.club_id
          CROSS JOIN LATERAL (
            SELECT count(*) FILTER (WHERE a.status = 'done')::int AS done,
              count(*) FILTER (WHERE a.status = 'planned')::int AS planned
            FROM public.task_assignments a JOIN public.tasks t ON t.id = a.task_id
            WHERE a.counts_for_person_id = ${subjectId} AND t.kind = 'duty_shift'
              AND (t.group_id = q.group_id OR (t.group_id IS NULL AND t.club_id = q.club_id))
              AND t.starts_at >= s.starts_on::timestamp AT TIME ZONE c.time_zone
              AND NOT a.bought_out
              AND t.starts_at < (s.ends_on + 1)::timestamp AT TIME ZONE c.time_zone) n
          CROSS JOIN LATERAL (
            SELECT coalesce(sum(x.shares), 0)::int AS bought_out FROM public.duty_buyouts x
            WHERE x.group_id = q.group_id AND x.season_id = q.season_id
              AND x.counts_for_person_id = ${subjectId} AND x.status = 'paid') b
          WHERE q.club_id = ${clubId} AND q.group_id IN (
            SELECT gm.group_id FROM public.group_memberships gm
            WHERE gm.club_id = ${clubId} AND gm.person_id = ${subjectId})
          ORDER BY s.starts_on, g.name`),
      },
      // Duties bought out (P3.9): for the person, or paid for or asked for by them.
      {
        key: "dutyBuyouts",
        rows: await of(sql`
          SELECT b.id, b.group_id, g.name AS group_name, s.name AS season_name,
            b.counts_for_person_id, b.assignment_id, b.shares, b.amount_minor, b.currency,
            b.status, b.source, b.paid_on::text, b.cancelled_at, b.created_by_person_id,
            b.created_at
          FROM public.duty_buyouts b
          JOIN public.groups g ON g.id = b.group_id
          JOIN public.seasons s ON s.id = b.season_id
          WHERE b.club_id = ${clubId} AND b.id IN (
            SELECT x.id FROM public.duty_buyouts x WHERE x.counts_for_person_id = ${subjectId}
            UNION SELECT x.id FROM public.duty_buyouts x WHERE x.created_by_person_id = ${subjectId}
            UNION SELECT x.id FROM public.duty_buyouts x
              JOIN public.payment_requests r ON r.id = x.payment_request_id
              WHERE r.payer_person_id = ${subjectId})
          ORDER BY b.created_at`),
      },
      {
        key: "dutySwaps",
        rows: await of(sql`
          SELECT w.id, w.assignment_id, t.title, t.starts_at, w.kind, w.created_by_person_id,
            w.taker_person_id, w.taker_counts_for_person_id, w.status, w.decided_at,
            w.created_at
          FROM public.task_swaps w
          JOIN public.task_assignments a ON a.id = w.assignment_id
          JOIN public.tasks t ON t.id = a.task_id
          WHERE w.club_id = ${clubId} AND w.id IN (
            SELECT x.id FROM public.task_swaps x WHERE x.created_by_person_id = ${subjectId}
            UNION SELECT x.id FROM public.task_swaps x WHERE x.taker_person_id = ${subjectId})
          ORDER BY w.created_at`),
      },
      {
        key: "dutyUnavailability",
        rows: await of(sql`
          SELECT id, from_date::text, to_date::text, created_at
          FROM public.duty_unavailability
          WHERE club_id = ${clubId} AND person_id = ${subjectId} ORDER BY from_date`),
      },
      // Expense claims (P2.5, P3.9): mileage and purchase claims with their
      // lines, the decision, the receipts' file names, how they were paid
      // (the account masked) and the person's own payout account.
      {
        key: "expenseClaims",
        rows: await of(sql`
          SELECT c.id, c.kind, c.group_id, g.name AS group_name, c.activity_id,
            a.title AS activity_title, c.amount_minor::float8, c.currency, c.status,
            c.routed_to_person_id, c.decided_by_person_id, c.decided_at, c.reason,
            c.exported_at, c.explanation, c.paid_on::text, c.created_at,
            (SELECT coalesce(json_agg(d.name ORDER BY x.id), '[]') FROM public.expense_claim_receipts x
             JOIN public.documents d ON d.id = x.document_id WHERE x.claim_id = c.id) AS receipts
          FROM public.expense_claims c
          LEFT JOIN public.groups g ON g.id = c.group_id
          LEFT JOIN public.activities a ON a.id = c.activity_id
          WHERE c.club_id = ${clubId} AND c.claimant_person_id = ${subjectId}
          ORDER BY c.created_at`),
      },
      {
        key: "expenseClaimLines",
        rows: await of(sql`
          SELECT l.id, l.claim_id, l.kind, l.offer_id, l.description, l.quantity::float8,
            l.unit_amount_minor, l.spent_on::text, l.amount_minor::float8, l.vat_minor::float8,
            l.created_at
          FROM public.expense_claim_lines l JOIN public.expense_claims c ON c.id = l.claim_id
          WHERE l.club_id = ${clubId} AND c.claimant_person_id = ${subjectId}
          ORDER BY l.created_at`),
      },
      // The club's public page (P3.11 part B): what they wrote, and the posts
      // and pictures they are in. A mention stays a token: only their own.
      {
        key: "publicPosts",
        rows: await of(sql`
          SELECT p.id, g.name AS group_name, p.kind, p.title, p.body, p.pending, p.status,
            p.returned_message, p.submitted_at, p.published_at, p.created_at
          FROM public.public_posts p LEFT JOIN public.groups g ON g.id = p.group_id
          WHERE p.club_id = ${clubId} AND p.author_person_id = ${subjectId}
          ORDER BY p.created_at`),
      },
      {
        key: "publicAppearances",
        rows: await of(sql`
          SELECT x.id, x.kind, p.title, g.name AS group_name, p.status, p.published_at, x.alt, x.visibility
          FROM (
            SELECT m.id, 'mention' AS kind, m.post_id, NULL AS alt, NULL AS visibility
            FROM public.public_post_mentions m
            WHERE m.club_id = ${clubId} AND m.person_id = ${subjectId}
            UNION ALL
            SELECT k.id, 'picture', pp.post_id, pp.alt, pp.visibility
            FROM public.public_picture_people k JOIN public.public_pictures pp ON pp.id = k.picture_id
            WHERE k.club_id = ${clubId} AND k.person_id = ${subjectId}
          ) x
          JOIN public.public_posts p ON p.id = x.post_id
          LEFT JOIN public.groups g ON g.id = p.group_id
          ORDER BY x.id`),
      },
      // Facility booking (P3.15): what they rent for themselves, and what they
      // asked for on behalf of a group.
      {
        key: "bookingRequests",
        rows: await of(sql`
          SELECT r.id, l.name AS place_name, s.name AS space_name, r.renter_kind, r.group_id,
            g.name AS group_name, r.purpose, r.note, r.reason, r.status, r.decided_at, r.created_at,
            (SELECT jsonb_agg(jsonb_build_object('starts_at', b.starts_at, 'ends_at', b.ends_at,
                'status', b.status) ORDER BY b.starts_at)
              FROM public.bookings b WHERE b.request_id = r.id) AS times
          FROM public.booking_requests r
          JOIN public.booking_places p ON p.id = r.place_id
          JOIN public.locations l ON l.id = p.location_id
          JOIN public.booking_spaces s ON s.id = r.space_id
          LEFT JOIN public.groups g ON g.id = r.group_id
          WHERE r.club_id = ${clubId}
            AND (r.renter_person_id = ${subjectId} OR r.requested_by_person_id = ${subjectId})
          ORDER BY r.created_at`),
      },
      {
        key: "expensePayouts",
        rows: await of(sql`
          SELECT i.id, i.claim_id, b.method, i.amount_minor::float8, b.currency, i.last_digits,
            i.status, b.paid_on::text, i.created_at
          FROM public.expense_payout_items i
          JOIN public.expense_payout_batches b ON b.id = i.batch_id
          WHERE i.club_id = ${clubId} AND i.person_id = ${subjectId}
          ORDER BY i.created_at`),
      },
      { key: "payoutAccount", rows: await payoutAccountRows(deps, tx, subjectId, own) },
      // What they asked about personal data (P3.31), in their own file only: a
      // guardian does not get what a child asked with a login of their own.
      {
        key: "privacyCases",
        rows: await deps.privacyCases.forExportInTx(tx, clubId, subjectId, own),
      },
      // Background checks (P2.8): verification metadata only (the club never
      // stores a certificate), and the checks the club asked for.
      {
        key: "backgroundChecks",
        rows: await of(sql`
          SELECT id, plugin_id, check_type, issuing_country, issued_on::text,
            verified_on::text, verified_by_person_id, method, valid_until::text,
            superseded_by_id, closed_reason_code, closed_at, created_at
          FROM public.background_checks
          WHERE club_id = ${clubId} AND person_id = ${subjectId} ORDER BY verified_on`),
      },
      {
        key: "backgroundCheckRequests",
        rows: await of(sql`
          SELECT id, plugin_id, check_type, status, requested_by_person_id, check_id,
            created_at, updated_at
          FROM public.background_check_requests
          WHERE club_id = ${clubId} AND person_id = ${subjectId} ORDER BY created_at`),
      },
      // What they wrote to the support (P3.26 part D); its answers are the club's.
      {
        key: "supportMessages",
        rows: (await deps.support.writtenByInTx(tx, clubId, subjectId)).map((m) => ({ ...m })),
      },
      // "Från föreningen" (P3.18): the automations' messages about the person
      // or sent to them (rendered in collectExport), and tasks: those
      // assigned to them and the automations' tasks about them.
      {
        key: "clubMessages",
        rows: await of(sql`
          SELECT m.id, m.kind, m.welcome, m.title, m.body, m."values", m.document_ids,
            m.about_person_id, m.created_at
          FROM public.automation_messages m
          WHERE m.club_id = ${clubId} AND m.id IN (
            SELECT x.id FROM public.automation_messages x WHERE x.about_person_id = ${subjectId}
            UNION SELECT n.subject_id FROM public.notifications n
            WHERE n.recipient_person_id = ${subjectId} AND n.club_id = ${clubId}
              AND n.subject_type = 'automation_message')
          ORDER BY m.created_at`),
      },
      {
        key: "tasks",
        rows: await of(sql`
          SELECT t.id, t.kind, t.title, t.description, t.due_date::text, t.starts_at, t.ends_at,
            t.group_id, g.name AS group_name, t.about_person_id, a.status AS assignment_status,
            a.marked_at, t.created_at
          FROM public.tasks t
          LEFT JOIN public.groups g ON g.id = t.group_id
          LEFT JOIN public.task_assignments a ON a.task_id = t.id AND a.person_id = ${subjectId}
          WHERE t.club_id = ${clubId} AND t.kind <> 'duty_shift' AND t.id IN (
            SELECT x.task_id FROM public.task_assignments x WHERE x.person_id = ${subjectId}
            UNION SELECT x.id FROM public.tasks x WHERE x.about_person_id = ${subjectId})
          ORDER BY t.created_at`),
      },
      {
        key: "invitationsSent",
        rows: await of(sql`
          SELECT id, kind, role_preset, group_id, created_at, expires_at, uses, accepted_at,
            revoked_at
          FROM public.invitations
          WHERE club_id = ${clubId} AND created_by_person_id = ${subjectId}
          ORDER BY created_at`),
      },
    ];
    const ids = sections.flatMap((s) =>
      s.rows.map((r) => r.id).filter((id): id is string => typeof id === "string"),
    );
    const history =
      ids.length === 0
        ? []
        : await of(sql`
            SELECT ${historyColumns} FROM history.record_changes
            WHERE club_id = ${clubId} AND record_id = ANY (${uuidArray(ids)}::uuid[])
            ORDER BY changed_at`);
    sections.push({ key: "history", rows: historyRows(history) });
    return { part: { kind: "club", clubId, clubName, sections, files }, facts };
  });
}

/** The people mentioned, as the requester may see them (hidden people left out). */
async function presented(
  deps: CollectDeps,
  authz: RequestAuthorization,
  clubId: string | null,
  ids: readonly string[],
): Promise<PersonSummary[]> {
  if (ids.length === 0) return [];
  const summaries = await deps.people.summaries(authz.context, ids);
  return deps.presenter.present(authz, clubId, summaries);
}

const namesFrom = (shown: readonly PersonSummary[]) =>
  Object.fromEntries(shown.map((s) => [s.id, { name: s.displayName, protected: s.protected }]));

/** Names of the people mentioned, as the requester may see them (hidden people left out). */
export async function namesOf(
  deps: CollectDeps,
  authz: RequestAuthorization,
  clubId: string | null,
  ids: readonly string[],
): Promise<Record<string, { name: string; protected: boolean }>> {
  return namesFrom(await presented(deps, authz, clubId, ids));
}

type AutomationText = Parameters<typeof pickText>[0];
type AutomationVars = Parameters<typeof variableValues>[0];

/**
 * The automations' messages (P3.18) as their readers got them: the club's
 * text in the file's language with the variables filled in; the person's
 * given name only as the requester may see them (the presenter).
 */
function renderClubMessages(
  section: ExportSection | undefined,
  locale: Locale,
  facts: ClubFacts,
  subjectId: string,
  shown: readonly PersonSummary[],
): void {
  if (!section) return;
  const people = new Map(shown.map((p) => [p.id, p]));
  section.rows = section.rows.map(({ title, body, values, ...row }) => {
    const stored = (values ?? {}) as { vars?: AutomationVars; titles?: AutomationText };
    const about = people.get((row.aboutPersonId as string | null) ?? subjectId);
    const fill = (text: unknown, person: boolean) => {
      const picked = pickText(text as AutomationText, locale, facts.locale);
      if (!picked) return "";
      return renderTemplate(picked.text, picked.locale, {
        ...variableValues(stored.vars ?? {}, picked.locale, facts.timeZone),
        ...(person ? { "person.givenName": about?.givenName ?? "" } : {}),
      });
    };
    return {
      ...row,
      title: pickText(stored.titles ?? {}, locale, facts.locale)?.text ?? fill(title, false),
      body: fill(body, true),
    };
  });
}

export function exportHeader(
  locale: Locale,
  subjectId: string,
  requesterId: string,
  now: Date,
): ExportHeader {
  return {
    schemaVersion: DATA_EXPORT_SCHEMA_VERSION,
    generatedAt: now.toISOString(),
    locale,
    subjectPersonId: subjectId,
    requestedByPersonId: requesterId,
  };
}

/**
 * The parts of the export in order: the platform's, then each club's, each
 * with the names of the people it mentions. Each part is read and handed
 * on before the next is read, so memory stays bounded by one club.
 */
export async function* collectExport(
  deps: CollectDeps,
  authz: RequestAuthorization,
  locale: Locale,
  subjectId: string,
): AsyncGenerator<{
  part: PlatformPart | ClubPart;
  names: Record<string, { name: string; protected: boolean }>;
}> {
  const { part, accountId } = await platformPart(deps, subjectId);
  part.sections.push(await platformHistory(deps, part, subjectId, accountId));
  yield { part, names: await namesOf(deps, authz, null, personIdsIn(part.sections)) };
  for (const clubId of await clubsOf(deps, authz, subjectId)) {
    const { part: club, facts } = await clubPart(
      deps,
      locale,
      clubId,
      subjectId,
      authz.actor.personId === subjectId,
    );
    const shown = await presented(deps, authz, clubId, [
      ...new Set([subjectId, ...personIdsIn(club.sections)]),
    ]);
    renderClubMessages(
      club.sections.find((s) => s.key === "clubMessages"),
      locale,
      facts,
      subjectId,
      shown,
    );
    yield { part: club, names: namesFrom(shown) };
  }
}
