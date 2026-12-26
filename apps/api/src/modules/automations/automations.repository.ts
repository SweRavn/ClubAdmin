// SPDX-License-Identifier: AGPL-3.0-only
// Tables of automations (P3.18, ADR 0066): applets and their versions
// (global, readable through app.can_read_applet), a club's installations,
// runs and messages (tenant RLS). Lookups start from the applet, the club,
// the installation or the run (their indexes), never from a whole table.

import { sql, type Tx } from "@laganda/db";
import type { AppletStatus, AutomationParameterValues, AutomationRunStatus } from "@laganda/shared";

const uuids = (ids: readonly string[]) => `{${ids.join(",")}}`;

// --- Applets -----------------------------------------------------------------

export interface AppletRow {
  id: string;
  key: string;
  publisherClubId: string | null;
  publisherName: string | null;
  status: AppletStatus;
  triggerKey: string;
  reviewNote: string | null;
  listedAt: Date | null;
  /** From a file, and not reviewed in the club yet (P3.10). */
  needsReview: boolean;
  versionId: string;
  version: string;
  manifest: unknown;
}

type AppletDb = {
  id: string;
  key: string;
  publisher_club_id: string | null;
  publisher_name: string | null;
  status: AppletStatus;
  trigger_key: string;
  review_note: string | null;
  listed_at: string | null;
  needs_review: boolean;
  version_id: string;
  version: string;
  manifest: unknown;
};

const appletRow = (r: AppletDb): AppletRow => ({
  id: r.id,
  key: r.key,
  publisherClubId: r.publisher_club_id,
  publisherName: r.publisher_name,
  status: r.status,
  triggerKey: r.trigger_key,
  reviewNote: r.review_note,
  listedAt: r.listed_at ? new Date(r.listed_at) : null,
  needsReview: r.needs_review,
  versionId: r.version_id,
  version: r.version,
  manifest: r.manifest,
});

/** The applet's columns with its latest version (applet_versions_applet_idx). */
const APPLET_COLUMNS = sql`
  a.id, a.key, a.publisher_club_id, a.publisher_name, a.status, a.trigger_key, a.review_note,
  a.listed_at::text AS listed_at,
  a.imported_at IS NOT NULL AND a.import_reviewed_at IS NULL AS needs_review, v.id AS version_id, v.version, v.manifest`;
const LATEST = sql`
  JOIN LATERAL (SELECT id, version, manifest FROM public.applet_versions
                WHERE applet_id = a.id ORDER BY id DESC LIMIT 1) v ON true`;

/** The catalogue: official and approved applets, by ID (applets_listed_idx). */
export async function listedApplets(
  tx: Tx,
  input: { cursor: string | null; limit: number },
): Promise<AppletRow[]> {
  const { rows } = await tx.execute<AppletDb>(sql`
    SELECT ${APPLET_COLUMNS} FROM public.applets a ${LATEST}
    WHERE a.status = 'approved' AND (${input.cursor}::uuid IS NULL OR a.id > ${input.cursor}::uuid)
    ORDER BY a.id LIMIT ${input.limit}`);
  return rows.map(appletRow);
}

/** A club's own applets (applets_publisher_idx). */
export async function clubApplets(tx: Tx, clubId: string): Promise<AppletRow[]> {
  const { rows } = await tx.execute<AppletDb>(sql`
    SELECT ${APPLET_COLUMNS} FROM public.applets a ${LATEST}
    WHERE a.publisher_club_id = ${clubId}::uuid ORDER BY a.id`);
  return rows.map(appletRow);
}

/** Applets offered to the catalogue, oldest first (applets_submitted_idx). */
export async function submittedApplets(tx: Tx): Promise<AppletRow[]> {
  const { rows } = await tx.execute<AppletDb>(sql`
    SELECT ${APPLET_COLUMNS} FROM public.applets a ${LATEST}
    WHERE a.status = 'submitted' ORDER BY a.updated_at, a.id LIMIT 200`);
  return rows.map(appletRow);
}

