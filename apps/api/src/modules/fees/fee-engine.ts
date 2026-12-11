// SPDX-License-Identifier: AGPL-3.0-only
// The fee calculation (P3.7, ADR 0065): pure functions from plans and the
// people they apply to into invoices, so that a preview and a confirmed run
// compute the same thing and the rules are tested without a database.
// Order of the rules on a line (decision 2): instalment, part year,
// exemption (the line is left out), sibling discount, family cap. Dates are
// ISO calendar dates (YYYY-MM-DD) in the club's time zone.

import type {
  FeeDiscountKind,
  FeeDueRule,
  FeeInvoiceGrouping,
  FeeKind,
  FeePartYear,
} from "@clubadmin/shared";

export interface EnginePlan {
  id: string;
  name: string;
  kind: FeeKind;
  instalments: number;
  amountMinor: number;
  dueRule: FeeDueRule;
  partYear: FeePartYear;
  siblingDiscountPercent: number | null;
  familyCapMinor: number | null;
}

/** Someone a plan applies to in a period, and who pays. */
export interface Candidate {
  personId: string;
  planId: string;
  periodStart: string;
  periodEnd: string;
  /** When they joined (the membership or group place); null or before the period: from the start. */
  joinedOn: string | null;
  /** Null: nobody can pay (listed, not invoiced). */
  payerPersonId: string | null;
}

export interface DraftLine {
  personId: string;
  planId: string;
  periodStart: string;
  periodEnd: string;
  instalment: number;
  instalments: number;
  baseMinor: number;
  discountMinor: number;
  amountMinor: number;
  discounts: FeeDiscountKind[];
}

export interface DraftInvoice {
  payerPersonId: string;
  dueDate: string;
  totalMinor: number;
  lines: DraftLine[];
}

export interface RunInput {
  plans: ReadonlyMap<string, EnginePlan>;
  candidates: readonly Candidate[];
  /** `${personId}|${planId}|${periodStart}`: excluded for that period, or `${personId}|${planId}|*` for every period. */
  exemptions: ReadonlySet<string>;
  /** `${personId}|${planId}|${periodStart}|${periodEnd}` of the sub-periods already invoiced (not credited). */
  invoiced: ReadonlySet<string>;
  grouping: FeeInvoiceGrouping;
  issueDate: string;
}

export interface RunResult {
  invoices: DraftInvoice[];
  withoutPayer: { personId: string; planId: string }[];
  alreadyInvoiced: number;
  exempted: number;
}

// --- Dates -------------------------------------------------------------------------------

const DAY_MS = 86_400_000;
const toTime = (date: string): number => Date.parse(`${date}T00:00:00Z`);
const fromTime = (time: number): string => new Date(time).toISOString().slice(0, 10);

export function addDays(date: string, days: number): string {
  return fromTime(toTime(date) + days * DAY_MS);
}

function addMonths(date: string, months: number): string {
  const d = new Date(toTime(date));
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const lastDay = new Date(
    Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0),
  ).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), lastDay));
  return fromTime(target.getTime());
}

/** Whole months from the first of a month to the day before the first of a month; else null. */
function wholeMonths(start: string, end: string): number | null {
  const next = addDays(end, 1);
  if (!start.endsWith("-01") || !next.endsWith("-01")) return null;
  const [sy, sm] = start.split("-").map(Number) as [number, number];
  const [ny, nm] = next.split("-").map(Number) as [number, number];
  return (ny - sy) * 12 + (nm - sm);
}

/** The calendar months a period touches (for "per started month"). */
function monthsTouched(start: string, end: string): number {
  const [sy, sm] = start.split("-").map(Number) as [number, number];
  const [ey, em] = end.split("-").map(Number) as [number, number];
  return (ey - sy) * 12 + (em - sm) + 1;
}

/**
 * A period split into n instalments: by whole months when the period is
 * whole months divisible by n (quarters of a year), otherwise by days.
 */
