// SPDX-License-Identifier: AGPL-3.0-only
// The texts of automations (P3.18, ADR 0066) for the API and the worker: a
// club's own templates in ICU message syntax with the trigger's variables
// only (`{club_name}`, `{person_givenName}`), checked when an applet is
// saved and filled when a message is sent or read. People's names are
// filled only when a recipient reads a message, through the presenter.

import type { Locale } from "@laganda/i18n";
import {
  AUTOMATION_LOCALES,
  AUTOMATION_PERSON_VARIABLES,
  AUTOMATION_VARIABLES,
  automationArgument,
  type AutomationLocale,
  type AutomationVariable,
} from "@laganda/shared";
import { IntlMessageFormat } from "intl-messageformat";

import { formatAmount, formatDay } from "./notifications.ts";

/** Text per language, as written by the club or in an applet. */
export type LocalizedText = { [L in AutomationLocale]?: string | undefined };

const ARGUMENTS = new Map<string, AutomationVariable>(
  AUTOMATION_VARIABLES.map((v) => [automationArgument(v), v]),
);

/** The variables a parsed template uses (argument names mapped back), unknown ones as written. */
function argumentsOf(parsed: IntlMessageFormat): string[] {
  const names = new Set<string>();
  const walk = (elements: unknown[]) => {
    for (const element of elements as {
      type: number;
      value?: unknown;
      options?: Record<string, { value: unknown[] }>;
    }[]) {
      // 0: literal, 7: a `#` in plural; every other element names an argument.
      if (typeof element.value === "string" && element.type !== 0 && element.type !== 7)
        names.add(element.value);
      for (const option of Object.values(element.options ?? {})) walk(option.value);
    }
  };
  walk(parsed.getAst());
  return [...names];
}

export type TemplateProblem = "syntax" | "unknown_variable" | "person_variable";

/**
 * What is wrong with a template, if anything: ICU syntax, a variable the
 * trigger does not offer, or a person's name where it is not allowed
 * (titles, announcements, chat posts, tasks).
 */
export function templateProblem(
  template: string,
  allowed: readonly AutomationVariable[],
  options: { persons: boolean },
): TemplateProblem | null {
  let parsed: IntlMessageFormat;
  try {
    parsed = new IntlMessageFormat(template, "en");
  } catch {
    return "syntax";
  }
  for (const name of argumentsOf(parsed)) {
    const variable = ARGUMENTS.get(name);
    if (!variable || !allowed.includes(variable)) return "unknown_variable";
    if (!options.persons && AUTOMATION_PERSON_VARIABLES.includes(variable))
      return "person_variable";
  }
  return null;
}

/**
 * The text in the locale, else in the club's language, else the first one
 * written (decision: a missing language falls back to the club's).
 */
export function pickText(
  text: LocalizedText | null | undefined,
  locale: Locale,
  clubLocale?: string | null,
): { text: string; locale: AutomationLocale } | null {
  if (!text) return null;
  const order = [locale, clubLocale, ...AUTOMATION_LOCALES].filter(
    (l): l is AutomationLocale =>
      typeof l === "string" && (AUTOMATION_LOCALES as readonly string[]).includes(l),
  );
  for (const l of order) {
    const value = text[l];
    if (value) return { text: value, locale: l };
  }
  return null;
}

/**
 * A template filled in: `values` by variable (club, group, role, event,
 * date, amount, link and, for a reader, person.givenName). A missing value
 * is empty; a template that no longer parses is returned as written.
 */
export function renderTemplate(
  template: string,
  locale: AutomationLocale,
  values: Partial<Record<AutomationVariable, string>>,
): string {
  const args: Record<string, string> = {};
  for (const variable of AUTOMATION_VARIABLES)
    args[automationArgument(variable)] = values[variable] ?? "";
  try {
    return String(new IntlMessageFormat(template, locale).format(args));
  } catch {
    return template;
  }
}

/** Every language of a text filled in (titles: no person variables). */
export function renderTexts(
  text: LocalizedText,
  valuesFor: (locale: AutomationLocale) => Partial<Record<AutomationVariable, string>>,
): LocalizedText {
  const out: LocalizedText = {};
  for (const locale of AUTOMATION_LOCALES) {
    const template = text[locale];
    if (template) out[locale] = renderTemplate(template, locale, valuesFor(locale));
  }
  return out;
}

/**
 * The values a run's variables are filled from, stored with its messages:
 * names of the club, a group, a role (in the club's language), an event,
 * an activity or a document, a date, an amount, a link and a watched
 * source's item or a grant. Never a person's name.
 */
export interface AutomationVars {
  club?: string;
  group?: string;
  role?: string;
  event?: string;
  activity?: string;
  document?: string;
  /** A calendar day (YYYY-MM-DD). */
  date?: string;
  amountMinor?: number;
  currency?: string;
  /** A path in the web app. */
  link?: string;
  /** A watched source's item (P3.19): its title, summary, link and the source's name. */
  itemTitle?: string;
  itemSummary?: string;
  itemLink?: string;
  source?: string;
  /** A grant's name in each language of its plugin (P3.10). */
  grant?: LocalizedText;
}

/** The variables' text in a locale (dates and amounts formatted for it). */
export function variableValues(
  vars: AutomationVars,
  locale: AutomationLocale,
  timeZone = "Europe/Stockholm",
): Partial<Record<AutomationVariable, string>> {
  return {
    "club.name": vars.club ?? "",
    "group.name": vars.group ?? "",
    "role.name": vars.role ?? "",
    "event.title": vars.event ?? "",
    "activity.title": vars.activity ?? "",
    "document.title": vars.document ?? "",
    date: vars.date ? formatDay(locale, `${vars.date}T12:00:00Z`, timeZone) : "",
    amount: formatAmount(locale, vars.amountMinor, vars.currency),
    link: vars.link ?? "",
    "item.title": vars.itemTitle ?? "",
    "item.summary": vars.itemSummary ?? "",
    "item.link": vars.itemLink ?? "",
    "source.name": vars.source ?? "",
    "grant.name": vars.grant?.[locale] ?? vars.grant?.en ?? "",
  };
}
