// SPDX-License-Identifier: AGPL-3.0-only
// The rows of questions about personal data (P3.31, ADR 0091). Texts and
// addresses are sealed; the service opens them.
import { type SQL, sql, type Tx } from "@laganda/db";
import type {
  PrivacyCaseKind,
  PrivacyCaseOutcome,
  PrivacyCaseRoute,
  PrivacyCaseState,
} from "@laganda/shared";

export interface CaseRow {
  id: string;
  clubId: string;
  kind: PrivacyCaseKind;
  askerKind: "person" | "outsider";
  askedByPersonId: string | null;
  subjectPersonId: string | null;
  addressSealed: string | null;
  locale: string | null;
  handledBy: PrivacyCaseRoute;
  state: PrivacyCaseState;
  outcome: PrivacyCaseOutcome | null;
  askedAt: Date;
  dueAt: Date;
  closedAt: Date | null;
}

/** A case as somebody at the club lists it. */
export interface HandledCaseRow extends CaseRow {
  /** The reader has opened it. */
  opened: boolean;
}

/** A case as the asker lists it. */
export interface AskedCaseRow extends CaseRow {
  openedAt: Date | null;
}

export interface MessageRow {
  id: string;
  fromClub: boolean;
  authorPersonId: string | null;
  showsName: boolean;
  bodySealed: string;
  emailSealed: string | null;
  emailedAt: Date | null;
  createdAt: Date;
}

interface RawCase extends Record<string, unknown> {
  id: string;
  club_id: string;
  kind: PrivacyCaseKind;
  asker_kind: "person" | "outsider";
  asked_by_person_id: string | null;
  subject_person_id: string | null;
  address_sealed: string | null;
  locale: string | null;
  handled_by: PrivacyCaseRoute;
  state: PrivacyCaseState;
  outcome: PrivacyCaseOutcome | null;
  asked_at: string | Date;
  due_at: string | Date;
  closed_at: string | Date | null;
}

const caseOf = (r: RawCase): CaseRow => ({
  id: r.id,
  clubId: r.club_id,
  kind: r.kind,
  askerKind: r.asker_kind,
  askedByPersonId: r.asked_by_person_id,
  subjectPersonId: r.subject_person_id,
  addressSealed: r.address_sealed,
  locale: r.locale,
  handledBy: r.handled_by,
  state: r.state,
  outcome: r.outcome,
  askedAt: new Date(r.asked_at),
  dueAt: new Date(r.due_at),
  closedAt: r.closed_at ? new Date(r.closed_at) : null,
});

const COLUMNS = sql`c.id, c.club_id, c.kind, c.asker_kind, c.asked_by_person_id,
  c.subject_person_id, c.address_sealed, c.locale, c.handled_by, c.state, c.outcome,
  c.asked_at, c.due_at, c.closed_at`;

const handlers = (handledBy: SQL) => sql`app.privacy_case_handlers(${handledBy},
  c.asked_by_person_id, c.subject_person_id, d.contacts, d.managers, d.chairs)`;

/** The last day of a question that comes now: calendar months, in the club's time zone. */
const dueAt = (due: { months: number; timeZone: string }) => sql`
  (now() AT TIME ZONE ${due.timeZone}::text + make_interval(months => ${due.months}::int))
    AT TIME ZONE ${due.timeZone}::text`;

export interface Due {
  months: number;
  timeZone: string;
}

/**
 * Where a question goes and whether it reaches anybody. It goes to the club
 * managers when a contact, or somebody a contact is guardian of, asks or is
 * asked about: a contact never reads about themselves or their children, not
 * in the audit log either.
 */