/** Every applet clubs can have, also blocked ones, by ID, for the operators (P3.26). */
export async function catalogueApplets(
  tx: Tx,
  input: { cursor: string | null; limit: number },
): Promise<AppletRow[]> {
  const { rows } = await tx.execute<AppletDb>(sql`
    SELECT ${APPLET_COLUMNS} FROM public.applets a ${LATEST}
    WHERE a.status IN ('approved', 'blocked')
      AND (${input.cursor}::uuid IS NULL OR a.id > ${input.cursor}::uuid)
    ORDER BY a.id LIMIT ${input.limit}`);
  return rows.map(appletRow);
}

export async function countSubmittedApplets(tx: Tx): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(
    sql`SELECT count(*)::int AS n FROM public.applets WHERE status = 'submitted'`,
  );
  return rows[0]!.n;
}

export async function findApplet(tx: Tx, id: string, forUpdate = false): Promise<AppletRow | null> {
  const { rows } = await tx.execute<AppletDb>(sql`
    SELECT ${APPLET_COLUMNS} FROM public.applets a ${LATEST}
    WHERE a.id = ${id}::uuid ${forUpdate ? sql`FOR UPDATE OF a` : sql``}`);
  return rows[0] ? appletRow(rows[0]) : null;
}

export async function findAppletByKey(tx: Tx, key: string): Promise<AppletRow | null> {
  const { rows } = await tx.execute<AppletDb>(sql`
    SELECT ${APPLET_COLUMNS} FROM public.applets a ${LATEST} WHERE a.key = ${key}`);
  return rows[0] ? appletRow(rows[0]) : null;
}

export interface VersionRow {
  id: string;
  appletId: string;
  version: string;
  manifest: unknown;
  checksum: string;
  createdAt: Date;
}

export async function versions(tx: Tx, appletId: string): Promise<VersionRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    applet_id: string;
    version: string;
    manifest: unknown;
    checksum: string;
    created_at: string;
  }>(sql`
    SELECT id, applet_id, version, manifest, checksum, created_at::text AS created_at
    FROM public.applet_versions WHERE applet_id = ${appletId}::uuid ORDER BY id DESC LIMIT 50`);
  return rows.map((r) => ({
    id: r.id,
    appletId: r.applet_id,
    version: r.version,
    manifest: r.manifest,
    checksum: r.checksum,
    createdAt: new Date(r.created_at),
  }));
}

export async function findVersion(tx: Tx, id: string): Promise<VersionRow | null> {
  const { rows } = await tx.execute<{
    id: string;
    applet_id: string;
    version: string;
    manifest: unknown;
    checksum: string;
    created_at: string;
  }>(sql`
    SELECT id, applet_id, version, manifest, checksum, created_at::text AS created_at
    FROM public.applet_versions WHERE id = ${id}::uuid`);
  const r = rows[0];
  return r
    ? {
        id: r.id,
        appletId: r.applet_id,
        version: r.version,
        manifest: r.manifest,
        checksum: r.checksum,
        createdAt: new Date(r.created_at),
      }
    : null;
}

export async function insertApplet(
  tx: Tx,
  input: {
    key: string;
    publisherClubId: string | null;
    status: AppletStatus;
    triggerKey: string;
    by: string | null;
    imported?: boolean;
  },
): Promise<string> {
  const listed = input.status === "approved" || input.status === "blocked";
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.applets (key, publisher_club_id, status, trigger_key, listed_at,
      created_by_person_id, imported_at)
    VALUES (${input.key}, ${input.publisherClubId}, ${input.status}, ${input.triggerKey},
      ${listed ? sql`now()` : sql`NULL`}, ${input.by}, ${input.imported ? sql`now()` : sql`NULL`})
    RETURNING id`);
  return rows[0]!.id;
}

export async function insertVersion(
  tx: Tx,
  input: {
    appletId: string;
    version: string;
    manifest: unknown;
    checksum: string;
    by: string | null;
  },
): Promise<string> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.applet_versions (applet_id, version, manifest, checksum, created_by_person_id)
    VALUES (${input.appletId}::uuid, ${input.version}, ${JSON.stringify(input.manifest)}::jsonb,
      ${input.checksum}, ${input.by})
    RETURNING id`);
  return rows[0]!.id;
}

