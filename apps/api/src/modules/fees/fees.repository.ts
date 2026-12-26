// SPDX-License-Identifier: AGPL-3.0-only
// Queries of member fees (P3.7, ADR 0065): settings, plans, exemptions,
// payers, runs, invoices, lines and payments. IDs only towards people; no
// query here reads names. Reads start from indexed columns (the club's
// keyset, the payer, the invoice, the plan's people); a run writes its
// invoices and lines in a few statements, not one per member.

import { sql, type Tx } from "@laganda/db";
import {
  FEE_DUE_NOTICE_DAYS,
  type FeeDiscountKind,
  type FeeDueRule,
  type FeeInvoiceGrouping,
  type FeeInvoiceKind,
  type FeeInvoicePaymentSource,
  type FeeInvoiceRunStatus,
  type FeeInvoiceStatus,
  type FeeKind,
  type FeePartYear,
  type FeePeriod,
  type MembershipType,
} from "@laganda/shared";

const date = (v: Date | string | null): string | null =>
  v === null ? null : typeof v === "string" ? v.slice(0, 10) : v.toISOString().slice(0, 10);

// --- The club ------------------------------------------------------------------------------

export interface ClubFacts {
  name: string;
  organisationNumber: string | null;
  timeZone: string;
  country: string;
  currency: string;
}

export async function clubFacts(tx: Tx): Promise<ClubFacts> {
  const { rows } = await tx.execute<{
    name: string;
    organization_number: string | null;
    time_zone: string;
    country: string;
    currency: string;
  }>(sql`
    SELECT name, organization_number, time_zone, country, currency FROM public.clubs
    WHERE id = app.current_club_id()`);
  const r = rows[0]!;
  return {
    name: r.name,
    organisationNumber: r.organization_number,
    timeZone: r.time_zone,
    country: r.country,
    currency: r.currency,
  };
}

/** The club's fiscal year (its books) that contains a date, if any. */
export async function fiscalYearOn(
  tx: Tx,
  on: string,
): Promise<{ startsOn: string; endsOn: string } | null> {
  const { rows } = await tx.execute<{ starts_on: string; ends_on: string }>(sql`
    SELECT starts_on::text, ends_on::text FROM public.accounting_fiscal_years
    WHERE club_id = app.current_club_id() AND starts_on <= ${on}::date AND ends_on >= ${on}::date
    LIMIT 1`);
  return rows[0] ? { startsOn: rows[0].starts_on, endsOn: rows[0].ends_on } : null;
}

/** The club's season that contains a date, if any (the latest started). */
export async function seasonOn(
  tx: Tx,
  on: string,
): Promise<{ id: string; startsOn: string; endsOn: string } | null> {
  const { rows } = await tx.execute<{ id: string; starts_on: string; ends_on: string }>(sql`
    SELECT id, starts_on::text, ends_on::text FROM public.seasons
    WHERE club_id = app.current_club_id() AND starts_on <= ${on}::date AND ends_on >= ${on}::date
    ORDER BY starts_on DESC LIMIT 1`);
  return rows[0] ? { id: rows[0].id, startsOn: rows[0].starts_on, endsOn: rows[0].ends_on } : null;
}

/** Each group's season (group_seasons) that contains a date. */
export async function groupSeasonsOn(
  tx: Tx,
  groupIds: readonly string[],
  on: string,
): Promise<Map<string, { startsOn: string; endsOn: string }>> {
  if (groupIds.length === 0) return new Map();
  const { rows } = await tx.execute<{ group_id: string; starts_on: string; ends_on: string }>(sql`
    SELECT DISTINCT ON (gs.group_id) gs.group_id, s.starts_on::text, s.ends_on::text
    FROM public.group_seasons gs JOIN public.seasons s ON s.id = gs.season_id
    WHERE gs.club_id = app.current_club_id()
      AND gs.group_id = ANY (${`{${groupIds.join(",")}}`}::uuid[])
      AND s.starts_on <= ${on}::date AND s.ends_on >= ${on}::date
    ORDER BY gs.group_id, s.starts_on DESC`);
  return new Map(rows.map((r) => [r.group_id, { startsOn: r.starts_on, endsOn: r.ends_on }]));
}

const uuids = (ids: readonly string[]) => `{${ids.join(",")}}`;

// --- Settings ------------------------------------------------------------------------------

export interface SettingsRow {
  bankAccountKind: string | null;
  bankAccount: string | null;
  reminderFeeMinor: number | null;
  terms: string | null;
  leaderView: boolean;
  reminderDays: number[] | null;
  dueNoticeDays: number | null;
}

export async function settings(tx: Tx): Promise<SettingsRow> {
  const { rows } = await tx.execute<{
    bank_account_kind: string | null;
    bank_account: string | null;
    reminder_fee_minor: number | null;
    terms: string | null;
    leader_view: boolean;
    reminder_days: number[] | null;
    due_notice_days: number | null;
  }>(sql`
    SELECT bank_account_kind, bank_account, reminder_fee_minor, terms, leader_view, reminder_days,
      due_notice_days
    FROM public.fee_settings
    WHERE club_id = app.current_club_id()`);
  const r = rows[0];
  return {
    bankAccountKind: r?.bank_account_kind ?? null,
    bankAccount: r?.bank_account ?? null,
    reminderFeeMinor: r?.reminder_fee_minor ?? null,
    terms: r?.terms ?? null,
    leaderView: r?.leader_view ?? false,
    reminderDays: r?.reminder_days ?? null,
    dueNoticeDays: r ? r.due_notice_days : FEE_DUE_NOTICE_DAYS,
  };
}

