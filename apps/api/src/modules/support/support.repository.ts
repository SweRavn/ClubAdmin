// SPDX-License-Identifier: AGPL-3.0-only
// Support cases (P3.26 part D). What was written is sealed; only the service
// opens it. Row-level security: a club's people see their own club's cases,
// operators with `support` every case, and nobody of a club the notes.

import { sql, type Tx } from "@laganda/db";
import {
  SUPPORT_CASE_MESSAGES_MAX,
  type SupportCaseStatus,
  type SupportView,
} from "@laganda/shared";

const iso = (value: string) => new Date(value).toISOString();
const isoOrNull = (value: string | null) => (value ? iso(value) : null);

/** Cases that wait for the support (the console's first page); 0 without the capability. */
export const supportCasesOpen = sql`(SELECT count(*)::int FROM public.support_cases WHERE status = 'open'
  AND (SELECT app.has_operator_capability('support')))`;
/** A club's cases that are not closed (its page in the console). */
export const supportCasesInClub = (clubId: string) => sql`(SELECT count(*)::int
  FROM public.support_cases WHERE club_id = ${clubId}::uuid AND status <> 'closed')`;

type CaseDb = {
  id: string;
  club_id: string;
  created_by_person_id: string | null;
  subject_sealed: string | null;
  page_path: string | null;
  app_version: string;
  status: SupportCaseStatus;
  handled_by_person_id: string | null;
  status_since: string;
  created_at: string;
};
const COLUMNS = sql`c.id, c.club_id, c.created_by_person_id, c.subject_sealed, c.page_path, c.app_version,
  c.status, c.handled_by_person_id, c.status_since::text, c.created_at::text`;
const toCase = (r: CaseDb) => ({
  id: r.id,
  clubId: r.club_id,
  createdBy: r.created_by_person_id,
  subjectSealed: r.subject_sealed,
  page: r.page_path,
  version: r.app_version,
  status: r.status,
  handledBy: r.handled_by_person_id,
  statusSince: iso(r.status_since),
  createdAt: iso(r.created_at),
});
export type CaseRow = ReturnType<typeof toCase>;