export async function updateApplet(
  tx: Tx,
  id: string,
  changes: {
    status?: AppletStatus;
    triggerKey?: string;
    reviewNote?: string | null;
    publisherName?: string | null;
    listed?: boolean;
  },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.applets SET
      status = coalesce(${changes.status ?? null}, status),
      trigger_key = coalesce(${changes.triggerKey ?? null}, trigger_key),
      review_note = CASE WHEN ${changes.reviewNote !== undefined} THEN ${changes.reviewNote ?? null}
        ELSE review_note END,
      publisher_name = CASE WHEN ${changes.publisherName !== undefined}
        THEN ${changes.publisherName ?? null} ELSE publisher_name END,
      listed_at = CASE WHEN ${changes.listed === true} THEN coalesce(listed_at, now()) ELSE listed_at END
    WHERE id = ${id}::uuid`);
}

/** An imported applet read and approved in the club: it can be installed (P3.10). */
export async function approveImport(tx: Tx, id: string, by: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.applets SET import_reviewed_at = now(), import_reviewed_by_person_id = ${by}::uuid
    WHERE id = ${id}::uuid AND import_reviewed_at IS NULL`);
}

export async function reviewVersion(
  tx: Tx,
  input: { versionId: string; by: string; note: string | null },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.applet_versions SET reviewed_by_person_id = ${input.by}::uuid,
      reviewed_at = now(), review_note = ${input.note}
    WHERE id = ${input.versionId}::uuid`);
}

/** The club's name (an operator listing it in the catalogue). */
export async function clubName(tx: Tx, clubId: string): Promise<string | null> {
  const { rows } = await tx.execute<{ name: string }>(sql`
    SELECT name FROM public.clubs WHERE id = ${clubId}::uuid`);
  return rows[0]?.name ?? null;
}

// --- Installations -----------------------------------------------------------

export interface InstallationRow {
  id: string;
  clubId: string;
  /** Only for this group and what is below it (P3.10). */
  group: { id: string; name: string } | null;
  appletId: string;
  appletKey: string;
  appletStatus: AppletStatus;
  official: boolean;
  needsReview: boolean;
  versionId: string;
  version: string;
  manifest: unknown;
  latestVersionId: string;
  latestVersion: string;
  triggerKey: string;
  name: string;
  parameters: AutomationParameterValues;
  enabled: boolean;
  runAsPersonId: string;
  pausedReason: string | null;
  failures: number;
  lastRunAt: Date | null;
  updatedAt: Date;
}

type InstallationDb = {
  id: string;
  club_id: string;
  group_id: string | null;
  group_name: string | null;
  applet_id: string;
  applet_key: string;
  applet_status: AppletStatus;
  official: boolean;
  needs_review: boolean;
  version_id: string;
  version: string;
  manifest: unknown;
  latest_version_id: string;
  latest_version: string;
  trigger_key: string;
  name: string;
  parameters: AutomationParameterValues;
  enabled: boolean;
  run_as_person_id: string;
  paused_reason: string | null;
  failures: number;
  last_run_at: string | null;
  updated_at: string;
};

const installationRow = (r: InstallationDb): InstallationRow => ({
  id: r.id,
  clubId: r.club_id,
  group: r.group_id ? { id: r.group_id, name: r.group_name ?? "" } : null,
  appletId: r.applet_id,
  appletKey: r.applet_key,
  appletStatus: r.applet_status,
  official: r.official,
  needsReview: r.needs_review,
  versionId: r.version_id,
  version: r.version,
  manifest: r.manifest,
  latestVersionId: r.latest_version_id,
  latestVersion: r.latest_version,
  triggerKey: r.trigger_key,
  name: r.name,
  parameters: r.parameters,
  enabled: r.enabled,
  runAsPersonId: r.run_as_person_id,
  pausedReason: r.paused_reason,
  failures: r.failures,
  lastRunAt: r.last_run_at ? new Date(r.last_run_at) : null,
  updatedAt: new Date(r.updated_at),
});

const INSTALLATION_SELECT = sql`
  SELECT i.id, i.club_id, i.group_id, g.name AS group_name, a.id AS applet_id, a.key AS applet_key, a.status AS applet_status,
    a.publisher_club_id IS NULL AS official,
    a.imported_at IS NOT NULL AND a.import_reviewed_at IS NULL AS needs_review, v.id AS version_id, v.version, v.manifest,
    latest.id AS latest_version_id, latest.version AS latest_version, i.trigger_key, i.name,
    i.parameters, i.enabled, i.run_as_person_id, i.paused_reason, i.failures,
    i.last_run_at::text AS last_run_at, i.updated_at::text AS updated_at
  FROM public.automation_installations i
  JOIN public.applet_versions v ON v.id = i.applet_version_id
  JOIN public.applets a ON a.id = v.applet_id
  LEFT JOIN public.groups g ON g.id = i.group_id
  JOIN LATERAL (SELECT id, version FROM public.applet_versions
                WHERE applet_id = a.id ORDER BY id DESC LIMIT 1) latest ON true`;

/**
 * A club's installations, its groups' among them (automation_installations_club_id_unique),
 * or one group's (automation_installations_group_idx).
 */
export async function installations(
  tx: Tx,
  clubId: string,
  groupId: string | null = null,
): Promise<InstallationRow[]> {
  const { rows } = await tx.execute<InstallationDb>(sql`
    ${INSTALLATION_SELECT} WHERE i.club_id = ${clubId}::uuid
      ${groupId ? sql`AND i.group_id = ${groupId}::uuid` : sql``}
    ORDER BY i.id LIMIT 500`);
  return rows.map(installationRow);
}

export async function findInstallation(
  tx: Tx,
  clubId: string,
  id: string,
  forUpdate = false,
): Promise<InstallationRow | null> {
  const { rows } = await tx.execute<InstallationDb>(sql`
    ${INSTALLATION_SELECT} WHERE i.club_id = ${clubId}::uuid AND i.id = ${id}::uuid
    ${forUpdate ? sql`FOR UPDATE OF i` : sql``}`);
  return rows[0] ? installationRow(rows[0]) : null;
}

/** The club's own installations, or one group's (each has its limit). */
export async function countInstallations(
  tx: Tx,
  clubId: string,
  groupId: string | null,
): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.automation_installations
    WHERE club_id = ${clubId}::uuid
      AND ${groupId ? sql`group_id = ${groupId}::uuid` : sql`group_id IS NULL`}`);
  return rows[0]?.n ?? 0;
}