export async function saveSettings(tx: Tx, s: SettingsRow): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.fee_settings (club_id, bank_account_kind, bank_account, reminder_fee_minor,
      terms, leader_view, reminder_days, due_notice_days)
    VALUES (app.current_club_id(), ${s.bankAccountKind}, ${s.bankAccount}, ${s.reminderFeeMinor},
      ${s.terms}, ${s.leaderView},
      ${s.reminderDays ? `{${s.reminderDays.join(",")}}` : null}::smallint[], ${s.dueNoticeDays})
    ON CONFLICT (club_id) DO UPDATE SET bank_account_kind = EXCLUDED.bank_account_kind,
      bank_account = EXCLUDED.bank_account, reminder_fee_minor = EXCLUDED.reminder_fee_minor,
      terms = EXCLUDED.terms, leader_view = EXCLUDED.leader_view,
      reminder_days = EXCLUDED.reminder_days, due_notice_days = EXCLUDED.due_notice_days`);
}

// --- Plans ---------------------------------------------------------------------------------

export interface PlanRow {
  id: string;
  clubId: string;
  name: string;
  kind: FeeKind;
  membershipTypes: MembershipType[];
  groupIds: string[];
  period: FeePeriod;
  instalments: number;
  amountMinor: number;
  currency: string;
  vatCode: string;
  accountNumber: string | null;
  dueRule: FeeDueRule;
  partYear: FeePartYear;
  siblingDiscountPercent: number | null;
  familyCapMinor: number | null;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
}

type RawPlan = {
  id: string;
  club_id: string;
  name: string;
  kind: FeeKind;
  membership_types: MembershipType[];
  group_ids: string[];
  period_kind: FeePeriod["kind"];
  period_starts_on: string | null;
  period_ends_on: string | null;
  instalments: number;
  amount_minor: number;
  currency: string;
  vat_code: string;
  account_number: string | null;
  due_days: number | null;
  due_date: string | null;
  part_year: FeePartYear["kind"];
  part_year_month_day: string | null;
  sibling_discount_percent: number | null;
  family_cap_minor: number | null;
  active: boolean;
  created_at: Date;
  updated_at: Date;
};

const planColumns = sql.raw(`p.id, p.club_id, p.name, p.kind, p.membership_types, p.group_ids,
  p.period_kind, p.period_starts_on::text AS period_starts_on, p.period_ends_on::text AS period_ends_on,
  p.instalments, p.amount_minor, p.currency, p.vat_code, p.account_number, p.due_days,
  p.due_date::text AS due_date, p.part_year, p.part_year_month_day, p.sibling_discount_percent,
  p.family_cap_minor, p.active, p.created_at, p.updated_at`);

function toPlan(r: RawPlan): PlanRow {
  return {
    id: r.id,
    clubId: r.club_id,
    name: r.name,
    kind: r.kind,
    membershipTypes: r.membership_types,
    groupIds: r.group_ids,
    period:
      r.period_kind === "dates"
        ? { kind: "dates", startsOn: r.period_starts_on!, endsOn: r.period_ends_on! }
        : { kind: r.period_kind },
    instalments: r.instalments,
    amountMinor: r.amount_minor,
    currency: r.currency,
    vatCode: r.vat_code,
    accountNumber: r.account_number,
    dueRule:
      r.due_date !== null
        ? { kind: "date", date: r.due_date }
        : { kind: "days", days: r.due_days! },
    partYear:
      r.part_year === "halved_after"
        ? { kind: "halved_after", monthDay: r.part_year_month_day! }
        : { kind: r.part_year },
    siblingDiscountPercent: r.sibling_discount_percent,
    familyCapMinor: r.family_cap_minor,
    active: r.active,
    createdAt: new Date(r.created_at),
    updatedAt: new Date(r.updated_at),
  };
}

export type PlanValues = Omit<PlanRow, "id" | "clubId" | "createdAt" | "updatedAt">;

function planParams(v: PlanValues) {
  return {
    periodStartsOn: v.period.kind === "dates" ? v.period.startsOn : null,
    periodEndsOn: v.period.kind === "dates" ? v.period.endsOn : null,
    dueDays: v.dueRule.kind === "days" ? v.dueRule.days : null,
    dueDate: v.dueRule.kind === "date" ? v.dueRule.date : null,
    monthDay: v.partYear.kind === "halved_after" ? v.partYear.monthDay : null,
  };
}

export async function insertPlan(tx: Tx, id: string, v: PlanValues): Promise<PlanRow> {
  const x = planParams(v);
  const { rows } = await tx.execute<RawPlan>(sql`
    INSERT INTO public.fee_plans AS p (id, club_id, name, kind, membership_types, group_ids,
      period_kind, period_starts_on, period_ends_on, instalments, amount_minor, currency, vat_code,
      account_number, due_days, due_date, part_year, part_year_month_day,
      sibling_discount_percent, family_cap_minor, active)
    VALUES (${id}::uuid, app.current_club_id(), ${v.name}, ${v.kind},
      ${`{${v.membershipTypes.join(",")}}`}::text[], ${uuids(v.groupIds)}::uuid[], ${v.period.kind},
      ${x.periodStartsOn}::date, ${x.periodEndsOn}::date, ${v.instalments}, ${v.amountMinor},
      ${v.currency}, ${v.vatCode}, ${v.accountNumber}, ${x.dueDays}, ${x.dueDate}::date,
      ${v.partYear.kind}, ${x.monthDay}, ${v.siblingDiscountPercent}, ${v.familyCapMinor},
      ${v.active})
    RETURNING ${planColumns}`);
  return toPlan(rows[0]!);
}

export async function updatePlan(tx: Tx, id: string, v: PlanValues): Promise<PlanRow> {
  const x = planParams(v);
  const { rows } = await tx.execute<RawPlan>(sql`
    UPDATE public.fee_plans AS p SET name = ${v.name},
      membership_types = ${`{${v.membershipTypes.join(",")}}`}::text[],
      group_ids = ${uuids(v.groupIds)}::uuid[], period_kind = ${v.period.kind},
      period_starts_on = ${x.periodStartsOn}::date, period_ends_on = ${x.periodEndsOn}::date,
      instalments = ${v.instalments}, amount_minor = ${v.amountMinor}, vat_code = ${v.vatCode},
      account_number = ${v.accountNumber}, due_days = ${x.dueDays}, due_date = ${x.dueDate}::date,
      part_year = ${v.partYear.kind}, part_year_month_day = ${x.monthDay},
      sibling_discount_percent = ${v.siblingDiscountPercent},
      family_cap_minor = ${v.familyCapMinor}, active = ${v.active}
    WHERE p.id = ${id}::uuid
    RETURNING ${planColumns}`);
  return toPlan(rows[0]!);
}

export async function plan(tx: Tx, id: string, forUpdate = false): Promise<PlanRow | null> {
  const { rows } = await tx.execute<RawPlan>(sql`
    SELECT ${planColumns} FROM public.fee_plans p
    WHERE p.club_id = app.current_club_id() AND p.id = ${id}::uuid
    ${forUpdate ? sql`FOR UPDATE` : sql``}`);
  return rows[0] ? toPlan(rows[0]) : null;
}

export async function plans(tx: Tx, ids?: readonly string[]): Promise<PlanRow[]> {
  const { rows } = await tx.execute<RawPlan>(sql`
    SELECT ${planColumns} FROM public.fee_plans p
    WHERE p.club_id = app.current_club_id()
      ${ids ? sql`AND p.id = ANY (${uuids(ids)}::uuid[])` : sql``}
    ORDER BY p.id LIMIT 500`);
  return rows.map(toPlan);
}

/** The plans among these that have invoice lines (changes need a second factor). */
export async function invoicedPlans(tx: Tx, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const { rows } = await tx.execute<{ plan_id: string }>(sql`
    SELECT p.id AS plan_id FROM unnest(${uuids(ids)}::uuid[]) AS p(id)
    WHERE EXISTS (SELECT 1 FROM public.fee_invoice_lines l
      WHERE l.club_id = app.current_club_id() AND l.plan_id = p.id)`);
  return new Set(rows.map((r) => r.plan_id));
}

/** The groups among these that are the club's. */
export async function clubGroups(tx: Tx, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT id FROM public.groups
    WHERE club_id = app.current_club_id() AND id = ANY (${uuids(ids)}::uuid[])`);
  return new Set(rows.map((r) => r.id));
}

// --- Who a plan applies to -----------------------------------------------------------------

export interface MemberCandidate {
  personId: string;
  /** The day they joined in the club's time zone. */
  joinedOn: string;
  groupId: string | null;
}

