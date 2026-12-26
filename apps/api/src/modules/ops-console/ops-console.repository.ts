// SPDX-License-Identifier: AGPL-3.0-only
// The console's own tables (ops.*, platform_operators) and the job queue.
// Error texts and payloads never leave the database: a job's cause is one of
// a few words (ops.error_cause), and from the payload only the club and the
// event's type are used.

import { sql, type Tx } from "@laganda/db";
import type { FailureCause, OperatorCapability } from "@laganda/shared";

import { suspensionsInClub, suspensionsToConfirm } from "../administrators/index.ts";
import { messagesFollowUp, unconfirmedInClub } from "../platform-messages/index.ts";
import { supportCasesInClub, supportCasesOpen } from "../support/index.ts";

const date = (value: string | null): Date | null => (value ? new Date(value) : null);

// --- Stored numbers ---------------------------------------------------------------------

export interface SystemStatusRow {
  measuredAt: Date;
  vacuumBacklog: number;
  transactionIdAge: number;
  statementsSlower: number;
  statementsMorePages: number;
  failedJobs: number;
  failedEmails: number;
  clubsWithoutManager: number;
  invoicesOverdue: number | null;
  paymentsFailed: number | null;
  databaseBytes: number;
  diskFreeBytes: number | null;
  diskTotalBytes: number | null;
}

const STATUS = sql`
  SELECT measured_at::text AS "measuredAt", vacuum_backlog AS "vacuumBacklog",
    transaction_id_age AS "transactionIdAge", statements_slower AS "statementsSlower",
    statements_more_pages AS "statementsMorePages", failed_jobs AS "failedJobs",
    failed_emails AS "failedEmails", clubs_without_manager AS "clubsWithoutManager",
    invoices_overdue AS "invoicesOverdue", payments_failed AS "paymentsFailed",
    database_bytes::float8 AS "databaseBytes", disk_free_bytes::float8 AS "diskFreeBytes",
    disk_total_bytes::float8 AS "diskTotalBytes"
  FROM ops.system_status`;
type StatusDb = Omit<SystemStatusRow, "measuredAt"> & { measuredAt: string };
const statusRow = (row: StatusDb | null | undefined): SystemStatusRow | null =>
  row ? { ...row, measuredAt: new Date(row.measuredAt) } : null;

export async function systemStatus(tx: Tx): Promise<SystemStatusRow | null> {
  const { rows } = await tx.execute<StatusDb>(STATUS);
  return statusRow(rows[0]);
}

/**
 * What the first page needs of the console's own numbers, in one statement:
 * last night's status, when the version was first started here (null before
 * the worker has said so), how many clubs have an open invitation from an
 * operator and the suspensions that wait for one (none for operators without
 * `clubs`), the messages to follow up (none without `messages`) and the
 * support cases that wait (none without `support`).
 */
export async function overviewNumbers(
  tx: Tx,
  version: string,
): Promise<{
  versionStartedAt: Date | null;
  invitedClubs: number;
  messagesToApprove: number;
  clubsUnconfirmed: number;
  supportCases: number;
  suspensions: number;
  status: SystemStatusRow | null;
}> {
  const { rows } = await tx.execute<{
    at: string | null;
    n: number;
    to_approve: number;
    unconfirmed: number;
    support_cases: number;
    suspensions: number;
    status: StatusDb | null;
  }>(sql`
    SELECT (SELECT first_started_at::text FROM ops.app_versions WHERE version = ${version}) AS at,
      (SELECT count(*)::int FROM ops.clubs_with_operator_invitation()) AS n,
      ${messagesFollowUp.toApprove} AS to_approve, ${messagesFollowUp.unconfirmed} AS unconfirmed,
      ${supportCasesOpen} AS support_cases, ${suspensionsToConfirm} AS suspensions,
      (SELECT to_jsonb(s) FROM (${STATUS}) s) AS status`);
  const row = rows[0]!;
  return {
    versionStartedAt: date(row.at),
    invitedClubs: row.n,
    messagesToApprove: row.to_approve,
    clubsUnconfirmed: row.unconfirmed,
    supportCases: row.support_cases,
    suspensions: row.suspensions,
    status: statusRow(row.status),
  };
}

export interface JobRunRow {
  task: string;
  schedule: string;
  everySeconds: number;
  knownSince: Date;
  lastRunAt: Date | null;
  ok: boolean | null;
  durationMs: number | null;
  failures: number;
}