export async function routeOf(
  tx: Tx,
  clubId: string,
  asker: string | null,
  subject: string | null,
  aboutContact: boolean,
): Promise<{ handledBy: PrivacyCaseRoute; reaches: boolean }> {
  const { rows } = await tx.execute<{ handled_by: PrivacyCaseRoute; reaches: boolean }>(sql`
    WITH d AS (SELECT * FROM app.privacy_case_duty(${clubId}::uuid)), r AS (
      SELECT d.*, CASE WHEN ${aboutContact}::boolean
          OR ${asker}::uuid = ANY (d.contacts) OR ${subject}::uuid = ANY (d.contacts)
          OR EXISTS (SELECT 1 FROM public.guardianships g
            WHERE g.ward_person_id IN (${asker}::uuid, ${subject}::uuid) AND g.status = 'active'
              AND g.guardian_person_id = ANY (d.contacts))
        THEN 'managers' ELSE 'contact' END AS handled_by
      FROM d)
    SELECT r.handled_by, cardinality(app.privacy_case_handlers(r.handled_by, ${asker}::uuid,
      ${subject}::uuid, r.contacts, r.managers, r.chairs)) > 0 AS reaches
    FROM r`);
  return { handledBy: rows[0]!.handled_by, reaches: rows[0]!.reaches };
}

/** New cases in the last 24 hours: of one person, or from outside the club. */
export async function countRecent(
  tx: Tx,
  clubId: string,
  askedByPersonId: string | null,
): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.privacy_cases c
    WHERE c.club_id = ${clubId}::uuid AND c.created_at > now() - interval '24 hours'
      AND ${
        askedByPersonId
          ? sql`c.asked_by_person_id = ${askedByPersonId}::uuid`
          : sql`c.asker_kind = 'outsider'`
      }`);
  return rows[0]!.n;
}

/** One at a time per person, or for everybody outside, so that the count holds. */
export async function lockAsking(tx: Tx, clubId: string, asker: string | null): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`privacy_cases:${clubId}:${asker ?? ""}`}, 0))`,
  );
}

export async function insertCase(
  tx: Tx,
  values: {
    id: string;
    clubId: string;
    kind: PrivacyCaseKind;
    askedByPersonId: string | null;
    subjectPersonId: string | null;
    addressSealed: string | null;
    locale: string | null;
    handledBy: PrivacyCaseRoute;
  },
  due: Due,
): Promise<CaseRow> {
  const { rows } = await tx.execute<RawCase>(sql`
    INSERT INTO public.privacy_cases AS c (id, club_id, kind, asker_kind, asked_by_person_id,
      subject_person_id, address_sealed, locale, handled_by, due_at)
    VALUES (${values.id}::uuid, ${values.clubId}::uuid, ${values.kind},
      ${values.askedByPersonId ? "person" : "outsider"}, ${values.askedByPersonId}::uuid,
      ${values.subjectPersonId}::uuid, ${values.addressSealed}, ${values.locale},
      ${values.handledBy}, ${dueAt(due)})
    RETURNING ${COLUMNS}`);
  return caseOf(rows[0]!);
}

