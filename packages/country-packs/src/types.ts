// SPDX-License-Identifier: AGPL-3.0-only
// Country pack interfaces (ADR 0015). The core never branches on country
// codes; it asks the club's pack. Packs are pure functions and data.
import type { AccountingRules } from "./accounting.ts";
import type { BudgetRules } from "./budgets.ts";
import type { CashDeskRules } from "./cash-desks.ts";
import type { InvoicingRules } from "./invoicing.ts";
import type { PayoutRules } from "./payouts.ts";

export interface AgeRules {
  /** Age from which a person can consent to data processing themselves. */
  consentAge: number;
  /** Age from which a person may have their own login and email (ADR 0020). */
  ownAccountMinAge: number;
  /** Age at which guardians' default rights end. */
  adultAge: number;
  /**
   * Age from which a child books car-pool seats themselves (P2.5, ADR 0048)
   * unless a guardian chose otherwise; none: 13.
   */
  childSelfBookingAge?: number;
  /**
   * Age from which a person decides alone about being shown to everyone
   * (P3.11, ADR 0077): below it a guardian must also say yes.
   * `app.publication_ages` has the same figures (a test compares them).
   */
  publicationAge: number;
}

/**
 * How pictures of children may be published (P3.11, ADR 0077):
 * - `standing_consent`: one consent covers pictures until it is withdrawn;
 * - `unavailable`: the country's sport asks for a consent per picture, which
 *   is not built, so none are published.
 */
export type ChildPictures = "standing_consent" | "unavailable";

export interface ParsedPersonalId {
  /** Canonical form, stored (encrypted) and used for the duplicate-matching hash. */
  normalized: string;
  /** Date of birth encoded in the number (ISO yyyy-mm-dd). */
  birthDate: string;
  /** Coordination/D-numbers and synthetic test numbers are not regular birth numbers. */
  kind: "birth_number" | "coordination_number" | "test_number";
}

export interface PersonalIdFormat {
  /** Parses and validates (checksum, date). Returns null for invalid input; never throws. */
  parse(input: string, today?: Date): ParsedPersonalId | null;
  isValid(input: string, today?: Date): boolean;
  /** Canonical form, or null if invalid. */
  normalize(input: string, today?: Date): string | null;
}

export interface LocaleDefaults {
  /** BCP 47 locale, e.g. sv-SE. */
  locale: string;
  /** IANA time zone. */
  timeZone: string;
  /** ISO 4217 currency code. */
  currency: string;
}

/**
 * Member imports (P1.3b): how dates are written in the country's files and
 * the column names of the country's member systems (normalised: lower case,
 * single spaces). Field names are the import's (`givenName`,
 * `guardian.1.email`, …); generic sv/en/nb headers are the API's.
 */
export interface MemberImportRules {
  /** Day-month-year (02.04.2017) or month-day-year; ISO dates always work. */
  dateOrder: "dmy" | "mdy";
  sources: readonly {
    /** Recognised format, e.g. "idrottonline". */
    name: string;
    /** A header only this format has. */
    marker: string;
    headers: Readonly<Record<string, string>>;
  }[];
}

/** Kinds of meetings an agenda template is for (P2.4). */
export type MeetingKind = "annual_meeting" | "extra_meeting" | "board_meeting" | "other";

/**
 * A country's default agenda (P2.4, ADR 0049 decision 3): the items a club's
 * own templates start from, in the country's language (the national sports
 * confederation's standard statutes).
 */
export interface AgendaTemplateDefault {
  /** Stable key, e.g. "se.annual_meeting". */
  key: string;
  meetingKind: MeetingKind;
  name: string;
  items: readonly {
    title: string;
    durationMinutes?: number;
    /** What the item is for (P3.10): generated papers are attached to it. */
    key?: "budget" | "annual_report";
  }[];
}

/**
 * A source of the country's watch catalogue (P3.19): a federation's or
 * umbrella body's news, as a feed (RSS or Atom) or through a reviewed
 * news-source plugin for a site without a feed (ADR 0051). Loaded into
 * the catalogue when the API starts; a plugin source only when its plugin
 * is installed. Only URLs checked when the entry was written.
 */
export type WatchSourceEntry = {
  /** Stable key, e.g. "se.rf". */
  key: string;
  name: { sv: string; en: string; nb: string };
} & ({ kind: "feed"; url: string } | { kind: "plugin"; plugin: { key: string; source: string } });