export async function jobRuns(tx: Tx): Promise<JobRunRow[]> {
  const { rows } = await tx.execute<{
    task: string;
    schedule: string;
    every_seconds: number;
    known_since: string;
    last_run_at: string | null;
    last_ok: boolean | null;
    last_ms: number | null;
    failures: number;
  }>(sql`
    SELECT task, schedule, every_seconds, known_since::text, last_run_at::text, last_ok, last_ms,
      failures
    FROM ops.job_runs ORDER BY task`);
  return rows.map((r) => ({
    task: r.task,
    schedule: r.schedule,
    everySeconds: r.every_seconds,
    knownSince: new Date(r.known_since),
    lastRunAt: date(r.last_run_at),
    ok: r.last_ok,
    durationMs: r.last_ms,
    failures: r.failures,
  }));
}

export interface ClubNumbersRow {
  clubId: string;
  measuredAt: Date;
  members: number;
  managers: number;
  storageBytes: number;
}

type ClubNumbersDb = {
  club_id: string;
  measured_at: string;
  members: number;
  managers: number;
  storage_bytes: number;
};

const toClubNumbers = (r: ClubNumbersDb): ClubNumbersRow => ({
  clubId: r.club_id,
  measuredAt: new Date(r.measured_at),
  members: r.members,
  managers: r.managers,
  storageBytes: r.storage_bytes,
});

export async function clubNumbers(
  tx: Tx,
  clubIds: readonly string[],
): Promise<Map<string, ClubNumbersRow>> {
  if (clubIds.length === 0) return new Map();
  const { rows } = await tx.execute<ClubNumbersDb>(sql`
    SELECT club_id, measured_at::text, members, managers, storage_bytes::float8 AS storage_bytes
    FROM ops.club_stats WHERE club_id = ANY (string_to_array(${clubIds.join(",")}, ',')::uuid[])`);
  return new Map(rows.map((r) => [r.club_id, toClubNumbers(r)]));
}

export async function appletNumbers(
  tx: Tx,
  appletIds: readonly string[],
): Promise<Map<string, { clubs: number; paused: number; runs: number; failed: number }>> {
  if (appletIds.length === 0) return new Map();
  const { rows } = await tx.execute<{
    applet_id: string;
    clubs: number;
    paused: number;
    runs: number;
    failed: number;
  }>(sql`
    SELECT applet_id, clubs, paused, runs, failed FROM ops.applet_stats
    WHERE applet_id = ANY (string_to_array(${appletIds.join(",")}, ',')::uuid[])`);
  return new Map(rows.map(({ applet_id, ...numbers }) => [applet_id, numbers]));
}

// --- Failed jobs --------------------------------------------------------------------------

/**
 * Jobs given up on. The queue holds only what waits or has failed (a job that
 * succeeds is deleted), so it is read whole; Graphile Worker owns the table
 * and its indexes. Their events are looked up one by one, by key: a plain join
 * read every event there is, and those are kept (OFFSET 0 keeps it apart).
 */
const FAILED = sql`
  SELECT j.id, t.identifier AS task, e.type AS event, ops.error_cause(j.last_error) AS cause,
    coalesce(e.club_id::text, j.payload->>'clubId') AS club_id, e.id AS event_id, j.updated_at
  FROM graphile_worker._private_jobs j
  JOIN graphile_worker._private_tasks t ON t.id = j.task_id
  LEFT JOIN LATERAL (
    SELECT o.id, o.type, o.club_id FROM outbox.events o
    WHERE t.identifier = 'outbox:dispatch' AND o.id = (j.payload->>'eventId')::uuid
    OFFSET 0) e ON true
  WHERE j.attempts >= j.max_attempts AND j.locked_at IS NULL`;

export type FailedGroupKey = {
  task: string;
  event: string | null;
  cause: FailureCause;
};

export async function failedJobs(
  tx: Tx,
): Promise<(FailedGroupKey & { count: number; clubs: number; firstAt: Date; lastAt: Date })[]> {
  const { rows } = await tx.execute<
    FailedGroupKey & { count: number; clubs: number; first_at: string; last_at: string }
  >(sql`
    SELECT task, event, cause, count(*)::int AS count, count(DISTINCT club_id)::int AS clubs,
      min(updated_at)::text AS first_at, max(updated_at)::text AS last_at
    FROM (${FAILED}) f GROUP BY task, event, cause ORDER BY max(updated_at) DESC LIMIT 100`);
  return rows.map(({ first_at, last_at, ...r }) => ({
    ...r,
    firstAt: new Date(first_at),
    lastAt: new Date(last_at),
  }));
}