export async function insertMessage(
  tx: Tx,
  values: {
    id: string;
    clubId: string;
    caseId: string;
    fromClub: boolean;
    authorPersonId: string | null;
    showsName: boolean;
    bodySealed: string;
    emailSealed: string | null;
  },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.privacy_case_messages (id, club_id, case_id, from_club, author_person_id,
      shows_name, body_sealed, email_sealed)
    VALUES (${values.id}::uuid, ${values.clubId}::uuid, ${values.caseId}::uuid,
      ${values.fromClub}, ${values.authorPersonId}::uuid, ${values.showsName},
      ${values.bodySealed}, ${values.emailSealed})`);
}

export async function findCase(
  tx: Tx,
  clubId: string,
  caseId: string,
  options: { lock?: boolean } = {},
): Promise<CaseRow | null> {
  const { rows } = await tx.execute<RawCase>(sql`
    SELECT ${COLUMNS} FROM public.privacy_cases c
    WHERE c.id = ${caseId}::uuid AND c.club_id = ${clubId}::uuid
    ${options.lock ? sql`FOR UPDATE` : sql``}`);
  return rows[0] ? caseOf(rows[0]) : null;
}

/** A case for somebody at the club: opened by them, and whether the club managers can take it over. */
export async function findHandled(
  tx: Tx,
  clubId: string,
  caseId: string,
  viewer: string,
): Promise<
  | (HandledCaseRow & {
      canSendToManagers: boolean;
      askerBirthDate: string | null;
      guardianMayAct: boolean | null;
    })
  | null
> {
  const { rows } = await tx.execute<
    RawCase & {
      opened: boolean;
      can_send: boolean;
      birth_date: string | null;
      may_act: boolean | null;
    }
  >(sql`
    SELECT ${COLUMNS}, ${openedBy(viewer)} AS opened,
      (SELECT p.birth_date::text FROM public.people p WHERE p.id = c.asked_by_person_id) AS birth_date,
      CASE WHEN c.subject_person_id <> c.asked_by_person_id THEN EXISTS (
        SELECT 1 FROM public.guardianships g WHERE g.guardian_person_id = c.asked_by_person_id
          AND g.ward_person_id = c.subject_person_id AND g.kind IN ('parent', 'legal_guardian')
          AND g.status = 'active') END AS may_act,
      c.handled_by = 'contact' AND h.ids <> '{}' AND NOT ${viewer}::uuid = ANY (h.ids) AS can_send
    FROM public.privacy_cases c, app.privacy_case_duty(${clubId}::uuid) d,
      LATERAL (SELECT ${handlers(sql`'managers'`)} AS ids) h
    WHERE c.id = ${caseId}::uuid AND c.club_id = ${clubId}::uuid`);
  const row = rows[0];
  return row
    ? {
        ...caseOf(row),
        opened: row.opened,
        canSendToManagers: row.can_send,
        askerBirthDate: row.birth_date,
        guardianMayAct: row.may_act,
      }
    : null;
}

const openedBy = (viewer: string) => sql`EXISTS (SELECT 1 FROM public.privacy_case_messages o
  WHERE o.club_id = c.club_id AND o.case_id = c.id AND o.kind = 'opened'
    AND o.author_person_id = ${viewer}::uuid)`;

/**
 * The cases the viewer gets: waiting ones by their last day, the others the
 * latest first. `cursor` is the last case of the previous page.
 */
export async function handled(
  tx: Tx,
  clubId: string,
  viewer: string,
  query: { state: PrivacyCaseState; cursor: string | null; limit: number },
): Promise<HandledCaseRow[]> {
  const first = query.state === "waiting";
  const after = query.cursor
    ? sql`AND (c.due_at, c.id) ${first ? sql`>` : sql`<`} (SELECT x.due_at, x.id
        FROM public.privacy_cases x WHERE x.id = ${query.cursor}::uuid AND x.club_id = ${clubId}::uuid)`
    : sql``;
  const order = first ? sql`c.due_at, c.id` : sql`c.due_at DESC, c.id DESC`;
  const { rows } = await tx.execute<RawCase & { opened: boolean }>(sql`
    SELECT ${COLUMNS}, ${openedBy(viewer)} AS opened
    FROM public.privacy_cases c, app.privacy_case_duty(${clubId}::uuid) d
    WHERE c.club_id = ${clubId}::uuid AND c.state = ${query.state}
      AND ${viewer}::uuid = ANY (${handlers(sql`c.handled_by`)}) ${after}
    ORDER BY ${order}
    LIMIT ${query.limit}`);
  return rows.map((r) => ({ ...caseOf(r), opened: r.opened }));
}

/** How many wait for the viewer, how many of those are late, and how many in the club are. */
export async function waitingCounts(
  tx: Tx,
  clubId: string,
  viewer: string,
): Promise<{ waiting: number; late: number; clubLate: number; viewerIsContact: boolean }> {
  const { rows } = await tx.execute<{
    waiting: number;
    late: number;
    club_late: number;
    is_contact: boolean;
  }>(sql`
    SELECT count(*) FILTER (WHERE x.mine)::int AS waiting,
      count(*) FILTER (WHERE x.mine AND x.late)::int AS late,
      count(*) FILTER (WHERE x.late)::int AS club_late,
      (SELECT ${viewer}::uuid = ANY (contacts) FROM app.privacy_case_duty(${clubId}::uuid)) AS is_contact
    FROM (
      SELECT c.due_at < now() AS late, ${viewer}::uuid = ANY (${handlers(sql`c.handled_by`)}) AS mine
      FROM public.privacy_cases c, app.privacy_case_duty(${clubId}::uuid) d
      WHERE c.club_id = ${clubId}::uuid AND c.state = 'waiting') x`);
  const r = rows[0]!;
  return {
    waiting: r.waiting,
    late: r.late,
    clubLate: r.club_late,
    viewerIsContact: r.is_contact,
  };
}

const OPENED_AT = sql`(SELECT min(o.created_at) FROM public.privacy_case_messages o
  WHERE o.club_id = c.club_id AND o.case_id = c.id AND o.kind = 'opened') AS opened_at`;

/**
 * What the person has asked, in every club, the latest first: about
 * themselves and the children they may act for now. `opened_at` needs the
 * club's context, so the list leaves it to the case itself.
 */
export async function asked(
  tx: Tx,
  personId: string,
  subjects: readonly string[],
  page: { cursor: string | null; limit: number },
): Promise<CaseRow[]> {
  const { rows } = await tx.execute<RawCase>(sql`
    SELECT ${COLUMNS} FROM public.privacy_cases c
    WHERE c.asked_by_person_id = ${personId}::uuid
      AND c.subject_person_id IN (${sql.join(
        subjects.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})
      ${page.cursor ? sql`AND c.id < ${page.cursor}::uuid` : sql``}
    ORDER BY c.id DESC
    LIMIT ${page.limit}`);
  return rows.map(caseOf);
}

export async function findAsked(
  tx: Tx,
  clubId: string,
  caseId: string,
): Promise<AskedCaseRow | null> {
  const { rows } = await tx.execute<RawCase & { opened_at: string | Date | null }>(sql`
    SELECT ${COLUMNS}, ${OPENED_AT} FROM public.privacy_cases c
    WHERE c.id = ${caseId}::uuid AND c.club_id = ${clubId}::uuid`);
  const row = rows[0];
  return row ? { ...caseOf(row), openedAt: row.opened_at ? new Date(row.opened_at) : null } : null;
}

/** Notes that the person has opened the (locked) case; false when they had before. */
export async function noteOpened(
  tx: Tx,
  clubId: string,
  caseId: string,
  personId: string,
): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    INSERT INTO public.privacy_case_messages (club_id, case_id, kind, from_club, author_person_id)
    SELECT ${clubId}::uuid, ${caseId}::uuid, 'opened', true, ${personId}::uuid
    WHERE NOT EXISTS (SELECT 1 FROM public.privacy_case_messages
      WHERE case_id = ${caseId}::uuid AND kind = 'opened' AND author_person_id = ${personId}::uuid)
    RETURNING id`);
  return rows.length > 0;
}