export function instalmentsOf(
  start: string,
  end: string,
  n: number,
): { start: string; end: string }[] {
  if (n <= 1) return [{ start, end }];
  const months = wholeMonths(start, end);
  const result: { start: string; end: string }[] = [];
  if (months !== null && months % n === 0) {
    const step = months / n;
    for (let i = 0; i < n; i++) {
      result.push({
        start: addMonths(start, i * step),
        end: addDays(addMonths(start, (i + 1) * step), -1),
      });
    }
    return result;
  }
  const days = Math.round((toTime(end) - toTime(start)) / DAY_MS) + 1;
  for (let i = 0; i < n; i++) {
    const from = Math.floor((i * days) / n);
    const to = Math.floor(((i + 1) * days) / n) - 1;
    if (to < from) continue;
    result.push({ start: addDays(start, from), end: addDays(start, to) });
  }
  return result;
}

/** An amount split into n parts; the first parts take the remainder. */
export function splitAmount(amountMinor: number, n: number): number[] {
  const base = Math.floor(amountMinor / n);
  const rest = amountMinor - base * n;
  return Array.from({ length: n }, (_, i) => base + (i < rest ? 1 : 0));
}

/** The due date of an invoice issued on issueDate for a period starting on periodStart. */
export function dueDateOf(rule: FeeDueRule, issueDate: string, periodStart: string): string {
  if (rule.kind === "date") return rule.date < issueDate ? issueDate : rule.date;
  // An instalment that starts later is due the same number of days after its start.
  const from = periodStart > issueDate ? periodStart : issueDate;
  return addDays(from, rule.days);
}

/** The first date on or after start with the month and day (MM-DD). */
function nextMonthDay(start: string, monthDay: string): string {
  const year = Number(start.slice(0, 4));
  const candidate = `${year}-${monthDay}`;
  return candidate >= start ? candidate : `${year + 1}-${monthDay}`;
}

/** What someone who joined on joinedOn pays for a period with the part-year rule. */
export function partYearAmount(
  amountMinor: number,
  rule: FeePartYear,
  periodStart: string,
  periodEnd: string,
  joinedOn: string | null,
): number {
  if (!joinedOn || joinedOn <= periodStart || rule.kind === "full") return amountMinor;
  if (joinedOn > periodEnd) return 0;
  if (rule.kind === "halved_after") {
    return joinedOn >= nextMonthDay(periodStart, rule.monthDay)
      ? Math.round(amountMinor / 2)
      : amountMinor;
  }
  const total = monthsTouched(periodStart, periodEnd);
  const started = monthsTouched(joinedOn, periodEnd);
  return Math.round((amountMinor * started) / total);
}

/** The VAT included in a gross amount at a rate (percent), rounded to minor units. */
export function includedVat(amountMinor: number, ratePercent: number): number {
  return ratePercent > 0 ? Math.round((amountMinor * ratePercent) / (100 + ratePercent)) : 0;
}

// --- Runs --------------------------------------------------------------------------------

export const lineKey = (personId: string, planId: string, start: string, end: string): string =>
  `${personId}|${planId}|${start}|${end}`;