/**
 * One club's failed jobs, the messages it has not confirmed, its support
 * cases, suspensions that wait for an operator, and the invitations since
 * which somebody who manages the club has opened the app: one statement.
 */
export async function clubState(
  tx: Tx,
  clubId: string,
  invitationIds: readonly string[],
): Promise<{
  failedJobs: number;
  unconfirmedMessages: number;
  supportCases: number;
  suspensionsToConfirm: number;
  seen: Set<string>;
  numbers: ClubNumbersRow | undefined;
}> {
  const { rows } = await tx.execute<{
    n: number;
    unconfirmed: number;
    support_cases: number;
    suspensions: number;
    seen: string[];
    numbers: ClubNumbersDb | null;
  }>(sql`
    SELECT (SELECT count(*)::int FROM (${FAILED}) f WHERE f.club_id = ${clubId}) AS n,
      ${unconfirmedInClub(clubId)} AS unconfirmed,
      ${supportCasesInClub(clubId)} AS support_cases, ${suspensionsInClub(clubId)} AS suspensions,
      (SELECT coalesce(jsonb_agg(invitation_id), '[]') FROM ops.invitations_seen
       WHERE invitation_id = ANY (${`{${invitationIds.join(",")}}`}::uuid[])) AS seen,
      (SELECT to_jsonb(s) FROM ops.club_stats s WHERE s.club_id = ${clubId}) AS numbers`);
  const { n, unconfirmed, support_cases, suspensions, seen, numbers } = rows[0]!;
  return {
    failedJobs: n,
    unconfirmedMessages: unconfirmed,
    supportCases: support_cases,
    suspensionsToConfirm: suspensions,
    seen: new Set(seen),
    numbers: numbers ? toClubNumbers(numbers) : undefined,
  };
}

const inGroup = (key: FailedGroupKey) =>
  sql`f.task = ${key.task} AND f.event IS NOT DISTINCT FROM ${key.event}::text AND f.cause = ${key.cause}`;

/** All attempts back, from now; their events are waiting again. */
export async function retryJobs(tx: Tx, key: FailedGroupKey): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    WITH f AS MATERIALIZED (SELECT * FROM (${FAILED}) f WHERE ${inGroup(key)}),
    events AS (
      UPDATE outbox.events SET status = 'pending'
      WHERE id IN (SELECT event_id FROM f WHERE event_id IS NOT NULL) AND status = 'failed'
    )
    SELECT count(*)::int AS n FROM graphile_worker.reschedule_jobs(
      (SELECT coalesce(array_agg(id), '{}') FROM f), run_at := now(), attempts := 0)`);
  return rows[0]!.n;
}

/** Taken off the queue for good; an event keeps its status `failed`. */
export async function dropJobs(tx: Tx, key: FailedGroupKey): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    WITH f AS MATERIALIZED (SELECT * FROM (${FAILED}) f WHERE ${inGroup(key)})
    SELECT count(*)::int AS n FROM graphile_worker.complete_jobs(
      (SELECT coalesce(array_agg(id), '{}') FROM f))`);
  return rows[0]!.n;
}

// --- Operators ------------------------------------------------------------------------------

export interface OperatorRow {
  id: string;
  personId: string;
  label: string | null;
  volunteer: boolean;
  agreementSignedOn: string | null;
  since: Date;
  capabilities: OperatorCapability[];
}

const OPERATORS = sql`
  SELECT o.id, o.person_id, o.label, o.volunteer, o.agreement_signed_on::text,
    o.valid_from::text AS since,
    coalesce((SELECT jsonb_agg(c.capability ORDER BY c.capability)
      FROM public.platform_operator_capabilities c
      WHERE c.person_id = o.person_id AND c.valid_to IS NULL), '[]') AS capabilities
  FROM public.platform_operators o WHERE o.valid_to IS NULL`;

