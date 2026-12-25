// SPDX-License-Identifier: AGPL-3.0-only
// Club budgets (P3.10): the module's tables, in the caller's tenant
// transaction. Amounts in minor units (bigint columns, read as numbers).

import { sql, type Tx } from "@laganda/db";
import type {
  AdoptionBody,
  BudgetKind,
  BudgetMethod,
  BudgetMode,
  BudgetOutcomeFrom,
  BudgetPaperContent,
  BudgetPaperKind,
  BudgetSource,
  BudgetVersionStatus,
  GroupKind,
} from "@laganda/shared";

const uuids = (ids: readonly string[]) => `{${ids.join(",")}}`;

// --- The club --------------------------------------------------------------------------------

export interface ClubFacts {
  timeZone: string;
  country: string;
  currency: string;
  locale: string;
}

export async function clubFacts(tx: Tx): Promise<ClubFacts> {
  const { rows } = await tx.execute<{
    time_zone: string;
    country: string;
    currency: string;
    locale: string;
  }>(sql`
    SELECT time_zone, country, currency, default_locale AS locale
    FROM public.clubs WHERE id = app.current_club_id()`);
  const r = rows[0]!;
  return { timeZone: r.time_zone, country: r.country, currency: r.currency, locale: r.locale };
}

/** Seasons that end on or after a day, the first first. */
export async function seasonsFrom(
  tx: Tx,
  day: string,
): Promise<{ startsOn: string; endsOn: string }[]> {
  const { rows } = await tx.execute<{ starts_on: string; ends_on: string }>(sql`
    SELECT starts_on::text, ends_on::text FROM public.seasons
    WHERE club_id = app.current_club_id() AND ends_on >= ${day}::date
    ORDER BY starts_on, id LIMIT 10`);
  return rows.map((r) => ({ startsOn: r.starts_on, endsOn: r.ends_on }));
}

export interface GroupNode {
  id: string;
  parentId: string | null;
  name: string;
  kind: GroupKind;
  archived: boolean;
}

/** The groups a group reaches (itself and below, or a collection's), or all of the club's. */
export async function groups(tx: Tx, root: string | null): Promise<GroupNode[]> {
  const { rows } = await tx.execute<{
    id: string;
    parent_group_id: string | null;
    name: string;
    kind: GroupKind;
    archived: boolean;
  }>(sql`
    SELECT g.id, g.parent_group_id, g.name, g.kind, g.archived_at IS NOT NULL AS archived
    FROM public.groups g
    WHERE g.club_id = app.current_club_id() AND g.kind <> 'collection'
      ${root ? sql`AND g.id IN (SELECT r.group_id FROM app.reached_groups(${root}::uuid) r)` : sql``}
    ORDER BY g.name, g.id`);
  return rows.map((r) => ({
    id: r.id,
    parentId: r.parent_group_id,
    name: r.name,
    kind: r.kind,
    archived: r.archived,
  }));
}

export async function groupsByIds(tx: Tx, ids: readonly string[]): Promise<Map<string, GroupNode>> {
  if (ids.length === 0) return new Map();
  const { rows } = await tx.execute<{
    id: string;
    parent_group_id: string | null;
    name: string;
    kind: GroupKind;
    archived: boolean;
  }>(sql`
    SELECT g.id, g.parent_group_id, g.name, g.kind, g.archived_at IS NOT NULL AS archived
    FROM public.groups g
    WHERE g.club_id = app.current_club_id() AND g.id = ANY (${uuids(ids)}::uuid[])`);
  return new Map(
    rows.map((r) => [
      r.id,
      { id: r.id, parentId: r.parent_group_id, name: r.name, kind: r.kind, archived: r.archived },
    ]),
  );
}