export async function hasOpened(
  tx: Tx,
  clubId: string,
  caseId: string,
  personId: string,
): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    SELECT 1 FROM public.privacy_case_messages
    WHERE club_id = ${clubId}::uuid AND case_id = ${caseId}::uuid AND kind = 'opened'
      AND author_person_id = ${personId}::uuid`);
  return rows.length > 0;
}

export async function countMessages(tx: Tx, clubId: string, caseId: string): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.privacy_case_messages
    WHERE club_id = ${clubId}::uuid AND case_id = ${caseId}::uuid AND kind = 'message'`);
  return rows[0]!.n;
}

/** The conversation, the latest first. */
export async function messages(
  tx: Tx,
  clubId: string,
  caseId: string,
  page: { cursor: string | null; limit: number },
): Promise<MessageRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    from_club: boolean;
    author_person_id: string | null;
    shows_name: boolean;
    body_sealed: string;
    email_sealed: string | null;
    emailed_at: string | Date | null;
    created_at: string | Date;
  }>(sql`
    SELECT id, from_club, author_person_id, shows_name, body_sealed, email_sealed, emailed_at, created_at
    FROM public.privacy_case_messages
    WHERE club_id = ${clubId}::uuid AND case_id = ${caseId}::uuid AND kind = 'message'
      ${page.cursor ? sql`AND id < ${page.cursor}::uuid` : sql``}
    ORDER BY id DESC
    LIMIT ${page.limit}`);
  return rows.map((r) => ({
    id: r.id,
    fromClub: r.from_club,
    authorPersonId: r.author_person_id,
    showsName: r.shows_name,
    bodySealed: r.body_sealed,
    emailSealed: r.email_sealed,
    emailedAt: r.emailed_at ? new Date(r.emailed_at) : null,
    createdAt: new Date(r.created_at),
  }));
}