/** The groups of `ids` that are the group or below it (group_ancestors). */
export async function groupsWithin(
  tx: Tx,
  clubId: string,
  groupId: string,
  ids: readonly string[],
): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT group_id AS id FROM public.group_ancestors
    WHERE club_id = ${clubId}::uuid AND ancestor_id = ${groupId}::uuid
      AND group_id = ANY (${uuids(ids)}::uuid[])`);
  return new Set(rows.map((r) => r.id));
}

/** Whether the person is in the group or below it, or is a guardian of someone who is. */
export async function reachedByGroup(
  tx: Tx,
  clubId: string,
  groupId: string,
  personId: string,
): Promise<boolean> {
  const { rows } = await tx.execute<{ ok: boolean }>(sql`
    SELECT EXISTS (
      SELECT 1 FROM public.group_memberships gm
      JOIN public.group_ancestors ga ON ga.group_id = gm.group_id AND ga.ancestor_id = ${groupId}::uuid
      WHERE gm.club_id = ${clubId}::uuid AND gm.valid_to IS NULL
        AND gm.person_id IN (SELECT ${personId}::uuid
          UNION ALL SELECT g.ward_person_id FROM public.guardianships g
          WHERE g.guardian_person_id = ${personId}::uuid AND g.status = 'active'
            AND g.valid_to IS NULL)) AS ok`);
  return rows[0]?.ok === true;
}

export async function insertInstallation(
  tx: Tx,
  input: {
    clubId: string;
    versionId: string;
    triggerKey: string;
    name: string;
    parameters: AutomationParameterValues;
    enabled: boolean;
    runAs: string;
    groupId: string | null;
  },
): Promise<string> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.automation_installations (club_id, applet_version_id, trigger_key, name,
      parameters, enabled, run_as_person_id, group_id)
    VALUES (${input.clubId}::uuid, ${input.versionId}::uuid, ${input.triggerKey}, ${input.name},
      ${JSON.stringify(input.parameters)}::jsonb, ${input.enabled}, ${input.runAs}::uuid,
      ${input.groupId}::uuid)
    RETURNING id`);
  return rows[0]!.id;
}