/** The club's roles that read or manage its budgets (the default folder's audience). */
export async function budgetRoles(tx: Tx): Promise<string[]> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT DISTINCT r.id FROM public.roles r
    JOIN public.role_permissions p ON p.role_id = r.id
    WHERE r.club_id = app.current_club_id() AND r.archived_at IS NULL AND r.scope = 'club'
      AND p.permission IN ('club.budget.read', 'club.budget.manage')
    ORDER BY r.id`);
  return rows.map((r) => r.id);
}

// --- Settings and categories -------------------------------------------------------------------

export interface SettingsRow {
  adoptingBody: AdoptionBody;
  papersFolderId: string | null;
}

export async function settings(tx: Tx): Promise<SettingsRow | null> {
  const { rows } = await tx.execute<{
    adopting_body: AdoptionBody;
    papers_folder_id: string | null;
  }>(sql`
    SELECT s.adopting_body, f.id AS papers_folder_id FROM public.budget_settings s
    LEFT JOIN public.document_folders f ON f.id = s.papers_folder_id AND f.deleted_at IS NULL
    WHERE s.club_id = app.current_club_id()`);
  const r = rows[0];
  return r ? { adoptingBody: r.adopting_body, papersFolderId: r.papers_folder_id } : null;
}

export async function saveSettings(tx: Tx, body: AdoptionBody): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.budget_settings (club_id, adopting_body)
    VALUES (app.current_club_id(), ${body})
    ON CONFLICT (club_id) DO UPDATE SET adopting_body = EXCLUDED.adopting_body`);
}

export async function savePapersFolder(
  tx: Tx,
  body: AdoptionBody,
  folderId: string,
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.budget_settings (club_id, adopting_body, papers_folder_id)
    VALUES (app.current_club_id(), ${body}, ${folderId})
    ON CONFLICT (club_id) DO UPDATE SET papers_folder_id = EXCLUDED.papers_folder_id`);
}

/** The club's categories change one at a time (each source and account in one of them). */
export async function lockCategories(tx: Tx): Promise<void> {
  await tx.execute(sql`
    SELECT pg_advisory_xact_lock(hashtextextended('budget_categories:' || app.current_club_id()::text, 0))`);
}

export interface CategoryRow {
  id: string;
  kind: BudgetKind;
  names: { sv: string; en: string; nb: string };
  sources: BudgetSource[];
  accountNumbers: string[];
  active: boolean;
  sortOrder: number;
}

/** Every category, income first (a club has tens; the module keeps them under 200). */
export async function categories(tx: Tx): Promise<CategoryRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    kind: BudgetKind;
    names: CategoryRow["names"];
    sources: BudgetSource[];
    account_numbers: string[];
    active: boolean;
    sort_order: number;
  }>(sql`
    SELECT id, kind, names, sources, account_numbers, active, sort_order
    FROM public.budget_categories WHERE club_id = app.current_club_id()
    ORDER BY kind DESC, sort_order, id`);
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    names: r.names,
    sources: r.sources,
    accountNumbers: r.account_numbers,
    active: r.active,
    sortOrder: r.sort_order,
  }));
}

export async function insertCategories(
  tx: Tx,
  rows: readonly (Omit<CategoryRow, "active"> & { packKey: string | null })[],
): Promise<void> {
  if (rows.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.budget_categories
      (id, club_id, kind, names, sources, account_numbers, sort_order, pack_key)
    SELECT r.id, app.current_club_id(), r.kind, r.names, r.sources, r."accountNumbers", r."sortOrder",
      r."packKey"
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r
      (id uuid, kind text, names jsonb, sources text[], "accountNumbers" text[], "sortOrder" integer,
       "packKey" text)
    ON CONFLICT DO NOTHING`);
}