/** Active members of these types whose membership overlaps the period. */
export async function membersOfTypes(
  tx: Tx,
  types: readonly MembershipType[],
  start: string,
  end: string,
  timeZone: string,
): Promise<MemberCandidate[]> {
  if (types.length === 0) return [];
  const { rows } = await tx.execute<{ person_id: string; joined_on: string }>(sql`
    SELECT m.person_id, (m.valid_from AT TIME ZONE ${timeZone})::date::text AS joined_on
    FROM public.club_memberships m
    WHERE m.club_id = app.current_club_id() AND m.status = 'active'
      AND m.membership_type = ANY (${`{${types.join(",")}}`}::text[])
      AND (m.valid_from AT TIME ZONE ${timeZone})::date <= ${end}::date
      AND (m.valid_to IS NULL OR (m.valid_to AT TIME ZONE ${timeZone})::date > ${start}::date)
    ORDER BY m.person_id`);
  return rows.map((r) => ({ personId: r.person_id, joinedOn: r.joined_on, groupId: null }));
}

/** Participants (not guests) of a group whose place overlaps the period. */
export async function participantsOf(
  tx: Tx,
  groupId: string,
  start: string,
  end: string,
  timeZone: string,
): Promise<MemberCandidate[]> {
  const { rows } = await tx.execute<{ person_id: string; joined_on: string }>(sql`
    SELECT gm.person_id, min((gm.valid_from AT TIME ZONE ${timeZone})::date)::text AS joined_on
    FROM public.group_memberships gm
    WHERE gm.club_id = app.current_club_id() AND gm.group_id = ${groupId}::uuid
      AND gm.participates AND NOT gm.guest
      AND (gm.valid_from AT TIME ZONE ${timeZone})::date <= ${end}::date
      AND (gm.valid_to IS NULL OR (gm.valid_to AT TIME ZONE ${timeZone})::date > ${start}::date)
    GROUP BY gm.person_id ORDER BY gm.person_id`);
  return rows.map((r) => ({ personId: r.person_id, joinedOn: r.joined_on, groupId }));
}

/** Exemptions of these plans: `${person}|${plan}|${periodStart or *}`. */
export async function exemptionKeys(tx: Tx, planIds: readonly string[]): Promise<Set<string>> {
  if (planIds.length === 0) return new Set();
  const { rows } = await tx.execute<{
    person_id: string;
    plan_id: string;
    period_start: string | null;
  }>(sql`
    SELECT person_id, plan_id, period_start::text FROM public.fee_exemptions
    WHERE club_id = app.current_club_id() AND plan_id = ANY (${uuids(planIds)}::uuid[])`);
  return new Set(rows.map((r) => `${r.person_id}|${r.plan_id}|${r.period_start ?? "*"}`));
}

/** The lines of these plans that are invoiced and not wholly credited: `${person}|${plan}|${start}|${end}`. */
export async function invoicedKeys(
  tx: Tx,
  planIds: readonly string[],
  /** Only these people's (a batch of a run). */
  personIds: readonly string[] | null = null,
): Promise<Set<string>> {
  if (planIds.length === 0) return new Set();
  const { rows } = await tx.execute<{
    person_id: string;
    plan_id: string;
    period_start: string;
    period_end: string;
  }>(sql`
    SELECT l.person_id, l.plan_id, l.period_start::text, l.period_end::text
    FROM public.fee_invoice_lines l
    WHERE l.club_id = app.current_club_id() AND l.plan_id = ANY (${uuids(planIds)}::uuid[])
      ${personIds ? sql`AND l.person_id = ANY (${uuids(personIds)}::uuid[])` : sql``}
      AND l.credits_line_id IS NULL AND l.credited_minor < l.amount_minor`);
  return new Set(rows.map((r) => `${r.person_id}|${r.plan_id}|${r.period_start}|${r.period_end}`));
}

// --- Payers --------------------------------------------------------------------------------

export interface PayerFacts {
  /** The payer chosen for the person, if any. */
  chosen: Map<string, string>;
  /** The guardians who act for the person (parents and legal guardians first, then by start). */
  guardians: Map<string, string[]>;
  birthDates: Map<string, string | null>;
}

export async function payerFacts(tx: Tx, personIds: readonly string[]): Promise<PayerFacts> {
  const chosen = new Map<string, string>();
  const guardians = new Map<string, string[]>();
  const birthDates = new Map<string, string | null>();
  if (personIds.length === 0) return { chosen, guardians, birthDates };
  const ids = uuids(personIds);
  const chosenRows = await tx.execute<{ person_id: string; payer_person_id: string }>(sql`
    SELECT person_id, payer_person_id FROM public.fee_payers
    WHERE club_id = app.current_club_id() AND person_id = ANY (${ids}::uuid[])`);
  for (const r of chosenRows.rows) chosen.set(r.person_id, r.payer_person_id);
  const guardianRows = await tx.execute<{ ward_person_id: string; guardian_person_id: string }>(sql`
    SELECT g.ward_person_id, g.guardian_person_id FROM public.guardianships g
    WHERE g.ward_person_id = ANY (${ids}::uuid[]) AND g.status = 'active' AND g.valid_to IS NULL
      AND 'act_on_behalf' = ANY (g.rights)
    ORDER BY g.ward_person_id, (g.kind IN ('parent', 'legal_guardian')) DESC, g.valid_from, g.id`);
  for (const r of guardianRows.rows) {
    const list = guardians.get(r.ward_person_id) ?? [];
    list.push(r.guardian_person_id);
    guardians.set(r.ward_person_id, list);
  }
  const birthRows = await tx.execute<{ id: string; birth_date: string | null }>(sql`
    SELECT id, birth_date::text AS birth_date FROM public.people WHERE id = ANY (${ids}::uuid[])`);
  for (const r of birthRows.rows) birthDates.set(r.id, r.birth_date);
  return { chosen, guardians, birthDates };
}

export async function setPayer(
  tx: Tx,
  personId: string,
  payerPersonId: string,
  chosenBy: string | null,
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.fee_payers (club_id, person_id, payer_person_id, chosen_by_person_id)
    VALUES (app.current_club_id(), ${personId}::uuid, ${payerPersonId}::uuid, ${chosenBy}::uuid)
    ON CONFLICT (club_id, person_id) DO UPDATE SET payer_person_id = EXCLUDED.payer_person_id,
      chosen_by_person_id = EXCLUDED.chosen_by_person_id`);
}

// --- Exemptions ----------------------------------------------------------------------------

export interface ExemptionRow {
  id: string;
  planId: string;
  personId: string;
  periodStart: string | null;
  reason: string;
  byPersonId: string | null;
  createdAt: Date;
}

type RawExemption = {
  id: string;
  plan_id: string;
  person_id: string;
  period_start: string | null;
  reason: string;
  by_person_id: string | null;
  created_at: Date;
};

const toExemption = (r: RawExemption): ExemptionRow => ({
  id: r.id,
  planId: r.plan_id,
  personId: r.person_id,
  periodStart: r.period_start,
  reason: r.reason,
  byPersonId: r.by_person_id,
  createdAt: new Date(r.created_at),
});

export async function insertExemption(
  tx: Tx,
  row: Omit<ExemptionRow, "createdAt">,
): Promise<ExemptionRow | null> {
  const { rows } = await tx.execute<RawExemption>(sql`
    INSERT INTO public.fee_exemptions (id, club_id, person_id, plan_id, period_start, reason, by_person_id)
    VALUES (${row.id}::uuid, app.current_club_id(), ${row.personId}::uuid, ${row.planId}::uuid,
      ${row.periodStart}::date, ${row.reason}, ${row.byPersonId}::uuid)
    ON CONFLICT DO NOTHING
    RETURNING id, plan_id, person_id, period_start::text, reason, by_person_id, created_at`);
  return rows[0] ? toExemption(rows[0]) : null;
}

export async function deleteExemption(tx: Tx, id: string): Promise<boolean> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    DELETE FROM public.fee_exemptions WHERE club_id = app.current_club_id() AND id = ${id}::uuid
    RETURNING id`);
  return rows.length > 0;
}