type OperatorDb = {
  id: string;
  person_id: string;
  label: string | null;
  volunteer: boolean;
  agreement_signed_on: string | null;
  since: string;
  capabilities: OperatorCapability[];
};
const operatorRow = (r: OperatorDb): OperatorRow => ({
  id: r.id,
  personId: r.person_id,
  label: r.label,
  volunteer: r.volunteer,
  agreementSignedOn: r.agreement_signed_on,
  since: new Date(r.since),
  capabilities: r.capabilities,
});

/** Everyone who operates the installation (a handful). */
export async function operators(tx: Tx): Promise<OperatorRow[]> {
  const { rows } = await tx.execute<OperatorDb>(sql`${OPERATORS} ORDER BY o.valid_from, o.id`);
  return rows.map(operatorRow);
}

export async function operatorById(tx: Tx, id: string): Promise<OperatorRow | null> {
  const { rows } = await tx.execute<OperatorDb>(sql`${OPERATORS} AND o.id = ${id}::uuid`);
  return rows[0] ? operatorRow(rows[0]) : null;
}

/** Null when the person is an operator already. */
export async function insertOperator(
  tx: Tx,
  values: {
    personId: string;
    label: string;
    volunteer: boolean;
    agreementSignedOn: string | null;
  },
): Promise<string | null> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.platform_operators (person_id, label, volunteer, agreement_signed_on)
    VALUES (${values.personId}, ${values.label}, ${values.volunteer}, ${values.agreementSignedOn}::date)
    ON CONFLICT (person_id) WHERE valid_to IS NULL DO NOTHING RETURNING id`);
  return rows[0]?.id ?? null;
}

const capabilityArray = (capabilities: readonly OperatorCapability[]) =>
  sql`string_to_array(${capabilities.join(",")}, ',')`;

export async function giveCapabilities(
  tx: Tx,
  personId: string,
  capabilities: readonly OperatorCapability[],
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.platform_operator_capabilities (person_id, capability, granted_by_person_id)
    SELECT ${personId}, c, app.current_person_id() FROM unnest(${capabilityArray(capabilities)}) AS c
    ON CONFLICT (person_id, capability) WHERE valid_to IS NULL DO NOTHING`);
}

/** Ends every capability but those kept. */
export async function endCapabilities(
  tx: Tx,
  personId: string,
  keep: readonly OperatorCapability[],
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.platform_operator_capabilities SET valid_to = now()
    WHERE person_id = ${personId} AND valid_to IS NULL
      AND capability <> ALL (${capabilityArray(keep)})`);
}

/** Both at once: who ends their own access may not write in the next statement. */
export async function endOperator(tx: Tx, operator: { id: string; personId: string }) {
  await tx.execute(sql`
    WITH capabilities AS (
      UPDATE public.platform_operator_capabilities SET valid_to = now()
      WHERE person_id = ${operator.personId} AND valid_to IS NULL
    )
    UPDATE public.platform_operators
    SET valid_to = greatest(now(), valid_from + interval '1 microsecond')
    WHERE id = ${operator.id}::uuid AND valid_to IS NULL`);
}

// --- What operators did ---------------------------------------------------------------------

export interface ActionRow {
  id: string;
  action: string;
  clubId: string | null;
  at: Date;
  operator: string | null;
  reason: string | null;
  explanation: string | null;
}

export async function actions(
  tx: Tx,
  filter: { clubId?: string; cursor?: string | null; limit: number },
): Promise<ActionRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    action: string;
    club_id: string | null;
    at: string;
    operator: string | null;
    reason: string | null;
    explanation: string | null;
  }>(sql`
    SELECT a.id, a.action, a.club_id, a.created_at::text AS at, a.reason, a.explanation,
      (SELECT o.label FROM public.platform_operators o WHERE o.person_id = a.operator_person_id
       ORDER BY o.valid_from DESC LIMIT 1) AS operator
    FROM ops.operator_actions a
    WHERE true
      ${filter.clubId ? sql`AND a.club_id = ${filter.clubId}::uuid` : sql``}
      ${filter.cursor ? sql`AND a.id < ${filter.cursor}::uuid` : sql``}
    ORDER BY a.id DESC LIMIT ${filter.limit}`);
  return rows.map((r) => ({
    id: r.id,
    action: r.action,
    clubId: r.club_id,
    at: new Date(r.at),
    operator: r.operator,
    reason: r.reason,
    explanation: r.explanation,
  }));
}