export async function updateCategory(
  tx: Tx,
  row: Pick<CategoryRow, "id" | "names" | "sources" | "accountNumbers" | "active" | "sortOrder">,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.budget_categories SET names = ${JSON.stringify(row.names)}::jsonb,
      sources = ${`{${row.sources.join(",")}}`}::text[],
      account_numbers = ${`{${row.accountNumbers.join(",")}}`}::text[],
      active = ${row.active}, sort_order = ${row.sortOrder}
    WHERE id = ${row.id}::uuid`);
}

// --- Budgets -------------------------------------------------------------------------------------

export interface VersionRef {
  id: string;
  number: number;
  status: BudgetVersionStatus;
  adoptedOn: string | null;
}

export interface BudgetRow {
  id: string;
  name: string;
  startsOn: string;
  endsOn: string;
  currency: string;
  mode: BudgetMode;
  outcomeFrom: BudgetOutcomeFrom;
  method: BudgetMethod;
  fiscalYearId: string | null;
  createdAt: Date;
  /** Latest first. */
  versions: VersionRef[];
}

type BudgetSql = {
  id: string;
  name: string;
  starts_on: string;
  ends_on: string;
  currency: string;
  mode: BudgetMode;
  outcome_from: BudgetOutcomeFrom;
  method: BudgetMethod;
  fiscal_year_id: string | null;
  created_at: string | Date;
  versions: VersionRef[];
};
const BUDGET = sql`b.id, b.name, b.starts_on::text, b.ends_on::text, b.currency, b.mode,
  b.outcome_from, b.method, b.fiscal_year_id, b.created_at,
  (SELECT coalesce(jsonb_agg(jsonb_build_object('id', v.id, 'number', v.number, 'status', v.status,
     'adoptedOn', v.adopted_on) ORDER BY v.number DESC), '[]'::jsonb)
   FROM public.budget_versions v WHERE v.budget_id = b.id) AS versions`;
const toBudget = (r: BudgetSql): BudgetRow => ({
  id: r.id,
  name: r.name,
  startsOn: r.starts_on,
  endsOn: r.ends_on,
  currency: r.currency,
  mode: r.mode,
  outcomeFrom: r.outcome_from,
  method: r.method,
  fiscalYearId: r.fiscal_year_id,
  createdAt: new Date(r.created_at),
  versions: r.versions,
});

/** Newest first, keyset by ID (budgets_club_id_unique). */
export async function budgets(
  tx: Tx,
  p: { cursor: string | null; limit: number },
): Promise<BudgetRow[]> {
  const { rows } = await tx.execute<BudgetSql>(sql`
    SELECT ${BUDGET} FROM public.budgets b
    WHERE b.club_id = app.current_club_id()
      ${p.cursor ? sql`AND b.id < ${p.cursor}::uuid` : sql``}
    ORDER BY b.id DESC LIMIT ${p.limit}`);
  return rows.map(toBudget);
}

export async function budget(tx: Tx, id: string): Promise<BudgetRow | null> {
  const { rows } = await tx.execute<BudgetSql>(sql`
    SELECT ${BUDGET} FROM public.budgets b
    WHERE b.id = ${id}::uuid AND b.club_id = app.current_club_id()`);
  return rows[0] ? toBudget(rows[0]) : null;
}

/** Holds the budget for a change of its versions (one at a time); false: not the club's. */
export async function lockBudget(tx: Tx, id: string): Promise<boolean> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT id FROM public.budgets WHERE id = ${id}::uuid AND club_id = app.current_club_id() FOR UPDATE`);
  return rows.length > 0;
}

/** The periods that have a budget and end on or after a day. */
export async function takenPeriods(tx: Tx, from: string): Promise<Set<string>> {
  const { rows } = await tx.execute<{ period: string }>(sql`
    SELECT starts_on::text || '/' || ends_on::text AS period FROM public.budgets
    WHERE club_id = app.current_club_id() AND starts_on >= ${from}::date - 550`);
  return new Set(rows.map((r) => r.period));
}

/** False: a budget for exactly this period exists. */
export async function insertBudget(
  tx: Tx,
  b: Omit<BudgetRow, "createdAt" | "versions"> & { by: string },
): Promise<boolean> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.budgets (id, club_id, name, starts_on, ends_on, currency, mode, outcome_from,
      method, fiscal_year_id, created_by_person_id)
    VALUES (${b.id}, app.current_club_id(), ${b.name}, ${b.startsOn}, ${b.endsOn}, ${b.currency},
      ${b.mode}, ${b.outcomeFrom}, ${b.method}, ${b.fiscalYearId}, ${b.by})
    ON CONFLICT (club_id, starts_on, ends_on) DO NOTHING RETURNING id`);
  return rows.length > 0;
}

/** Null: another budget has the period. */
export async function updateBudget(
  tx: Tx,
  b: Pick<BudgetRow, "id" | "name" | "startsOn" | "endsOn" | "method" | "fiscalYearId">,
): Promise<boolean> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    UPDATE public.budgets SET name = ${b.name}, starts_on = ${b.startsOn}, ends_on = ${b.endsOn},
      method = ${b.method}, fiscal_year_id = ${b.fiscalYearId}
    WHERE id = ${b.id}::uuid AND NOT EXISTS (
      SELECT 1 FROM public.budgets o WHERE o.club_id = app.current_club_id()
        AND o.starts_on = ${b.startsOn}::date AND o.ends_on = ${b.endsOn}::date
        AND o.id <> ${b.id}::uuid)
    RETURNING id`);
  return rows.length > 0;
}

