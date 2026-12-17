// SPDX-License-Identifier: AGPL-3.0-only
// Bookkeeping rules of a country (P3.5, ADR 0063): the book currencies the
// law allows, the default method, when a year is locked, how long the books
// are kept, the voucher series a new year gets, the VAT codes and the chart
// templates for sports clubs.
//
// The templates are ours: they follow the account classes and numbering
// structure of the national standard (BAS in Sweden, NS 4102 in Norway), so
// a club's licensed plan imports beside them, but the selection and the
// names are written for this project. Never copy text from BAS or NS 4102.

export type AccountKind = "asset" | "liability" | "equity" | "income" | "expense";

/** A template account: names by language (the pack's language and en). */
export interface ChartTemplateAccount {
  number: string;
  kind: AccountKind;
  names: Readonly<Record<string, string>>;
  /** The VAT code lines on the account get by default. */
  vatCode?: string;
}

export interface ChartTemplate {
  /** Stable key, e.g. "se.sports_club". */
  key: string;
  names: Readonly<Record<string, string>>;
  accounts: readonly ChartTemplateAccount[];
  /**
   * The account each posting role uses by default (P3.5 decision 7): other
   * modules post to roles, the club's posting rules map them to accounts.
   */
  postingRoles: Readonly<Record<string, string>>;
}

export interface VatCode {
  /** Stable code, e.g. "se.out25". */
  code: string;
  /** Percent, e.g. 25. */
  rate: number;
  /** Output VAT (on sales), input VAT (on purchases) or exempt. */
  kind: "output" | "input" | "exempt";
  /** The posting role of the VAT account (output_vat_25, input_vat, …); none when exempt. */
  vatRole?: string;
  /**
   * The boxes of the VAT return (momsdeklarationen's rutor, the
   * mva-melding's codes) the code's base and VAT amounts are reported in.
   */
  boxes: { base?: string; vat?: string };
  names: Readonly<Record<string, string>>;
}

/**
 * A line of a report layout: the accounts whose number starts with one of
 * the prefixes (the longest matching prefix wins). Balance sheet lines are
 * on the assets side or the equity and liabilities side.
 */
export interface ReportSection {
  key: string;
  names: Readonly<Record<string, string>>;
  prefixes: readonly string[];
  side?: "assets" | "equity_liabilities";
}

export interface AccountingRules {
  /** ISO 4217 codes a fiscal year may be kept in; the first is the default. */
  bookCurrencies: readonly string[];
  defaultMethod: "cash" | "accrual";
  /**
   * When a year is locked (P3.5 decision 15): when the adopting body (the
   * annual meeting) adopts it, or as soon as it is closed.
   */
  lockRule: "adoption" | "closing";
  /** How long the books are kept, counted from the end of the fiscal or calendar year. */
  retention: { years: number; from: "fiscal_year_end" | "calendar_year_end" };
  /** The series a new fiscal year gets. */
  series: readonly { code: string; names: Readonly<Record<string, string>> }[];
  vatCodes: readonly VatCode[];
  charts: readonly ChartTemplate[];
  /** The layouts of the income statement and the balance sheet (P3.5 decision 9). */
  reports: {
    incomeStatement: readonly ReportSection[];
    balanceSheet: readonly ReportSection[];
  };
}

/** The layout line an account number falls in: the longest matching prefix. */
export function sectionOf(
  sections: readonly ReportSection[],
  number: string,
): ReportSection | null {
  let best: ReportSection | null = null;
  let length = 0;
  for (const section of sections) {
    for (const prefix of section.prefixes) {
      if (number.startsWith(prefix) && prefix.length > length) {
        best = section;
        length = prefix.length;
      }
    }
  }
  return best;
}

/** The name in a language, falling back to the first given. */
export function localName(names: Readonly<Record<string, string>>, language: string): string {
  return names[language] ?? Object.values(names)[0] ?? "";
}

/** The kind an account number has in a chart with the BAS or NS 4102 class structure. */
export function kindOfNumber(country: "SE" | "NO", number: string): AccountKind | null {
  const first = number[0];
  if (!first || !/^[0-9]+$/.test(number)) return null;
  switch (first) {
    case "1":
      return "asset";
    case "2":
      return number.startsWith("20") ? "equity" : "liability";
    case "3":
      return "income";
    case "4":
    case "5":
    case "6":
    case "7":
      return "expense";
    case "8":
      if (country === "SE") {
        // 80–83 financial income, 84 financial costs, 88–89 appropriations, tax and the result.
        return ["80", "81", "82", "83"].includes(number.slice(0, 2)) ? "income" : "expense";
      }
      // NS 4102: 80 financial income, 81 financial costs, 8x the rest.
      return number.startsWith("80") ? "income" : "expense";
    default:
      return null;
  }
}

// --- Retention (ADR 0063 decision 12, issues #28 and #37) ---------------------------

type Retention = AccountingRules["retention"];

const DAY_MS = 24 * 60 * 60 * 1000;
const isoDay = (time: number) => new Date(time).toISOString().slice(0, 10);
const dayTime = (date: string) => Date.parse(`${date}T00:00:00Z`);

/** A calendar date some years later; 29 February becomes 28 February in a common year. */
function addYears(date: string, years: number): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const last = new Date(Date.UTC(y + years, m, 0)).getUTCDate();
  return isoDay(Date.UTC(y + years, m - 1, Math.min(d, last)));
}

/** A date plus (or minus) some days. */
export function addDays(date: string, days: number): string {
  return isoDay(dayTime(date) + days * DAY_MS);
}

/**
 * The first day a period ending on `endsOn` (a fiscal year's last day) is
 * no longer kept: the day after the retention period counted from the end
 * of the fiscal year or of the calendar year it ended in. Sweden
 * (Bokföringslagen 7 kap. 2 §): a year ending 2025-06-30 is kept through
 * 2032-12-31 and deleted from 2033-01-01. Norway (bokføringsloven § 13): a
 * year ending 2025-12-31 is kept through 2030-12-31.
 */
export function retentionPurgeDate(retention: Retention, endsOn: string): string {
  const from = retention.from === "calendar_year_end" ? `${endsOn.slice(0, 4)}-12-31` : endsOn;
  return addDays(addYears(from, retention.years), 1);
}

/**
 * The last day whose records are past retention on `today` (null: none),
 * for records kept by date such as a team cash desk's entries: a day in one
 * of the club's fiscal years follows that year, a day outside them its
 * calendar year. It never reaches into a year that is still kept.
 */
export function retentionCutoff(
  retention: Retention,
  today: string,
  years: readonly { startsOn: string; endsOn: string }[],
): string | null {
  let cutoff: string | null = null;
  // The latest calendar year that is past retention.
  for (let y = Number(today.slice(0, 4)); y > 1900; y--) {
    if (retentionPurgeDate(retention, `${y}-12-31`) <= today) {
      cutoff = `${y}-12-31`;
      break;
    }
  }
  let keptFrom: string | null = null;
  for (const year of years) {
    if (retentionPurgeDate(retention, year.endsOn) <= today) {
      if (cutoff === null || year.endsOn > cutoff) cutoff = year.endsOn;
    } else if (keptFrom === null || year.startsOn < keptFrom) {
      keptFrom = year.startsOn;
    }
  }
  if (cutoff !== null && keptFrom !== null && cutoff >= keptFrom) {
    cutoff = addDays(keptFrom, -1);
  }
  return cutoff;
}