export async function updateInstallation(
  tx: Tx,
  id: string,
  changes: {
    versionId?: string;
    triggerKey?: string;
    name?: string;
    parameters?: AutomationParameterValues;
    enabled?: boolean;
    runAs?: string;
    pausedReason?: string | null;
    failures?: number;
  },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.automation_installations SET
      applet_version_id = coalesce(${changes.versionId ?? null}::uuid, applet_version_id),
      trigger_key = coalesce(${changes.triggerKey ?? null}, trigger_key),
      name = coalesce(${changes.name ?? null}, name),
      parameters = coalesce(${changes.parameters ? JSON.stringify(changes.parameters) : null}::jsonb,
        parameters),
      enabled = coalesce(${changes.enabled ?? null}::boolean, enabled),
      run_as_person_id = coalesce(${changes.runAs ?? null}::uuid, run_as_person_id),
      paused_reason = CASE WHEN ${changes.pausedReason !== undefined}
        THEN ${changes.pausedReason ?? null} ELSE paused_reason END,
      failures = coalesce(${changes.failures ?? null}::int, failures)
    WHERE id = ${id}::uuid`);
}

export async function deleteInstallation(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`DELETE FROM public.automation_installations WHERE id = ${id}::uuid`);
}

/** Installations of an applet in every club (blocking pauses them; the system's transaction). */
export async function installationsOfApplet(
  tx: Tx,
  appletId: string,
): Promise<{ id: string; clubId: string }[]> {
  const { rows } = await tx.execute<{ id: string; club_id: string }>(sql`
    SELECT i.id, i.club_id FROM public.automation_installations i
    JOIN public.applet_versions v ON v.id = i.applet_version_id
    WHERE v.applet_id = ${appletId}::uuid AND i.enabled`);
  return rows.map((r) => ({ id: r.id, clubId: r.club_id }));
}

// --- Runs --------------------------------------------------------------------

export interface RunRow {
  id: string;
  clubId: string;
  installationId: string;
  occurrenceKey: string;
  subjectType: string;
  subjectId: string | null;
  subjectPersonId: string | null;
  context: Record<string, string | number>;
  status: AutomationRunStatus;
  reasonCode: string | null;
  step: number;
  recipients: number | null;
  nextStepAt: Date | null;
  confirmedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

type RunDb = {
  id: string;
  club_id: string;
  installation_id: string;
  occurrence_key: string;
  subject_type: string;
  subject_id: string | null;
  subject_person_id: string | null;
  context: Record<string, string | number>;
  status: AutomationRunStatus;
  reason_code: string | null;
  step: number;
  recipients: number | null;
  next_step_at: string | null;
  confirmed_by_person_id: string | null;
  created_at: string;
  updated_at: string;
};

const runRow = (r: RunDb): RunRow => ({
  id: r.id,
  clubId: r.club_id,
  installationId: r.installation_id,
  occurrenceKey: r.occurrence_key,
  subjectType: r.subject_type,
  subjectId: r.subject_id,
  subjectPersonId: r.subject_person_id,
  context: r.context,
  status: r.status,
  reasonCode: r.reason_code,
  step: r.step,
  recipients: r.recipients,
  nextStepAt: r.next_step_at ? new Date(r.next_step_at) : null,
  confirmedBy: r.confirmed_by_person_id,
  createdAt: new Date(r.created_at),
  updatedAt: new Date(r.updated_at),
});

const RUN_SELECT = sql`
  SELECT id, club_id, installation_id, occurrence_key, subject_type, subject_id,
    subject_person_id, context, status, reason_code, step, recipients,
    next_step_at::text AS next_step_at, confirmed_by_person_id, created_at::text AS created_at,
    updated_at::text AS updated_at
  FROM public.automation_runs`;

/** An installation's run log, newest first (automation_runs_log_idx). */
export async function runs(
  tx: Tx,
  input: { installationId: string; cursor: string | null; limit: number },
): Promise<RunRow[]> {
  const { rows } = await tx.execute<RunDb>(sql`
    ${RUN_SELECT} WHERE installation_id = ${input.installationId}::uuid
      AND (${input.cursor}::uuid IS NULL OR id < ${input.cursor}::uuid)
    ORDER BY id DESC LIMIT ${input.limit}`);
  return rows.map(runRow);
}

export async function findRun(tx: Tx, id: string, forUpdate = false): Promise<RunRow | null> {
  const { rows } = await tx.execute<RunDb>(sql`
    ${RUN_SELECT} WHERE id = ${id}::uuid ${forUpdate ? sql`FOR UPDATE` : sql``}`);
  return rows[0] ? runRow(rows[0]) : null;
}

/** A finished run (a test send: "Testa" sends to the editor only). */
export async function insertDoneRun(
  tx: Tx,
  input: { clubId: string; installationId: string; key: string; personId: string },
): Promise<string> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.automation_runs (club_id, installation_id, occurrence_key, subject_type,
      subject_id, subject_person_id, status, reason_code)
    VALUES (${input.clubId}::uuid, ${input.installationId}::uuid, ${input.key}, 'person',
      ${input.personId}::uuid, ${input.personId}::uuid, 'done', 'test')
    RETURNING id`);
  return rows[0]!.id;
}