export async function deleteBudget(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`DELETE FROM public.budgets WHERE id = ${id}::uuid`);
}

/** The budget whose adopted version applies: the one that covers the day, else the latest. */
export async function currentAdopted(
  tx: Tx,
  day: string,
): Promise<{ budgetId: string; versionId: string } | null> {
  const { rows } = await tx.execute<{ budget_id: string; version_id: string }>(sql`
    SELECT b.id AS budget_id, v.id AS version_id FROM public.budgets b
    JOIN public.budget_versions v ON v.budget_id = b.id AND v.status = 'adopted'
    WHERE b.club_id = app.current_club_id()
    ORDER BY (b.starts_on <= ${day}::date AND b.ends_on >= ${day}::date) DESC,
      b.starts_on <= ${day}::date DESC, b.starts_on DESC
    LIMIT 1`);
  const r = rows[0];
  return r ? { budgetId: r.budget_id, versionId: r.version_id } : null;
}

/** The latest budget before a day with an adopted version. */
export async function adoptedBefore(tx: Tx, startsOn: string): Promise<string | null> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT v.id FROM public.budgets b
    JOIN public.budget_versions v ON v.budget_id = b.id AND v.status = 'adopted'
    WHERE b.club_id = app.current_club_id() AND b.starts_on < ${startsOn}::date
    ORDER BY b.starts_on DESC, b.ends_on DESC LIMIT 1`);
  return rows[0]?.id ?? null;
}

/** The club's drafts (one per budget). */
export async function drafts(
  tx: Tx,
): Promise<
  { budgetId: string; versionId: string; name: string; startsOn: string; endsOn: string }[]
> {
  const { rows } = await tx.execute<{
    budget_id: string;
    version_id: string;
    name: string;
    starts_on: string;
    ends_on: string;
  }>(sql`
    SELECT b.id AS budget_id, v.id AS version_id, b.name, b.starts_on::text, b.ends_on::text
    FROM public.budgets b JOIN public.budget_versions v ON v.budget_id = b.id AND v.status = 'draft'
    WHERE b.club_id = app.current_club_id() ORDER BY b.starts_on DESC LIMIT 20`);
  return rows.map((r) => ({
    budgetId: r.budget_id,
    versionId: r.version_id,
    name: r.name,
    startsOn: r.starts_on,
    endsOn: r.ends_on,
  }));
}

// --- Versions --------------------------------------------------------------------------------------

export interface VersionRow extends VersionRef {
  budgetId: string;
  note: string | null;
  proposedAt: Date | null;
  proposedByPersonId: string | null;
  adoptedByBody: AdoptionBody | null;
  eventId: string | null;
  activityId: string | null;
  decisionId: string | null;
  adoptionRecordedByPersonId: string | null;
  createdByPersonId: string | null;
  createdAt: Date;
}

type VersionSql = {
  id: string;
  budget_id: string;
  number: number;
  status: BudgetVersionStatus;
  note: string | null;
  proposed_at: string | Date | null;
  proposed_by_person_id: string | null;
  adopted_by_body: AdoptionBody | null;
  adopted_on: string | null;
  event_id: string | null;
  activity_id: string | null;
  decision_id: string | null;
  adoption_recorded_by_person_id: string | null;
  created_by_person_id: string | null;
  created_at: string | Date;
};
const VERSION = sql`v.id, v.budget_id, v.number, v.status, v.note, v.proposed_at,
  v.proposed_by_person_id, v.adopted_by_body, v.adopted_on::text, v.event_id, v.activity_id,
  v.decision_id, v.adoption_recorded_by_person_id, v.created_by_person_id, v.created_at`;
const toVersion = (r: VersionSql): VersionRow => ({
  id: r.id,
  budgetId: r.budget_id,
  number: r.number,
  status: r.status,
  note: r.note,
  proposedAt: r.proposed_at ? new Date(r.proposed_at) : null,
  proposedByPersonId: r.proposed_by_person_id,
  adoptedByBody: r.adopted_by_body,
  adoptedOn: r.adopted_on,
  eventId: r.event_id,
  activityId: r.activity_id,
  decisionId: r.decision_id,
  adoptionRecordedByPersonId: r.adoption_recorded_by_person_id,
  createdByPersonId: r.created_by_person_id,
  createdAt: new Date(r.created_at),
});

/** A budget's versions, latest first (tens at most: each is adopted, or the one draft). */
export async function versions(tx: Tx, budgetId: string): Promise<VersionRow[]> {
  const { rows } = await tx.execute<VersionSql>(sql`
    SELECT ${VERSION} FROM public.budget_versions v
    WHERE v.budget_id = ${budgetId}::uuid AND v.club_id = app.current_club_id()
    ORDER BY v.number DESC`);
  return rows.map(toVersion);
}

/**
 * A version. `share`: its lines are about to change (as the table's trigger
 * locks it); `update`: the version itself is.
 */
export async function version(
  tx: Tx,
  id: string,
  lock: "none" | "share" | "update" = "none",
): Promise<VersionRow | null> {
  const { rows } = await tx.execute<VersionSql>(sql`
    SELECT ${VERSION} FROM public.budget_versions v
    WHERE v.id = ${id}::uuid AND v.club_id = app.current_club_id()
    ${lock === "share" ? sql`FOR SHARE` : lock === "update" ? sql`FOR UPDATE` : sql``}`);
  return rows[0] ? toVersion(rows[0]) : null;
}

export async function insertVersion(
  tx: Tx,
  v: { id: string; budgetId: string; number: number; note: string | null; by: string },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.budget_versions (id, club_id, budget_id, number, note, created_by_person_id)
    VALUES (${v.id}, app.current_club_id(), ${v.budgetId}, ${v.number}, ${v.note}, ${v.by})`);
}