export async function exemptions(
  tx: Tx,
  cursor: string | null,
  limit: number,
): Promise<ExemptionRow[]> {
  const { rows } = await tx.execute<RawExemption>(sql`
    SELECT id, plan_id, person_id, period_start::text, reason, by_person_id, created_at
    FROM public.fee_exemptions
    WHERE club_id = app.current_club_id() AND (${cursor}::uuid IS NULL OR id < ${cursor}::uuid)
    ORDER BY id DESC LIMIT ${limit}`);
  return rows.map(toExemption);
}

/** Whether the person is a member of the club or has a place in one of its groups. */
export async function inClub(tx: Tx, personId: string): Promise<boolean> {
  const { rows } = await tx.execute<{ ok: boolean }>(sql`
    SELECT EXISTS (SELECT 1 FROM public.club_memberships m
        WHERE m.club_id = app.current_club_id() AND m.person_id = ${personId}::uuid)
      OR EXISTS (SELECT 1 FROM public.group_memberships gm
        WHERE gm.club_id = app.current_club_id() AND gm.person_id = ${personId}::uuid) AS ok`);
  return rows[0]?.ok ?? false;
}

// --- Numbers -------------------------------------------------------------------------------

/** Takes n gapless numbers under the series row's lock; returns the first. */
export async function takeNumbers(tx: Tx, n: number): Promise<number> {
  await tx.execute(sql`
    INSERT INTO public.fee_invoice_series (club_id) VALUES (app.current_club_id())
    ON CONFLICT (club_id) DO NOTHING`);
  const { rows } = await tx.execute<{ first: number }>(sql`
    UPDATE public.fee_invoice_series SET next_number = next_number + ${n}
    WHERE club_id = app.current_club_id()
    RETURNING next_number - ${n} AS first`);
  return rows[0]!.first;
}

// --- Runs, invoices and lines --------------------------------------------------------------

export async function insertRun(
  tx: Tx,
  row: {
    id: string;
    name: string;
    planIds: readonly string[];
    onDate: string;
    grouping: FeeInvoiceGrouping;
    issueDate: string;
    invoiceCount: number;
    totalMinor: number;
    currency: string;
    byPersonId: string | null;
    status: FeeInvoiceRunStatus;
    progress: number;
  },
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.fee_invoice_runs (id, club_id, name, plan_ids, on_date, grouping,
      issue_date, invoice_count, total_minor, currency, by_person_id, status, progress)
    VALUES (${row.id}::uuid, app.current_club_id(), ${row.name}, ${uuids(row.planIds)}::uuid[],
      ${row.onDate}::date, ${row.grouping}, ${row.issueDate}::date, ${row.invoiceCount},
      ${row.totalMinor}, ${row.currency}, ${row.byPersonId}::uuid, ${row.status},
      ${row.progress})`);
}

export interface RunRow {
  id: string;
  name: string;
  planIds: string[];
  onDate: string;
  grouping: FeeInvoiceGrouping;
  issueDate: string;
  invoiceCount: number;
  totalMinor: number;
  currency: string;
  byPersonId: string | null;
  status: FeeInvoiceRunStatus;
  progress: number;
  errorCode: string | null;
  alreadyInvoiced: number;
  exempted: number;
  digest: string | null;
  verified: boolean;
  createdAt: Date;
}

type RawRun = {
  id: string;
  name: string;
  plan_ids: string[];
  on_date: string;
  grouping: FeeInvoiceGrouping;
  issue_date: string;
  invoice_count: number;
  total_minor: string;
  currency: string;
  by_person_id: string | null;
  status: FeeInvoiceRunStatus;
  progress: number;
  error_code: string | null;
  already_invoiced: number;
  exempted: number;
  digest: string | null;
  verified: boolean;
  created_at: Date;
};

const runColumns = sql.raw(`id, name, plan_ids, on_date::text AS on_date, grouping,
  issue_date::text AS issue_date, invoice_count, total_minor::text AS total_minor, currency,
  by_person_id, status, progress, error_code, already_invoiced, exempted, digest,
  verified_at IS NOT NULL AS verified, created_at`);

const toRunRow = (r: RawRun): RunRow => ({
  id: r.id,
  name: r.name,
  planIds: r.plan_ids,
  onDate: r.on_date,
  grouping: r.grouping,
  issueDate: r.issue_date,
  invoiceCount: r.invoice_count,
  totalMinor: Number(r.total_minor),
  currency: r.currency,
  byPersonId: r.by_person_id,
  status: r.status,
  progress: r.progress,
  errorCode: r.error_code,
  alreadyInvoiced: r.already_invoiced,
  exempted: r.exempted,
  digest: r.digest,
  verified: r.verified,
  createdAt: new Date(r.created_at),
});

/** The runs sent, or those under way or waiting (fee_invoice_runs_open_idx), newest first. */
export async function runs(
  tx: Tx,
  f: { state: "sent" | "open"; cursor: string | null; limit: number },
): Promise<RunRow[]> {
  const { rows } = await tx.execute<RawRun>(sql`
    SELECT ${runColumns} FROM public.fee_invoice_runs
    WHERE club_id = app.current_club_id()
      AND ${f.state === "sent" ? sql`status = 'confirmed'` : sql`status <> 'confirmed'`}
      AND (${f.cursor}::uuid IS NULL OR id < ${f.cursor}::uuid)
    ORDER BY id DESC LIMIT ${f.limit}`);
  return rows.map(toRunRow);
}

export async function invoiceRun(tx: Tx, id: string, forUpdate = false): Promise<RunRow | null> {
  const { rows } = await tx.execute<RawRun>(sql`
    SELECT ${runColumns} FROM public.fee_invoice_runs
    WHERE club_id = app.current_club_id() AND id = ${id}::uuid
    ${forUpdate ? sql`FOR UPDATE` : sql``}`);
  return rows[0] ? toRunRow(rows[0]) : null;
}

export interface NewInvoice {
  id: string;
  kind: FeeInvoiceKind;
  number: number;
  runId: string | null;
  creditsInvoiceId: string | null;
  payerPersonId: string;
  issueDate: string;
  dueDate: string;
  reference: string | null;
  currency: string;
  totalMinor: number;
  status: FeeInvoiceStatus;
  reason: string | null;
  paymentRequestId: string | null;
  bankAccountKind: string | null;
  bankAccount: string | null;
}

export async function insertInvoices(tx: Tx, rows: readonly NewInvoice[]): Promise<void> {
  if (rows.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.fee_invoices (id, club_id, kind, number, run_id, credits_invoice_id,
      payer_person_id, issue_date, due_date, reference, currency, total_minor, status, reason,
      bank_account_kind, bank_account)
    SELECT i.id, app.current_club_id(), i.kind, i.number, i."runId", i."creditsInvoiceId",
      i."payerPersonId", i."issueDate", i."dueDate", i.reference, i.currency, i."totalMinor",
      i.status, i.reason, i."bankAccountKind", i."bankAccount"
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS i(id uuid, kind text, number integer,
      "runId" uuid, "creditsInvoiceId" uuid, "payerPersonId" uuid, "issueDate" date,
      "dueDate" date, reference text, currency text, "totalMinor" bigint, status text,
      reason text, "bankAccountKind" text, "bankAccount" text)`);
}