export interface CountryPack {
  /** ISO 3166-1 alpha-2. */
  code: string;
  ageRules: AgeRules;
  /** Questions about personal data (P3.31, ADR 0091). */
  dataProtection: DataProtectionRules;
  childPictures: ChildPictures;
  /**
   * Clothing sizes (P2.11, ADR 0058): the months the question "are the sizes
   * still right?" is asked (season starts), and until which age.
   */
  sizeCheck: { months: readonly number[]; untilAge: number };
  personalIdFormat: PersonalIdFormat;
  localeDefaults: LocaleDefaults;
  memberImport: MemberImportRules;
  /**
   * Days the club's activities usually pause (P1.4): public holidays and the
   * eves that are de facto days off. ISO dates of the year, sorted.
   */
  publicHolidays(year: number): string[];
  /** A club's organisation number in its canonical form, or null if it is not valid (P1.6b). */
  normalizeOrganizationNumber(input: string): string | null;
  /**
   * Narrower limits for club settings of the settings registry (P1.8a,
   * packages/shared club-settings.ts), by registry key. The strictest of the
   * registry and the pack applies; a pack never widens the registry's limits.
   */
  retentionLimits?: Readonly<Record<string, { min?: number; max?: number }>>;
  /**
   * The club type (its key, P1.15 B) a new club of the country gets when the
   * creator chooses none; without it, the built-in type.
   */
  defaultClubType?: string;
  /** The watch catalogue (P3.19): federations' and umbrella bodies' news. */
  watchSources?: readonly WatchSourceEntry[];
  /** Default agendas for the club's meetings (P2.4); none: the club writes its own. */
  agendaTemplates?: readonly AgendaTemplateDefault[];
  /**
   * The tax-free mileage rate for one's own car (P2.5), a guide when the
   * board decides the club's rate: minor units per `per` (SE: per mil of
   * 10 km; NO: per km), for the income year.
   */
  mileageRate?: MileageRate;
  /**
   * Volunteer duties (P2.6, ADR 0050 amendment): whether a duty may leave an
   * adult alone with children. Required: every pack takes a stand; a club may
   * forbid it where its pack allows it, never the reverse.
   */
  dutyRules: DutyRules;
  /** Bookkeeping (P3.5, ADR 0063): currencies, method, locking, retention, series, VAT, charts. */
  accounting: AccountingRules;
  /**
   * Member fees and invoices (P3.7): the payment reference, account kinds,
   * due days, reminders and the largest reminder fee. None: the pack's clubs
   * cannot invoice.
   */
  invoicing?: InvoicingRules;
  /** Team cash desks (P3.8): the default categories. None: the club adds its own. */
  cashDesks?: CashDeskRules;
  /** Club budgets (P3.10): the adopting body and the default categories. */
  budgets: BudgetRules;
  /** Paying people: account kinds and payment files (P3.9); none: by hand without accounts. */
  payouts?: PayoutRules;
}

export interface DataProtectionRules {
  /** The supervisory authority: where to complain, and where an officer is notified. */
  authority: { name: string; url: string; address: string };
  /** Calendar months the club has to answer (GDPR art. 12(3)). */
  answerMonths: number;
}

export interface DutyRules {
  aloneWithChildren: "forbidden" | "allowed";
}

export interface MileageRate {
  amountMinor: number;
  per: "mil" | "km";
  year: number;
}

/** A mileage rate in minor units per kilometre (the unit the club's setting is in). */
export function mileageRatePerKm(rate: MileageRate): number {
  return rate.per === "mil" ? rate.amountMinor / 10 : rate.amountMinor;
}

/** Age reached during the calendar year of `date` (how grant rules count ages). */
export function ageInYear(birthDate: string, date: string): number {
  return Number(date.slice(0, 4)) - Number(birthDate.slice(0, 4));
}

/** Shared helper: builds isValid/normalize from parse. */
export function personalIdFormat(
  parse: (input: string, today?: Date) => ParsedPersonalId | null,
): PersonalIdFormat {
  return {
    parse,
    isValid: (input, today) => parse(input, today) !== null,
    normalize: (input, today) => parse(input, today)?.normalized ?? null,
  };
}

/** True if year/month/day form a real calendar date. */
export function isCalendarDate(year: number, month: number, day: number): boolean {
  if (month < 1 || month > 12 || day < 1) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

export const isoDate = (year: number, month: number, day: number): string =>
  `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;

/** Easter Sunday (Gregorian, anonymous algorithm) as UTC midnight. */
export function easterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(year, month - 1, day));
}

/** The ISO date `days` after (or before) a UTC date. */
export function addDays(date: Date, days: number): string {
  return new Date(date.getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

/** The first date from `from` (month, day) that falls on an ISO weekday (1 Monday … 7 Sunday). */
export function firstWeekdayFrom(
  year: number,
  month: number,
  day: number,
  weekday: number,
): string {
  const start = new Date(Date.UTC(year, month - 1, day));
  const current = start.getUTCDay() === 0 ? 7 : start.getUTCDay();
  return addDays(start, (weekday - current + 7) % 7);
}