export async function deleteVersion(tx: Tx, id: string): Promise<void> {
  await tx.execute(sql`DELETE FROM public.budget_versions WHERE id = ${id}::uuid`);
}

/** Proposes a draft; a proposal it replaces is superseded. */
export async function propose(
  tx: Tx,
  v: { id: string; budgetId: string; note: string | null; by: string },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.budget_versions SET status = 'superseded'
    WHERE budget_id = ${v.budgetId}::uuid AND status = 'proposed'`);
  await tx.execute(sql`
    UPDATE public.budget_versions SET status = 'proposed', proposed_at = now(),
      proposed_by_person_id = ${v.by}, note = coalesce(${v.note}, note)
    WHERE id = ${v.id}::uuid`);
}

/** Adopts a proposal; the version adopted before it is superseded. */
export async function adopt(
  tx: Tx,
  v: {
    id: string;
    budgetId: string;
    body: AdoptionBody;
    adoptedOn: string;
    eventId: string | null;
    activityId: string | null;
    decisionId: string | null;
    by: string;
  },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.budget_versions SET status = 'superseded'
    WHERE budget_id = ${v.budgetId}::uuid AND status = 'adopted'`);
  await tx.execute(sql`
    UPDATE public.budget_versions SET status = 'adopted', adopted_by_body = ${v.body},
      adopted_on = ${v.adoptedOn}, event_id = ${v.eventId}, activity_id = ${v.activityId},
      decision_id = ${v.decisionId}, adoption_recorded_by_person_id = ${v.by}
    WHERE id = ${v.id}::uuid`);
}

/** The first version of the budget that was ever adopted. */
export async function firstAdopted(tx: Tx, budgetId: string): Promise<VersionRef | null> {
  const { rows } = await tx.execute<{
    id: string;
    number: number;
    status: BudgetVersionStatus;
    adopted_on: string;
  }>(sql`
    SELECT id, number, status, adopted_on::text FROM public.budget_versions
    WHERE budget_id = ${budgetId}::uuid AND adopted_on IS NOT NULL ORDER BY number LIMIT 1`);
  const r = rows[0];
  return r ? { id: r.id, number: r.number, status: r.status, adoptedOn: r.adopted_on } : null;
}

// --- Lines -------------------------------------------------------------------------------------------

export interface LineRow {
  id: string;
  groupId: string | null;
  costCentreId: string | null;
  accountId: string | null;
  categoryId: string | null;
  amountMinor: number;
  months: number[] | null;
  locked: boolean;
}