/** Links invoices to their payment requests (after the requests exist). */
export async function linkRequests(
  tx: Tx,
  links: readonly { invoiceId: string; requestId: string }[],
): Promise<void> {
  if (links.length === 0) return;
  await tx.execute(sql`
    UPDATE public.fee_invoices i SET payment_request_id = x."requestId"
    FROM jsonb_to_recordset(${JSON.stringify(links)}::jsonb) AS x("invoiceId" uuid, "requestId" uuid)
    WHERE i.id = x."invoiceId" AND i.club_id = app.current_club_id()`);
}

export interface NewLine {
  id: string;
  invoiceId: string;
  personId: string;
  planId: string | null;
  creditsLineId: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  instalment: number;
  instalments: number;
  description: string;
  baseMinor: number;
  discountMinor: number;
  amountMinor: number;
  discounts: FeeDiscountKind[];
  vatCode: string;
  vatMinor: number;
  groupId: string | null;
}

export async function insertLines(tx: Tx, rows: readonly NewLine[]): Promise<void> {
  if (rows.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.fee_invoice_lines (id, club_id, invoice_id, person_id, plan_id,
      credits_line_id, period_start, period_end, instalment, instalments, description,
      base_minor, discount_minor, amount_minor, discounts, vat_code, vat_minor, group_id)
    SELECT l.id, app.current_club_id(), l."invoiceId", l."personId", l."planId",
      l."creditsLineId", l."periodStart", l."periodEnd", l.instalment, l.instalments,
      l.description, l."baseMinor", l."discountMinor", l."amountMinor",
      ARRAY(SELECT jsonb_array_elements_text(l.discounts)), l."vatCode", l."vatMinor", l."groupId"
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS l(id uuid, "invoiceId" uuid,
      "personId" uuid, "planId" uuid, "creditsLineId" uuid, "periodStart" date,
      "periodEnd" date, instalment smallint, instalments smallint, description text,
      "baseMinor" integer, "discountMinor" integer, "amountMinor" integer, discounts jsonb,
      "vatCode" text, "vatMinor" integer, "groupId" uuid)`);
}

export interface InvoiceRow {
  id: string;
  clubId: string;
  kind: FeeInvoiceKind;
  number: number;
  runId: string | null;
  creditsInvoiceId: string | null;
  payerPersonId: string;
  issueDate: string;
  dueDate: string;
  reference: string | null;
  currency: string;
  totalMinor: number;
  paidMinor: number;
  creditedMinor: number;
  status: FeeInvoiceStatus;
  reason: string | null;
  paymentRequestId: string | null;
  voucherId: string | null;
  bankAccountKind: string | null;
  bankAccount: string | null;
  reminderFeeMinor: number;
  reminderStep: number;
  pdfObjectKey: string | null;
  createdAt: Date;
}

type RawInvoice = {
  id: string;
  club_id: string;
  kind: FeeInvoiceKind;
  number: number;
  run_id: string | null;
  credits_invoice_id: string | null;
  payer_person_id: string;
  issue_date: string;
  due_date: string;
  reference: string | null;
  currency: string;
  total_minor: string;
  paid_minor: string;
  credited_minor: string;
  status: FeeInvoiceStatus;
  reason: string | null;
  payment_request_id: string | null;
  voucher_id: string | null;
  bank_account_kind: string | null;
  bank_account: string | null;
  reminder_fee_minor: number;
  reminder_step: number;
  pdf_object_key: string | null;
  created_at: Date;
};

const invoiceColumns = sql.raw(`i.id, i.club_id, i.kind, i.number, i.run_id, i.credits_invoice_id,
  i.payer_person_id, i.issue_date::text AS issue_date, i.due_date::text AS due_date, i.reference,
  i.currency, i.total_minor::text AS total_minor, i.paid_minor::text AS paid_minor,
  i.credited_minor::text AS credited_minor, i.status, i.reason, i.payment_request_id, i.voucher_id,
  i.bank_account_kind, i.bank_account, i.reminder_fee_minor, i.reminder_step, i.pdf_object_key,
  i.created_at`);

const toInvoice = (r: RawInvoice): InvoiceRow => ({
  id: r.id,
  clubId: r.club_id,
  kind: r.kind,
  number: r.number,
  runId: r.run_id,
  creditsInvoiceId: r.credits_invoice_id,
  payerPersonId: r.payer_person_id,
  issueDate: date(r.issue_date)!,
  dueDate: date(r.due_date)!,
  reference: r.reference,
  currency: r.currency,
  totalMinor: Number(r.total_minor),
  paidMinor: Number(r.paid_minor),
  creditedMinor: Number(r.credited_minor),
  status: r.status,
  reason: r.reason,
  paymentRequestId: r.payment_request_id,
  voucherId: r.voucher_id,
  bankAccountKind: r.bank_account_kind,
  bankAccount: r.bank_account,
  reminderFeeMinor: r.reminder_fee_minor,
  reminderStep: r.reminder_step,
  pdfObjectKey: r.pdf_object_key,
  createdAt: new Date(r.created_at),
});

export async function invoice(tx: Tx, id: string, forUpdate = false): Promise<InvoiceRow | null> {
  const { rows } = await tx.execute<RawInvoice>(sql`
    SELECT ${invoiceColumns} FROM public.fee_invoices i
    WHERE i.club_id = app.current_club_id() AND i.id = ${id}::uuid
    ${forUpdate ? sql`FOR UPDATE` : sql``}`);
  return rows[0] ? toInvoice(rows[0]) : null;
}

export async function invoicesByIds(tx: Tx, ids: readonly string[]): Promise<InvoiceRow[]> {
  if (ids.length === 0) return [];
  const { rows } = await tx.execute<RawInvoice>(sql`
    SELECT ${invoiceColumns} FROM public.fee_invoices i
    WHERE i.club_id = app.current_club_id() AND i.id = ANY (${uuids(ids)}::uuid[])
    ORDER BY i.id DESC`);
  return rows.map(toInvoice);
}

/** The invoice of a payment request (purpose `invoice`), locked. */
export async function invoiceOfRequest(tx: Tx, requestId: string): Promise<InvoiceRow | null> {
  const { rows } = await tx.execute<RawInvoice>(sql`
    SELECT ${invoiceColumns} FROM public.fee_invoices i
    WHERE i.payment_request_id = ${requestId}::uuid AND i.club_id = app.current_club_id()
    FOR UPDATE`);
  return rows[0] ? toInvoice(rows[0]) : null;
}

export async function updateInvoiceMoney(
  tx: Tx,
  id: string,
  v: {
    paidMinor: number;
    creditedMinor: number;
    status: FeeInvoiceStatus;
    reminderFeeMinor?: number;
  },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.fee_invoices SET paid_minor = ${v.paidMinor},
      credited_minor = ${v.creditedMinor}, status = ${v.status},
      reminder_fee_minor = coalesce(${v.reminderFeeMinor ?? null}::integer, reminder_fee_minor)
    WHERE club_id = app.current_club_id() AND id = ${id}::uuid`);
}