/** Runs whose next step is due, across clubs (automation_runs_due_idx; the system). */
export async function dueRuns(
  tx: Tx,
  now: Date,
  limit: number,
): Promise<{ id: string; clubId: string }[]> {
  const { rows } = await tx.execute<{ id: string; club_id: string }>(sql`
    SELECT id, club_id FROM public.automation_runs
    WHERE status = 'scheduled' AND next_step_at <= ${now.toISOString()}::timestamptz
    ORDER BY next_step_at, id LIMIT ${limit}`);
  return rows.map((r) => ({ id: r.id, clubId: r.club_id }));
}

export async function updateRun(
  tx: Tx,
  id: string,
  changes: {
    status: AutomationRunStatus;
    reasonCode?: string | null;
    step?: number;
    recipients?: number | null;
    nextStepAt?: Date | null;
    confirmedBy?: string;
  },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.automation_runs SET
      status = ${changes.status},
      reason_code = CASE WHEN ${changes.reasonCode !== undefined} THEN ${changes.reasonCode ?? null}
        ELSE reason_code END,
      step = coalesce(${changes.step ?? null}::int, step),
      recipients = CASE WHEN ${changes.recipients !== undefined}
        THEN ${changes.recipients ?? null}::int ELSE recipients END,
      next_step_at = CASE WHEN ${changes.nextStepAt !== undefined}
        THEN ${changes.nextStepAt?.toISOString() ?? null}::timestamptz ELSE next_step_at END,
      confirmed_by_person_id = coalesce(${changes.confirmedBy ?? null}::uuid, confirmed_by_person_id)
    WHERE id = ${id}::uuid`);
}

/** The installation's run is finished: its failures start over, its last run is now. */
export async function ranInstallation(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.automation_installations SET failures = 0, last_run_at = now()
    WHERE id = ${id}::uuid`);
}

/** One more failure in a row; returns the count. */
export async function failedInstallation(tx: Tx, id: string): Promise<number> {
  const { rows } = await tx.execute<{ failures: number }>(sql`
    UPDATE public.automation_installations SET failures = failures + 1, last_run_at = now()
    WHERE id = ${id}::uuid RETURNING failures`);
  return rows[0]?.failures ?? 0;
}

// --- Messages ----------------------------------------------------------------