export async function insertCase(
  tx: Tx,
  values: {
    id: string;
    clubId: string;
    by: string;
    subjectSealed: string;
    page: string | null;
    version: string;
  },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.support_cases (id, club_id, created_by_person_id, subject_sealed, page_path, app_version)
    VALUES (${values.id}::uuid, ${values.clubId}::uuid, ${values.by}::uuid, ${values.subjectSealed},
      ${values.page}, ${values.version})`);
}

export async function openCasesOfClub(tx: Tx, clubId: string): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`SELECT ${supportCasesInClub(clubId)} AS n`);
  return rows[0]!.n;
}

/** A club's cases, newest first, with the access that is open. */
export async function casesOfClub(
  tx: Tx,
  clubId: string,
  page: { cursor?: string | undefined; limit: number },
): Promise<(CaseRow & { accessUntil: string | null })[]> {
  const { rows } = await tx.execute<CaseDb & { access_until: string | null }>(sql`
    SELECT ${COLUMNS}, CASE WHEN c.status <> 'closed' THEN app.support_access_until(c.id) END::text AS access_until
    FROM public.support_cases c
    WHERE c.club_id = ${clubId}::uuid ${page.cursor ? sql`AND c.id < ${page.cursor}::uuid` : sql``}
    ORDER BY c.id DESC LIMIT ${page.limit}`);
  return rows.map((r) => ({ ...toCase(r), accessUntil: isoOrNull(r.access_until) }));
}

/** The operators' list: open ones oldest first (whoever has waited longest), closed ones newest first. */
export async function casesForOperators(
  tx: Tx,
  page: { closed: boolean; cursor?: string | undefined; limit: number },
): Promise<(CaseRow & { clubName: string; handler: string | null })[]> {
  await tx.execute(sql`SELECT set_config('app.lookup', 'ops_support', true)`);
  const after = page.cursor
    ? page.closed
      ? sql`AND c.id < ${page.cursor}::uuid`
      : sql`AND c.id > ${page.cursor}::uuid`
    : sql``;
  const { rows } = await tx.execute<CaseDb & { club_name: string; handler: string | null }>(sql`
    SELECT ${COLUMNS}, k.name AS club_name, o.label AS handler
    FROM public.support_cases c
    JOIN public.clubs k ON k.id = c.club_id
    LEFT JOIN public.platform_operators o ON o.person_id = c.handled_by_person_id AND o.valid_to IS NULL
    WHERE ${page.closed ? sql`c.status = 'closed'` : sql`c.status <> 'closed'`} ${after}
    ORDER BY c.id ${page.closed ? sql`DESC` : sql``} LIMIT ${page.limit}`);
  return rows.map((r) => ({ ...toCase(r), clubName: r.club_name, handler: r.handler }));
}

/** The club of a case, for an operator with `support`. */
export async function clubOfCase(tx: Tx, caseId: string): Promise<string | null> {
  const { rows } = await tx.execute<{ club_id: string }>(
    sql`SELECT club_id FROM public.support_cases WHERE id = ${caseId}::uuid`,
  );
  return rows[0]?.club_id ?? null;
}

export async function lockCase(tx: Tx, clubId: string, caseId: string): Promise<CaseRow | null> {
  const { rows } = await tx.execute<CaseDb>(sql`
    SELECT ${COLUMNS} FROM public.support_cases c
    WHERE c.id = ${caseId}::uuid AND c.club_id = ${clubId}::uuid FOR UPDATE`);
  return rows[0] ? toCase(rows[0]) : null;
}

/** A case with its access and what the support calls its handler, in the club's scope. */
export async function findCase(
  tx: Tx,
  clubId: string,
  caseId: string,
): Promise<
  (CaseRow & { accessUntil: string | null; handler: string | null; clubName: string }) | null
> {
  const { rows } = await tx.execute<
    CaseDb & { access_until: string | null; handler: string | null; club_name: string }
  >(sql`
    SELECT ${COLUMNS}, app.support_access_until(c.id)::text AS access_until,
      app.support_handler_label(c.id) AS handler, k.name AS club_name
    FROM public.support_cases c JOIN public.clubs k ON k.id = c.club_id
    WHERE c.id = ${caseId}::uuid AND c.club_id = ${clubId}::uuid`);
  const row = rows[0];
  return row
    ? {
        ...toCase(row),
        accessUntil: isoOrNull(row.access_until),
        handler: row.handler,
        clubName: row.club_name,
      }
    : null;
}

export interface MessageRow {
  id: string;
  fromSupport: boolean;
  bodySealed: string | null;
  at: string;
}
export async function messages(tx: Tx, caseId: string): Promise<MessageRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    from_support: boolean;
    body_sealed: string | null;
    created_at: string;
  }>(sql`
    SELECT id, from_support, body_sealed, created_at::text FROM public.support_case_messages
    WHERE case_id = ${caseId}::uuid ORDER BY id LIMIT ${SUPPORT_CASE_MESSAGES_MAX}`);
  return rows.map((r) => ({
    id: r.id,
    fromSupport: r.from_support,
    bodySealed: r.body_sealed,
    at: iso(r.created_at),
  }));
}

export async function notes(
  tx: Tx,
  caseId: string,
): Promise<{ id: string; bodySealed: string | null; by: string | null; at: string }[]> {
  const { rows } = await tx.execute<{
    id: string;
    body_sealed: string | null;
    label: string | null;
    created_at: string;
  }>(sql`
    SELECT n.id, n.body_sealed, o.label, n.created_at::text FROM public.support_case_notes n
    LEFT JOIN public.platform_operators o ON o.person_id = n.author_person_id AND o.valid_to IS NULL
    WHERE n.case_id = ${caseId}::uuid ORDER BY n.id LIMIT ${SUPPORT_CASE_MESSAGES_MAX}`);
  return rows.map((r) => ({
    id: r.id,
    bodySealed: r.body_sealed,
    by: r.label,
    at: iso(r.created_at),
  }));
}

/** False when the case is full. */
export async function insertMessage(
  tx: Tx,
  values: {
    id: string;
    caseId: string;
    clubId: string;
    by: string;
    fromSupport: boolean;
    bodySealed: string;
  },
): Promise<boolean> {
  const { rowCount } = await tx.execute(sql`
    INSERT INTO public.support_case_messages (id, case_id, club_id, from_support, author_person_id, body_sealed)
    SELECT ${values.id}::uuid, ${values.caseId}::uuid, ${values.clubId}::uuid, ${values.fromSupport},
      ${values.by}::uuid, ${values.bodySealed}
    WHERE (SELECT count(*) FROM public.support_case_messages WHERE case_id = ${values.caseId}::uuid)
      < ${SUPPORT_CASE_MESSAGES_MAX}`);
  return rowCount === 1;
}

/** False when the case is full. */
export async function insertNote(
  tx: Tx,
  values: { id: string; caseId: string; by: string; bodySealed: string },
): Promise<boolean> {
  const { rowCount } = await tx.execute(sql`
    INSERT INTO public.support_case_notes (id, case_id, author_person_id, body_sealed)
    SELECT ${values.id}::uuid, ${values.caseId}::uuid, ${values.by}::uuid, ${values.bodySealed}
    WHERE (SELECT count(*) FROM public.support_case_notes WHERE case_id = ${values.caseId}::uuid)
      < ${SUPPORT_CASE_MESSAGES_MAX}`);
  return rowCount === 1;
}

export async function setStatus(tx: Tx, caseId: string, status: SupportCaseStatus): Promise<void> {
  await tx.execute(sql`
    UPDATE public.support_cases SET status = ${status}, status_since = now(),
      closed_at = ${status === "closed" ? sql`now()` : sql`NULL`}
    WHERE id = ${caseId}::uuid`);
}

/** The caller handles the case from now on. */
export async function setHandler(tx: Tx, caseId: string, personId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.support_cases SET handled_by_person_id = ${personId}::uuid,
      first_handled_by_person_id = coalesce(first_handled_by_person_id, ${personId}::uuid)
    WHERE id = ${caseId}::uuid`);
}

