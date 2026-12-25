// SPDX-License-Identifier: AGPL-3.0-only
// A budget's default period and name (P3.10 decision 2): the fiscal year
// when the club keeps books, else its season, in whole calendar months.
import { BUDGET_MAX_MONTHS, budgetMonths, endOfMonth } from "@laganda/shared";

export interface Period {
  startsOn: string;
  endsOn: string;
}

/** The first day of the month `n` months after a date's month. */
export function monthAfter(date: string, n: number): string {
  const at = new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)) - 1 + n, 1));
  return at.toISOString().slice(0, 10);
}

/** The period a number of months later. */
export const shiftPeriod = (p: Period, n: number): Period => ({
  startsOn: monthAfter(p.startsOn, n),
  endsOn: endOfMonth(monthAfter(p.endsOn, n)),
});

/** Whole months, at most eighteen. */
export function wholeMonthsOf(p: Period): Period {
  const startsOn = monthAfter(p.startsOn, 0);
  const endsOn = endOfMonth(p.endsOn);
  const longest = endOfMonth(monthAfter(startsOn, BUDGET_MAX_MONTHS - 1));
  return { startsOn, endsOn: endsOn > longest ? longest : endsOn };
}

/** "2027", or "2026/27" when the period crosses a new year. */
export function periodYears(p: Period): string {
  const [first, last] = [p.startsOn.slice(0, 4), p.endsOn.slice(0, 4)];
  return first === last ? first : `${first}/${last.slice(2)}`;
}

/**
 * The period under way until half of it has passed, then the next one; the
 * first without a budget. `known`: the club's fiscal years or seasons (any
 * order); after the last one they go on year by year.
 */
export function defaultPeriod(
  known: readonly Period[],
  today: string,
  taken: ReadonlySet<string>,
): Period {
  const periods = known
    .filter((p) => p.endsOn >= today)
    .map(wholeMonthsOf)
    .sort((a, b) => a.startsOn.localeCompare(b.startsOn));
  let last = [...known].sort((a, b) => b.endsOn.localeCompare(a.endsOn))[0];
  last ??= { startsOn: `${today.slice(0, 4)}-01-01`, endsOn: `${today.slice(0, 4)}-12-31` };
  if (known.length === 0) periods.push(last);
  for (let n = 1; n <= 5; n++) periods.push(shiftPeriod(wholeMonthsOf(last), 12 * n));
  const halfLeft = (p: Period) => {
    const months = budgetMonths(p.startsOn, p.endsOn);
    return today < (months[Math.ceil(months.length / 2)] ?? p.endsOn);
  };
  const open = periods.filter((p) => p.endsOn >= today && halfLeft(p));
  return open.find((p) => !taken.has(`${p.startsOn}/${p.endsOn}`)) ?? open.at(-1) ?? last;
}