export async function insertMessage(
  tx: Tx,
  input: {
    clubId: string;
    runId: string;
    step: number;
    kind: "subject" | "notice";
    welcome: boolean;
    title: unknown;
    body: unknown;
    values: unknown;
    documentIds: readonly string[];
    roleId: string | null;
    groupId: string | null;
    aboutPersonId: string | null;
  },
): Promise<string> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.automation_messages (club_id, run_id, step, kind, welcome, title, body,
      "values", document_ids, role_id, group_id, about_person_id)
    VALUES (${input.clubId}::uuid, ${input.runId}::uuid, ${input.step}, ${input.kind},
      ${input.welcome}, ${JSON.stringify(input.title)}::jsonb, ${JSON.stringify(input.body)}::jsonb,
      ${JSON.stringify(input.values)}::jsonb, ${uuids(input.documentIds)}::uuid[], ${input.roleId},
      ${input.groupId}, ${input.aboutPersonId})
    ON CONFLICT (run_id, step) DO UPDATE SET updated_at = now()
    RETURNING id`);
  return rows[0]!.id;
}

export interface MessageRow {
  id: string;
  clubId: string;
  clubName: string;
  clubLocale: string;
  timeZone: string;
  title: Record<string, string>;
  body: Record<string, string>;
  values: { vars?: Record<string, unknown>; titles?: Record<string, string> };
  documentIds: string[];
  aboutPersonId: string | null;
  createdAt: Date;
}

/**
 * A message the reader was sent: their notice for it (its dedupe key,
 * notifications_dedupe_unique) proves it.
 */
export async function findReadableMessage(
  tx: Tx,
  input: { id: string; reader: string },
): Promise<MessageRow | null> {
  const { rows } = await tx.execute<{
    id: string;
    club_id: string;
    club_name: string;
    club_locale: string;
    time_zone: string;
    title: Record<string, string>;
    body: Record<string, string>;
    values: MessageRow["values"];
    document_ids: string[];
    about_person_id: string | null;
    created_at: string;
  }>(sql`
    SELECT m.id, m.club_id, c.name AS club_name, c.default_locale AS club_locale, c.time_zone,
      m.title, m.body, m."values", m.document_ids, m.about_person_id,
      m.created_at::text AS created_at
    FROM public.automation_messages m
    JOIN public.clubs c ON c.id = m.club_id
    WHERE m.id = ${input.id}::uuid AND EXISTS (
      SELECT 1 FROM public.notifications n
      WHERE n.recipient_person_id = ${input.reader}::uuid
        AND n.dedupe_key = ${`automation.message:${input.id}`})`);
  const r = rows[0];
  return r
    ? {
        id: r.id,
        clubId: r.club_id,
        clubName: r.club_name,
        clubLocale: r.club_locale,
        timeZone: r.time_zone,
        title: r.title,
        body: r.body,
        values: r.values,
        documentIds: r.document_ids,
        aboutPersonId: r.about_person_id,
        createdAt: new Date(r.created_at),
      }
    : null;
}

// --- Facts for runs ----------------------------------------------------------

export interface ClubFacts {
  name: string;
  locale: string;
  timeZone: string;
}

export async function clubFacts(tx: Tx, clubId: string): Promise<ClubFacts | null> {
  const { rows } = await tx.execute<{ name: string; locale: string; time_zone: string }>(sql`
    SELECT name, default_locale AS locale, time_zone FROM public.clubs WHERE id = ${clubId}::uuid`);
  const r = rows[0];
  return r ? { name: r.name, locale: r.locale, timeZone: r.time_zone } : null;
}

/** Names of a group, an event, an activity and a document (variables; not personal data). */
export async function subjectNames(
  tx: Tx,
  ids: { groupId?: string; eventId?: string; activityId?: string; documentId?: string },
): Promise<{ group?: string; event?: string; activity?: string; document?: string }> {
  const { rows } = await tx.execute<{
    grp: string | null;
    event: string | null;
    activity: string | null;
    document: string | null;
  }>(sql`
    SELECT
      (SELECT name FROM public.groups WHERE id = ${ids.groupId ?? null}::uuid) AS grp,
      (SELECT title FROM public.events WHERE id = ${ids.eventId ?? null}::uuid) AS event,
      (SELECT title FROM public.activities WHERE id = ${ids.activityId ?? null}::uuid) AS activity,
      (SELECT name FROM public.documents WHERE id = ${ids.documentId ?? null}::uuid
         AND deleted_at IS NULL) AS document`);
  const r = rows[0];
  return {
    ...(r?.grp ? { group: r.grp } : {}),
    ...(r?.event ? { event: r.event } : {}),
    ...(r?.activity ? { activity: r.activity } : {}),
    ...(r?.document ? { document: r.document } : {}),
  };
}

export async function role(
  tx: Tx,
  roleId: string,
): Promise<{
  names: Record<string, string> | null;
  templateKey: string | null;
  scope: string;
} | null> {
  const { rows } = await tx.execute<{
    names: Record<string, string> | null;
    template_key: string | null;
    scope: string;
  }>(sql`
    SELECT names, template_key, scope FROM public.roles
    WHERE id = ${roleId}::uuid AND archived_at IS NULL`);
  const r = rows[0];
  return r ? { names: r.names, templateKey: r.template_key, scope: r.scope } : null;
}

/** The subject person's facts for conditions and the rails. */
export async function personFacts(
  tx: Tx,
  input: { clubId: string; personId: string; today: string },
): Promise<{
  age: number | null;
  protected: boolean;
  groupIds: string[];
  roleIds: string[];
} | null> {
  const { rows } = await tx.execute<{
    age: number | null;
    protected: boolean;
    group_ids: string[];
    role_ids: string[];
  }>(sql`
    SELECT extract(year FROM age(${input.today}::date, p.birth_date))::int AS age,
      (p.protected_identity OR coalesce((SELECT cp.protected_identity_club FROM public.club_profiles cp
        WHERE cp.club_id = ${input.clubId}::uuid AND cp.person_id = p.id), false)) AS protected,
      coalesce((SELECT array_agg(DISTINCT gm.group_id) FROM public.group_memberships gm
        WHERE gm.person_id = p.id AND gm.club_id = ${input.clubId}::uuid
          AND gm.valid_to IS NULL), '{}') AS group_ids,
      coalesce((SELECT array_agg(DISTINCT r.role_id) FROM public.club_role_assignments r
        WHERE r.person_id = p.id AND r.club_id = ${input.clubId}::uuid
          AND r.valid_to IS NULL), '{}') AS role_ids
    FROM public.people p WHERE p.id = ${input.personId}::uuid`);
  const r = rows[0];
  return r
    ? { age: r.age, protected: r.protected, groupIds: r.group_ids, roleIds: r.role_ids }
    : null;
}

/** The subject and their guardians who receive messages (ADR 0039/0047). */
export async function subjectRecipients(tx: Tx, personId: string): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT 1 + (SELECT count(*)::int FROM public.guardianships g
      WHERE g.ward_person_id = ${personId}::uuid AND g.status = 'active' AND g.valid_to IS NULL
        AND g.rights @> '{receive_messages}'::text[]) AS n`);
  return rows[0]?.n ?? 1;
}