/** The invoices a run raises (or a preview shows). */
export function computeRun(input: RunInput): RunResult {
  const withoutPayer: RunResult["withoutPayer"] = [];
  let alreadyInvoiced = 0;
  let exempted = 0;
  const lines: (DraftLine & { payerPersonId: string })[] = [];
  const seen = new Set<string>();

  for (const c of input.candidates) {
    const plan = input.plans.get(c.planId);
    if (!plan) continue;
    // One line per person, plan and period (two groups of the same plan count once).
    const once = `${c.personId}|${c.planId}|${c.periodStart}`;
    if (seen.has(once)) continue;
    seen.add(once);
    if (
      input.exemptions.has(`${c.personId}|${c.planId}|${c.periodStart}`) ||
      input.exemptions.has(`${c.personId}|${c.planId}|*`)
    ) {
      exempted++;
      continue;
    }
    if (c.joinedOn && c.joinedOn > c.periodEnd) continue;
    const parts = instalmentsOf(c.periodStart, c.periodEnd, plan.instalments);
    const amounts = splitAmount(plan.amountMinor, parts.length);
    parts.forEach((part, i) => {
      // Joining later starts at the next instalment; with one, the part-year rule decides.
      if (parts.length > 1 && c.joinedOn && c.joinedOn > part.start && c.joinedOn > c.periodStart) {
        return;
      }
      if (input.invoiced.has(lineKey(c.personId, c.planId, part.start, part.end))) {
        alreadyInvoiced++;
        return;
      }
      const base = amounts[i]!;
      const amount =
        parts.length > 1
          ? base
          : partYearAmount(base, plan.partYear, c.periodStart, c.periodEnd, c.joinedOn);
      if (!c.payerPersonId) {
        if (!withoutPayer.some((w) => w.personId === c.personId && w.planId === c.planId)) {
          withoutPayer.push({ personId: c.personId, planId: c.planId });
        }
        return;
      }
      lines.push({
        payerPersonId: c.payerPersonId,
        personId: c.personId,
        planId: c.planId,
        periodStart: part.start,
        periodEnd: part.end,
        instalment: i + 1,
        instalments: parts.length,
        baseMinor: base,
        discountMinor: base - amount,
        amountMinor: amount,
        discounts: amount < base ? ["part_year"] : [],
      });
    });
  }

  applyFamilyRules(lines, input.plans);

  const invoices = new Map<string, DraftInvoice>();
  for (const line of lines) {
    if (line.amountMinor <= 0) continue;
    const plan = input.plans.get(line.planId)!;
    const dueDate = dueDateOf(plan.dueRule, input.issueDate, line.periodStart);
    const key = [
      line.payerPersonId,
      dueDate,
      input.grouping === "per_payer_and_kind" ? plan.kind : "",
      input.grouping === "per_person" ? line.personId : "",
    ].join("|");
    let invoice = invoices.get(key);
    if (!invoice) {
      invoice = { payerPersonId: line.payerPersonId, dueDate, totalMinor: 0, lines: [] };
      invoices.set(key, invoice);
    }
    const { payerPersonId: _payer, ...draft } = line;
    invoice.lines.push(draft);
    invoice.totalMinor += line.amountMinor;
  }
  return { invoices: [...invoices.values()], withoutPayer, alreadyInvoiced, exempted };
}

/**
 * The sibling discount (the second and further child of a payer on a fee,
 * the dearest first at full price) and the family cap (the most a payer
 * pays for a fee per instalment), per payer, plan and instalment.
 */
function applyFamilyRules(
  lines: (DraftLine & { payerPersonId: string })[],
  plans: ReadonlyMap<string, EnginePlan>,
): void {
  const families = new Map<string, (DraftLine & { payerPersonId: string })[]>();
  for (const line of lines) {
    const key = `${line.payerPersonId}|${line.planId}|${line.periodStart}`;
    const family = families.get(key) ?? [];
    family.push(line);
    families.set(key, family);
  }
  for (const family of families.values()) {
    const plan = plans.get(family[0]!.planId)!;
    family.sort((a, b) => b.amountMinor - a.amountMinor || a.personId.localeCompare(b.personId));
    if (plan.siblingDiscountPercent) {
      // Only children count as siblings: the payer's own fee is never discounted.
      const children = family.filter((l) => l.personId !== l.payerPersonId);
      for (const line of children.slice(1)) {
        const off = Math.round((line.amountMinor * plan.siblingDiscountPercent) / 100);
        if (off <= 0) continue;
        line.amountMinor -= off;
        line.discountMinor += off;
        line.discounts.push("sibling");
      }
    }
    if (plan.familyCapMinor !== null) {
      const first = family[0]!;
      const cap = splitAmount(plan.familyCapMinor, first.instalments)[first.instalment - 1]!;
      let over = family.reduce((sum, l) => sum + l.amountMinor, 0) - cap;
      for (let i = family.length - 1; i >= 0 && over > 0; i--) {
        const line = family[i]!;
        const off = Math.min(line.amountMinor, over);
        if (off <= 0) continue;
        line.amountMinor -= off;
        line.discountMinor += off;
        line.discounts.push("family_cap");
        over -= off;
      }
    }
  }
}