/** The voucher of a batch's invoices. */
export async function setInvoicesVoucher(
  tx: Tx,
  ids: readonly string[],
  voucherId: string,
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.fee_invoices SET voucher_id = ${voucherId}::uuid
    WHERE club_id = app.current_club_id() AND id = ANY (${uuids(ids)}::uuid[])`);
}

export async function setInvoiceVoucher(tx: Tx, id: string, voucherId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.fee_invoices SET voucher_id = ${voucherId}::uuid
    WHERE club_id = app.current_club_id() AND id = ${id}::uuid`);
}

export interface InvoiceFilter {
  status: FeeInvoiceStatus | null;
  kind: FeeInvoiceKind | null;
  overdueOn: string | null;
  payerPersonId: string | null;
  runId: string | null;
  cursor: string | null;
  limit: number;
}

/** The club's invoices, newest first (keyset by ID; the unpaid index for the overdue). */
export async function clubInvoices(tx: Tx, f: InvoiceFilter): Promise<InvoiceRow[]> {
  const { rows } = await tx.execute<RawInvoice>(sql`
    SELECT ${invoiceColumns} FROM public.fee_invoices i
    WHERE i.club_id = app.current_club_id()
      AND (${f.cursor}::uuid IS NULL OR i.id < ${f.cursor}::uuid)
      AND (${f.status}::text IS NULL OR i.status = ${f.status})
      AND (${f.kind}::text IS NULL OR i.kind = ${f.kind})
      AND (${f.payerPersonId}::uuid IS NULL OR i.payer_person_id = ${f.payerPersonId}::uuid)
      AND (${f.runId}::uuid IS NULL OR i.run_id = ${f.runId}::uuid)
      ${
        f.overdueOn
          ? sql`AND i.status IN ('open', 'partly_paid') AND i.due_date < ${f.overdueOn}::date`
          : sql``
      }
    ORDER BY i.id DESC LIMIT ${f.limit}`);
  return rows.map(toInvoice);
}

/** The people on each invoice (for lists). */
export async function peopleOfInvoices(
  tx: Tx,
  ids: readonly string[],
): Promise<Map<string, string[]>> {
  if (ids.length === 0) return new Map();
  const { rows } = await tx.execute<{ invoice_id: string; person_ids: string[] }>(sql`
    SELECT l.invoice_id, array_agg(DISTINCT l.person_id) AS person_ids
    FROM public.fee_invoice_lines l
    WHERE l.club_id = app.current_club_id() AND l.invoice_id = ANY (${uuids(ids)}::uuid[])
    GROUP BY l.invoice_id`);
  return new Map(rows.map((r) => [r.invoice_id, r.person_ids]));
}

export interface LineRow {
  id: string;
  invoiceId: string;
  personId: string;
  planId: string | null;
  creditsLineId: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  description: string;
  baseMinor: number;
  discountMinor: number;
  amountMinor: number;
  discounts: FeeDiscountKind[];
  vatCode: string;
  vatMinor: number;
  creditedMinor: number;
  groupId: string | null;
}

export async function linesOf(tx: Tx, invoiceId: string, forUpdate = false): Promise<LineRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    invoice_id: string;
    person_id: string;
    plan_id: string | null;
    credits_line_id: string | null;
    period_start: string | null;
    period_end: string | null;
    description: string;
    base_minor: number;
    discount_minor: number;
    amount_minor: number;
    discounts: FeeDiscountKind[];
    vat_code: string;
    vat_minor: number;
    credited_minor: number;
    group_id: string | null;
  }>(sql`
    SELECT id, invoice_id, person_id, plan_id, credits_line_id, period_start::text,
      period_end::text, description, base_minor, discount_minor, amount_minor, discounts,
      vat_code, vat_minor, credited_minor, group_id
    FROM public.fee_invoice_lines
    WHERE club_id = app.current_club_id() AND invoice_id = ${invoiceId}::uuid
    ORDER BY id ${forUpdate ? sql`FOR UPDATE` : sql``}`);
  return rows.map((r) => ({
    id: r.id,
    invoiceId: r.invoice_id,
    personId: r.person_id,
    planId: r.plan_id,
    creditsLineId: r.credits_line_id,
    periodStart: r.period_start,
    periodEnd: r.period_end,
    description: r.description,
    baseMinor: r.base_minor,
    discountMinor: r.discount_minor,
    amountMinor: r.amount_minor,
    discounts: r.discounts,
    vatCode: r.vat_code,
    vatMinor: r.vat_minor,
    creditedMinor: r.credited_minor,
    groupId: r.group_id,
  }));
}

export async function addLineCredit(tx: Tx, lineId: string, amountMinor: number): Promise<void> {
  await tx.execute(sql`
    UPDATE public.fee_invoice_lines SET credited_minor = credited_minor + ${amountMinor}
    WHERE club_id = app.current_club_id() AND id = ${lineId}::uuid`);
}

/** The credit notes of an invoice (number and ID). */
export async function creditNotesOf(
  tx: Tx,
  invoiceId: string,
): Promise<{ id: string; number: number }[]> {
  const { rows } = await tx.execute<{ id: string; number: number }>(sql`
    SELECT id, number FROM public.fee_invoices
    WHERE club_id = app.current_club_id() AND credits_invoice_id = ${invoiceId}::uuid
    ORDER BY id`);
  return rows;
}

// --- Payments ------------------------------------------------------------------------------

export interface InvoicePaymentRow {
  id: string;
  invoiceId: string;
  amountMinor: number;
  paidOn: string;
  source: FeeInvoicePaymentSource;
  paymentId: string | null;
  refundId: string | null;
  byPersonId: string | null;
  voucherId: string | null;
  createdAt: Date;
}

export async function insertPayment(
  tx: Tx,
  row: Omit<InvoicePaymentRow, "createdAt" | "voucherId">,
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.fee_invoice_payments (id, club_id, invoice_id, amount_minor, paid_on,
      source, payment_id, refund_id, by_person_id)
    VALUES (${row.id}::uuid, app.current_club_id(), ${row.invoiceId}::uuid, ${row.amountMinor},
      ${row.paidOn}::date, ${row.source}, ${row.paymentId}::uuid, ${row.refundId}::uuid,
      ${row.byPersonId}::uuid)`);
}

export async function setPaymentVoucher(tx: Tx, id: string, voucherId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.fee_invoice_payments SET voucher_id = ${voucherId}::uuid
    WHERE club_id = app.current_club_id() AND id = ${id}::uuid`);
}