/** Takes back what is open; how many. */
export async function endAccess(tx: Tx, caseId: string, by: string): Promise<number> {
  const { rowCount } = await tx.execute(sql`
    UPDATE public.support_access_grants SET revoked_at = now(), revoked_by_person_id = ${by}::uuid
    WHERE case_id = ${caseId}::uuid AND revoked_at IS NULL AND expires_at > now()`);
  return rowCount ?? 0;
}

export async function insertAccess(
  tx: Tx,
  values: {
    id: string;
    clubId: string;
    caseId: string;
    by: string;
    handledBy: string | null;
    hours: number;
  },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.support_access_grants (id, club_id, case_id, operator_person_id, granted_by_person_id, expires_at)
    VALUES (${values.id}::uuid, ${values.clubId}::uuid, ${values.caseId}::uuid,
      ${values.handledBy}::uuid, ${values.by}::uuid, now() + make_interval(hours => ${values.hours}))`);
}

/** What the support opened with the club's access: the club's own log, by its resource index. */
export async function reads(
  tx: Tx,
  clubId: string,
  caseId: string,
): Promise<{ view: SupportView; at: string; by: string | null }[]> {
  const { rows } = await tx.execute<{ view: SupportView; at: string; by: string | null }>(sql`
    SELECT substring(action FROM '^support[.]access[.](.*)_read$') AS view, created_at::text AS at,
      explanation AS by
    FROM audit.events
    WHERE resource_type = 'support_case' AND resource_id = ${caseId}::uuid AND club_id = ${clubId}::uuid
      AND action LIKE 'support.access.%\\_read'
    ORDER BY created_at DESC, id DESC LIMIT 50`);
  return rows.map((r) => ({ ...r, at: iso(r.at) }));
}

/** What a person wrote to the support, for their export; in the club's scope. */
export async function writtenBy(
  tx: Tx,
  clubId: string,
  personId: string,
): Promise<
  {
    messageId: string;
    caseId: string;
    subjectSealed: string | null;
    bodySealed: string;
    at: string;
  }[]
> {
  const { rows } = await tx.execute<{
    id: string;
    case_id: string;
    subject_sealed: string | null;
    body_sealed: string;
    created_at: string;
  }>(sql`
    SELECT m.id, m.case_id, m.body_sealed, m.created_at::text,
      CASE WHEN c.created_by_person_id = m.author_person_id THEN c.subject_sealed END AS subject_sealed
    FROM public.support_case_messages m JOIN public.support_cases c ON c.id = m.case_id
    WHERE m.author_person_id = ${personId}::uuid AND m.club_id = ${clubId}::uuid
      AND NOT m.from_support AND m.body_sealed IS NOT NULL
    ORDER BY m.id`);
  return rows.map((r) => ({
    messageId: r.id,
    caseId: r.case_id,
    subjectSealed: r.subject_sealed,
    bodySealed: r.body_sealed,
    at: iso(r.created_at),
  }));
}