type LineSql = {
  id: string;
  group_id: string | null;
  cost_centre_id: string | null;
  account_id: string | null;
  category_id: string | null;
  amount_minor: string;
  months: number[] | null;
  locked: boolean;
};
const LINE = sql`l.id, l.group_id, l.cost_centre_id, l.account_id, l.category_id,
  l.amount_minor::text, to_jsonb(l.months) AS months, l.locked`;
const toLine = (r: LineSql): LineRow => ({
  id: r.id,
  groupId: r.group_id,
  costCentreId: r.cost_centre_id,
  accountId: r.account_id,
  categoryId: r.category_id,
  amountMinor: Number(r.amount_minor),
  months: r.months,
  locked: r.locked,
});

/** Keyset by ID. */
export async function linesPage(
  tx: Tx,
  versionId: string,
  p: { cursor: string | null; limit: number },
): Promise<LineRow[]> {
  const { rows } = await tx.execute<LineSql>(sql`
    SELECT ${LINE} FROM public.budget_lines l
    WHERE l.version_id = ${versionId}::uuid AND l.club_id = app.current_club_id()
      ${p.cursor ? sql`AND l.id > ${p.cursor}::uuid` : sql``}
    ORDER BY l.id LIMIT ${p.limit}`);
  return rows.map(toLine);
}

/** A version's lines of some groups or cost centres, or all of them (budget_lines_unique). */
export async function lines(
  tx: Tx,
  versionId: string,
  scope: { groupIds?: readonly string[] | null; centreIds?: readonly string[] | null } = {},
): Promise<LineRow[]> {
  const { rows } = await tx.execute<LineSql>(sql`
    SELECT ${LINE} FROM public.budget_lines l
    WHERE l.version_id = ${versionId}::uuid AND l.club_id = app.current_club_id()
      ${scope.groupIds ? sql`AND l.group_id = ANY (${uuids(scope.groupIds)}::uuid[])` : sql``}
      ${scope.centreIds ? sql`AND l.cost_centre_id = ANY (${uuids(scope.centreIds)}::uuid[])` : sql``}
    ORDER BY l.id`);
  return rows.map(toLine);
}

export async function countLines(tx: Tx, versionId: string): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM public.budget_lines WHERE version_id = ${versionId}::uuid`);
  return rows[0]?.n ?? 0;
}

/** The groups among these with accepted (locked) lines. */
export async function lockedGroups(
  tx: Tx,
  versionId: string,
  groupIds: readonly string[],
): Promise<Set<string>> {
  if (groupIds.length === 0) return new Set();
  const { rows } = await tx.execute<{ group_id: string }>(sql`
    SELECT DISTINCT group_id FROM public.budget_lines
    WHERE version_id = ${versionId}::uuid AND group_id = ANY (${uuids(groupIds)}::uuid[]) AND locked`);
  return new Set(rows.map((r) => r.group_id));
}

export type LineKey = Pick<LineRow, "groupId" | "costCentreId" | "accountId" | "categoryId">;
export type NewLine = LineKey & Pick<LineRow, "amountMinor" | "months" | "locked"> & { id: string };

const LINE_RECORD = sql.raw(
  `(id uuid, "groupId" uuid, "costCentreId" uuid, "accountId" uuid, "categoryId" uuid,
    "amountMinor" bigint, months bigint[], locked boolean)`,
);

export async function upsertLines(
  tx: Tx,
  versionId: string,
  rows: readonly NewLine[],
  by: string,
): Promise<LineRow[]> {
  if (rows.length === 0) return [];
  const { rows: saved } = await tx.execute<LineSql>(sql`
    INSERT INTO public.budget_lines AS l (id, club_id, version_id, group_id, cost_centre_id,
      account_id, category_id, amount_minor, months, locked, edited_by_person_id)
    SELECT r.id, app.current_club_id(), ${versionId}::uuid, r."groupId", r."costCentreId",
      r."accountId", r."categoryId", r."amountMinor", r.months, r.locked, ${by}::uuid
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r ${LINE_RECORD}
    ON CONFLICT ON CONSTRAINT budget_lines_unique DO UPDATE SET
      amount_minor = EXCLUDED.amount_minor, months = EXCLUDED.months,
      edited_by_person_id = EXCLUDED.edited_by_person_id
    RETURNING ${LINE}`);
  return saved.map(toLine);
}

export async function deleteLines(
  tx: Tx,
  versionId: string,
  keys: readonly LineKey[],
): Promise<number> {
  if (keys.length === 0) return 0;
  const { rows } = await tx.execute<{ id: string }>(sql`
    DELETE FROM public.budget_lines l
    USING jsonb_to_recordset(${JSON.stringify(keys)}::jsonb) AS r ${LINE_RECORD}
    WHERE l.version_id = ${versionId}::uuid
      AND l.group_id IS NOT DISTINCT FROM r."groupId"
      AND l.cost_centre_id IS NOT DISTINCT FROM r."costCentreId"
      AND l.account_id IS NOT DISTINCT FROM r."accountId"
      AND l.category_id IS NOT DISTINCT FROM r."categoryId"
    RETURNING l.id`);
  return rows.length;
}

/** Copies a version's lines, unlocked; monthly amounts only when the periods are as long. */
export async function copyLines(
  tx: Tx,
  from: string,
  to: string,
  options: { keepMonths: boolean; by: string },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.budget_lines (club_id, version_id, group_id, cost_centre_id, account_id,
      category_id, amount_minor, months, edited_by_person_id)
    SELECT l.club_id, ${to}::uuid, l.group_id, l.cost_centre_id, l.account_id, l.category_id,
      l.amount_minor, CASE WHEN ${options.keepMonths} THEN l.months END, ${options.by}::uuid
    FROM public.budget_lines l WHERE l.version_id = ${from}::uuid AND l.club_id = app.current_club_id()
    ORDER BY l.id`);
}