export async function paymentsOf(tx: Tx, invoiceId: string): Promise<InvoicePaymentRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    invoice_id: string;
    amount_minor: number;
    paid_on: string;
    source: FeeInvoicePaymentSource;
    payment_id: string | null;
    refund_id: string | null;
    by_person_id: string | null;
    voucher_id: string | null;
    created_at: Date;
  }>(sql`
    SELECT id, invoice_id, amount_minor, paid_on::text, source, payment_id, refund_id,
      by_person_id, voucher_id, created_at
    FROM public.fee_invoice_payments
    WHERE club_id = app.current_club_id() AND invoice_id = ${invoiceId}::uuid ORDER BY id`);
  return rows.map((r) => ({
    id: r.id,
    invoiceId: r.invoice_id,
    amountMinor: r.amount_minor,
    paidOn: r.paid_on,
    source: r.source,
    paymentId: r.payment_id,
    refundId: r.refund_id,
    byPersonId: r.by_person_id,
    voucherId: r.voucher_id,
    createdAt: new Date(r.created_at),
  }));
}

// --- Overviews -----------------------------------------------------------------------------

/** "Avgifter och betalningar": the caller's and their wards' invoices across clubs. */
export async function myInvoiceIds(
  tx: Tx,
  cursor: string | null,
  limit: number,
): Promise<{ invoiceId: string; clubId: string }[]> {
  const { rows } = await tx.execute<{ invoice_id: string; club_id: string }>(sql`
    SELECT invoice_id, club_id FROM app.my_fee_invoices(${cursor}::uuid, ${limit})`);
  return rows
    .map((r) => ({ invoiceId: r.invoice_id, clubId: r.club_id }))
    .sort((a, b) => (a.invoiceId < b.invoiceId ? 1 : -1))
    .slice(0, limit);
}

/** Each participant's training fee state in a group (latest period's lines). */
export async function groupFeeStates(
  tx: Tx,
  groupId: string,
  today: string,
): Promise<Map<string, "paid" | "open" | "overdue">> {
  const { rows } = await tx.execute<{ person_id: string; state: "paid" | "open" | "overdue" }>(sql`
    SELECT DISTINCT ON (l.person_id) l.person_id,
      CASE WHEN i.status IN ('paid', 'credited') THEN 'paid'
        WHEN i.due_date < ${today}::date THEN 'overdue' ELSE 'open' END AS state
    FROM public.fee_invoice_lines l
    JOIN public.fee_invoices i ON i.id = l.invoice_id
    WHERE l.club_id = app.current_club_id() AND l.group_id = ${groupId}::uuid
      AND l.credits_line_id IS NULL AND l.credited_minor < l.amount_minor
    ORDER BY l.person_id, l.period_start DESC NULLS LAST, l.id DESC`);
  return new Map(rows.map((r) => [r.person_id, r.state]));
}

/**
 * The membership fee's state today for the given people (the register's
 * "Betald" column): their membership lines whose period covers today, one
 * index lookup per person (`fee_invoice_lines_person_idx`).
 */
export async function membershipFeeStates(
  tx: Tx,
  personIds: readonly string[],
  now: Date,
): Promise<Map<string, "paid" | "open" | "overdue">> {
  if (personIds.length === 0) return new Map();
  // Today in the club's time zone, in the same statement.
  const { rows } = await tx.execute<{ person_id: string; state: "paid" | "open" | "overdue" }>(sql`
    WITH club AS (
      SELECT (${now.toISOString()}::timestamptz AT TIME ZONE time_zone)::date AS today
      FROM public.clubs WHERE id = app.current_club_id()
    )
    SELECT DISTINCT ON (l.person_id) l.person_id,
      CASE WHEN i.status IN ('paid', 'credited') THEN 'paid'
        WHEN i.due_date < club.today THEN 'overdue' ELSE 'open' END AS state
    FROM club, public.fee_invoice_lines l
    JOIN public.fee_plans p ON p.club_id = l.club_id AND p.id = l.plan_id
    JOIN public.fee_invoices i ON i.club_id = l.club_id AND i.id = l.invoice_id
    WHERE l.person_id = ANY(${uuids(personIds)}::uuid[]) AND l.club_id = app.current_club_id()
      AND p.kind = 'membership' AND l.credits_line_id IS NULL AND l.credited_minor < l.amount_minor
      AND (l.period_start IS NULL OR l.period_start <= club.today)
      AND (l.period_end IS NULL OR l.period_end >= club.today)
    ORDER BY l.person_id, l.period_start DESC NULLS LAST, l.id DESC`);
  return new Map(rows.map((r) => [r.person_id, r.state]));
}