/** The asker wrote after an answer: it waits again, with a new last day. */
export async function askAgain(tx: Tx, caseId: string, due: Due): Promise<void> {
  await tx.execute(sql`
    UPDATE public.privacy_cases SET state = 'waiting', outcome = NULL, closed_at = NULL,
      answered_at = NULL, asked_at = now(), due_at = ${dueAt(due)}, reminded_at = NULL,
      late_told_at = NULL
    WHERE id = ${caseId}::uuid`);
}

export async function markAnswered(tx: Tx, caseId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.privacy_cases SET state = 'answered', answered_at = now()
    WHERE id = ${caseId}::uuid`);
}

export async function close(tx: Tx, caseId: string, outcome: PrivacyCaseOutcome): Promise<void> {
  await tx.execute(sql`
    UPDATE public.privacy_cases SET state = 'closed', outcome = ${outcome}, closed_at = now()
    WHERE id = ${caseId}::uuid`);
}

export async function sendToManagers(tx: Tx, caseId: string): Promise<void> {
  await tx.execute(
    sql`UPDATE public.privacy_cases SET handled_by = 'managers' WHERE id = ${caseId}::uuid`,
  );
}

/** Whether any of them has a protected identity, everywhere or in the club (ADR 0022). */
export async function anyProtected(
  tx: Tx,
  clubId: string,
  personIds: readonly string[],
): Promise<boolean> {
  if (personIds.length === 0) return false;
  const ids = sql.join(
    personIds.map((id) => sql`${id}::uuid`),
    sql`, `,
  );
  const { rows } = await tx.execute<{ found: boolean }>(sql`
    SELECT EXISTS (SELECT 1 FROM public.people p WHERE p.id IN (${ids}) AND p.protected_identity)
      OR EXISTS (SELECT 1 FROM public.club_profiles cp WHERE cp.club_id = ${clubId}::uuid
        AND cp.person_id IN (${ids}) AND cp.protected_identity_club) AS found`);
  return rows[0]!.found;
}

/** Everything a person has asked, for their data export (P1.8b); about a child only while they may act for them. */
export async function askedForExport(tx: Tx, clubId: string, personId: string): Promise<CaseRow[]> {
  const { rows } = await tx.execute<RawCase>(sql`
    SELECT ${COLUMNS} FROM public.privacy_cases c
    WHERE c.club_id = ${clubId}::uuid AND c.asked_by_person_id = ${personId}::uuid
      AND (c.subject_person_id = c.asked_by_person_id OR EXISTS (
        SELECT 1 FROM public.guardianships g
        WHERE g.guardian_person_id = c.asked_by_person_id AND g.ward_person_id = c.subject_person_id
          AND g.kind IN ('parent', 'legal_guardian') AND g.status = 'active'))
    ORDER BY c.id`);
  return rows.map(caseOf);
}

/** Whether the club's address opens a public page for everyone (app.public_club, ADR 0077). */
export async function isPublic(tx: Tx, slug: string): Promise<boolean> {
  const { rows } = await tx.execute<{ open: boolean }>(
    sql`SELECT app.public_club(${slug}) IS NOT NULL AS open`,
  );
  return rows[0]!.open;
}