export async function forgetMonths(tx: Tx, versionId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.budget_lines SET months = NULL
    WHERE version_id = ${versionId}::uuid AND months IS NOT NULL`);
}

/** Accepts or opens a group's lines; how many it has. */
export async function lockGroup(
  tx: Tx,
  versionId: string,
  groupId: string,
  locked: boolean,
): Promise<number> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    UPDATE public.budget_lines SET locked = ${locked}
    WHERE version_id = ${versionId}::uuid AND group_id = ${groupId}::uuid RETURNING id`);
  return rows.length;
}

// --- Papers --------------------------------------------------------------------------------------------

export interface PaperRow {
  id: string;
  kind: BudgetPaperKind;
  eventId: string | null;
  activityId: string | null;
  documentId: string;
  documentName: string;
  createdAt: Date;
  renderedAt: Date | null;
}

/** A version's papers, latest first (at most the last hundred). */
export async function papers(tx: Tx, versionId: string): Promise<PaperRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    kind: BudgetPaperKind;
    event_id: string | null;
    activity_id: string | null;
    document_id: string;
    document_name: string;
    created_at: string | Date;
    rendered_at: string | Date | null;
  }>(sql`
    SELECT p.id, p.kind, p.event_id, p.activity_id, p.document_id, d.name AS document_name,
      p.created_at, p.rendered_at
    FROM public.budget_papers p
    JOIN public.documents d ON d.id = p.document_id AND d.deleted_at IS NULL
    WHERE p.budget_version_id = ${versionId}::uuid AND p.club_id = app.current_club_id()
    ORDER BY p.id DESC LIMIT 100`);
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    eventId: r.event_id,
    activityId: r.activity_id,
    documentId: r.document_id,
    documentName: r.document_name,
    createdAt: new Date(r.created_at),
    renderedAt: r.rendered_at ? new Date(r.rendered_at) : null,
  }));
}

export async function insertPapers(
  tx: Tx,
  rows: readonly {
    id: string;
    versionId: string;
    kind: BudgetPaperKind;
    eventId: string | null;
    activityId: string | null;
    documentId: string;
    documentVersionId: string;
    content: BudgetPaperContent;
    by: string;
  }[],
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.budget_papers (id, club_id, budget_version_id, kind, event_id, activity_id,
      document_id, document_version_id, content, requested_by_person_id)
    SELECT r.id, app.current_club_id(), r."versionId", r.kind, r."eventId", r."activityId",
      r."documentId", r."documentVersionId", r.content, r.by
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r (id uuid, "versionId" uuid, kind text,
      "eventId" uuid, "activityId" uuid, "documentId" uuid, "documentVersionId" uuid, content jsonb,
      by uuid)`);
}