export async function roleHolders(tx: Tx, clubId: string, roleId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    SELECT DISTINCT person_id FROM public.club_role_assignments
    WHERE club_id = ${clubId}::uuid AND role_id = ${roleId}::uuid AND valid_to IS NULL`);
  return rows.map((r) => r.person_id);
}

export async function groupOwners(tx: Tx, groupId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    SELECT DISTINCT person_id FROM public.group_owners
    WHERE group_id = ${groupId}::uuid AND valid_to IS NULL`);
  return rows.map((r) => r.person_id);
}

/** People an announcement to the club or a group reaches (an estimate for the confirmation rail). */
export async function audienceSize(
  tx: Tx,
  clubId: string,
  groupId: string | null,
): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(
    groupId
      ? sql`SELECT count(DISTINCT person_id)::int AS n FROM public.group_memberships
          WHERE group_id = ${groupId}::uuid AND valid_to IS NULL`
      : sql`SELECT count(*)::int AS n FROM public.club_memberships
          WHERE club_id = ${clubId}::uuid AND valid_to IS NULL AND status = 'active'`,
  );
  return rows[0]?.n ?? 0;
}

/** Documents of the club that are not deleted (attachments). */
export async function documents(
  tx: Tx,
  ids: readonly string[],
): Promise<{ id: string; name: string }[]> {
  if (ids.length === 0) return [];
  const { rows } = await tx.execute<{ id: string; name: string }>(sql`
    SELECT id, name FROM public.documents
    WHERE id = ANY (${uuids(ids)}::uuid[]) AND deleted_at IS NULL ORDER BY name, id`);
  return rows;
}