/** The participants (not guests) of a group today. */
export async function groupParticipants(tx: Tx, groupId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    SELECT DISTINCT person_id FROM public.group_memberships
    WHERE club_id = app.current_club_id() AND group_id = ${groupId}::uuid AND participates
      AND NOT guest AND valid_to IS NULL
    ORDER BY person_id`);
  return rows.map((r) => r.person_id);
}

export async function summary(
  tx: Tx,
  from: string | null,
  to: string | null,
  today: string,
): Promise<{
  currency: string | null;
  invoiced: number;
  credited: number;
  paid: number;
  open: number;
  overdue: number;
  counts: Record<"open" | "partly_paid" | "paid" | "credited" | "overdue", number>;
}> {
  const { rows } = await tx.execute<{
    currency: string | null;
    invoiced: string;
    credited: string;
    paid: string;
    open: string;
    overdue: string;
    n_open: number;
    n_partly: number;
    n_paid: number;
    n_credited: number;
    n_overdue: number;
  }>(sql`
    SELECT max(i.currency) AS currency,
      coalesce(sum(i.total_minor) FILTER (WHERE i.kind = 'invoice'), 0)::text AS invoiced,
      coalesce(sum(i.credited_minor) FILTER (WHERE i.kind = 'invoice'), 0)::text AS credited,
      coalesce(sum(i.paid_minor) FILTER (WHERE i.kind = 'invoice'), 0)::text AS paid,
      coalesce(sum(i.total_minor - i.credited_minor - i.paid_minor)
        FILTER (WHERE i.status IN ('open', 'partly_paid')), 0)::text AS open,
      coalesce(sum(i.total_minor - i.credited_minor - i.paid_minor)
        FILTER (WHERE i.status IN ('open', 'partly_paid') AND i.due_date < ${today}::date), 0)::text
        AS overdue,
      count(*) FILTER (WHERE i.kind = 'invoice' AND i.status = 'open')::int AS n_open,
      count(*) FILTER (WHERE i.status = 'partly_paid')::int AS n_partly,
      count(*) FILTER (WHERE i.status = 'paid')::int AS n_paid,
      count(*) FILTER (WHERE i.kind = 'invoice' AND i.status = 'credited')::int AS n_credited,
      count(*) FILTER (WHERE i.status IN ('open', 'partly_paid') AND i.due_date < ${today}::date)::int
        AS n_overdue
    FROM public.fee_invoices i
    WHERE i.club_id = app.current_club_id()
      AND (${from}::date IS NULL OR i.issue_date >= ${from}::date)
      AND (${to}::date IS NULL OR i.issue_date <= ${to}::date)`);
  const r = rows[0]!;
  return {
    currency: r.currency,
    invoiced: Number(r.invoiced),
    credited: Number(r.credited),
    paid: Number(r.paid),
    open: Number(r.open),
    overdue: Number(r.overdue),
    counts: {
      open: r.n_open,
      partly_paid: r.n_partly,
      paid: r.n_paid,
      credited: r.n_credited,
      overdue: r.n_overdue,
    },
  };
}

// --- Reminders -----------------------------------------------------------------------------

export interface ReminderRow {
  id: string;
  invoiceId: string;
  step: number;
  sentOn: string;
  dueDate: string;
  balanceMinor: number;
  feeMinor: number;
  pdfObjectKey: string | null;
}

type RawReminder = {
  id: string;
  invoice_id: string;
  step: number;
  sent_on: string;
  due_date: string;
  balance_minor: string;
  fee_minor: number;
  pdf_object_key: string | null;
};

const toReminder = (r: RawReminder): ReminderRow => ({
  id: r.id,
  invoiceId: r.invoice_id,
  step: r.step,
  sentOn: r.sent_on,
  dueDate: r.due_date,
  balanceMinor: Number(r.balance_minor),
  feeMinor: r.fee_minor,
  pdfObjectKey: r.pdf_object_key,
});

const reminderColumns = sql.raw(`r.id, r.invoice_id, r.step, r.sent_on::text AS sent_on,
  r.due_date::text AS due_date, r.balance_minor::text AS balance_minor, r.fee_minor,
  r.pdf_object_key`);

/** The reminders of invoices, by step (the unique (invoice_id, step) index). */
export async function remindersOf(tx: Tx, invoiceIds: readonly string[]): Promise<ReminderRow[]> {
  if (invoiceIds.length === 0) return [];
  const { rows } = await tx.execute<RawReminder>(sql`
    SELECT ${reminderColumns} FROM public.fee_invoice_reminders r
    WHERE r.club_id = app.current_club_id() AND r.invoice_id = ANY (${uuids(invoiceIds)}::uuid[])
    ORDER BY r.invoice_id, r.step`);
  return rows.map(toReminder);
}

export async function reminder(
  tx: Tx,
  invoiceId: string,
  reminderId: string,
): Promise<ReminderRow | null> {
  const { rows } = await tx.execute<RawReminder>(sql`
    SELECT ${reminderColumns} FROM public.fee_invoice_reminders r
    WHERE r.club_id = app.current_club_id() AND r.id = ${reminderId}::uuid
      AND r.invoice_id = ${invoiceId}::uuid`);
  return rows[0] ? toReminder(rows[0]) : null;
}

/**
 * Unpaid invoices due for a reminder step: the step after the last sent
 * whose days after the due date (or after the last reminder's new due
 * date) have passed. From the unpaid index, oldest due date first; locked
 * when sending.
 */
export async function reminderCandidates(
  tx: Tx,
  o: {
    today: string;
    steps: readonly number[];
    invoiceIds: readonly string[] | null;
    limit: number;
    lock: boolean;
  },
): Promise<InvoiceRow[]> {
  const steps = `{${o.steps.join(",")}}`;
  const { rows } = await tx.execute<RawInvoice>(sql`
    SELECT ${invoiceColumns} FROM public.fee_invoices i
    WHERE i.club_id = app.current_club_id() AND i.kind = 'invoice'
      AND i.status IN ('open', 'partly_paid')
      AND i.due_date < ${o.today}::date
      AND i.reminder_step < cardinality(${steps}::smallint[])
      AND i.due_date + (${steps}::smallint[])[i.reminder_step + 1] <= ${o.today}::date
      AND NOT EXISTS (
        SELECT 1 FROM public.fee_invoice_reminders r
        WHERE r.invoice_id = i.id AND r.step = i.reminder_step AND r.due_date >= ${o.today}::date)
      ${o.invoiceIds ? sql`AND i.id = ANY (${uuids(o.invoiceIds)}::uuid[])` : sql``}
    ORDER BY i.due_date, i.id
    LIMIT ${o.limit}
    ${o.lock ? sql`FOR UPDATE OF i SKIP LOCKED` : sql``}`);
  return rows.map(toInvoice);
}

export interface NewReminder {
  id: string;
  invoiceId: string;
  step: number;
  sentOn: string;
  dueDate: string;
  balanceMinor: number;
  feeMinor: number;
  byPersonId: string | null;
}

export async function insertReminders(tx: Tx, rows: readonly NewReminder[]): Promise<void> {
  if (rows.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.fee_invoice_reminders (id, club_id, invoice_id, step, sent_on, due_date,
      balance_minor, fee_minor, by_person_id)
    SELECT x.id, app.current_club_id(), x.invoice_id, x.step, x.sent_on, x.due_date,
      x.balance_minor, x.fee_minor, x.by_person_id
    FROM jsonb_to_recordset(${JSON.stringify(
      rows.map((r) => ({
        id: r.id,
        invoice_id: r.invoiceId,
        step: r.step,
        sent_on: r.sentOn,
        due_date: r.dueDate,
        balance_minor: r.balanceMinor,
        fee_minor: r.feeMinor,
        by_person_id: r.byPersonId,
      })),
    )}::jsonb) AS x(id uuid, invoice_id uuid, step smallint, sent_on date, due_date date,
      balance_minor bigint, fee_minor integer, by_person_id uuid)`);
  await tx.execute(sql`
    UPDATE public.fee_invoices i SET reminder_step = x.step,
      reminder_fee_minor = i.reminder_fee_minor + x.fee_minor
    FROM jsonb_to_recordset(${JSON.stringify(
      rows.map((r) => ({ invoice_id: r.invoiceId, step: r.step, fee_minor: r.feeMinor })),
    )}::jsonb) AS x(invoice_id uuid, step smallint, fee_minor integer)
    WHERE i.club_id = app.current_club_id() AND i.id = x.invoice_id`);
}

export async function setReminderVoucher(tx: Tx, id: string, voucherId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.fee_invoice_reminders SET voucher_id = ${voucherId}::uuid
    WHERE club_id = app.current_club_id() AND id = ${id}::uuid`);
}

/** Whether a reminder fee was ever charged on the invoice (at most once). */
export async function feeCharged(tx: Tx, invoiceIds: readonly string[]): Promise<Set<string>> {
  if (invoiceIds.length === 0) return new Set();
  const { rows } = await tx.execute<{ invoice_id: string }>(sql`
    SELECT DISTINCT r.invoice_id FROM public.fee_invoice_reminders r
    WHERE r.club_id = app.current_club_id() AND r.invoice_id = ANY (${uuids(invoiceIds)}::uuid[])
      AND r.fee_minor > 0`);
  return new Set(rows.map((r) => r.invoice_id));
}
