// SPDX-License-Identifier: AGPL-3.0-only
// Message catalogues (ICU message format, nested by namespace) and locale
// negotiation. The web app reads them through next-intl; the API uses the
// problem titles. Swedish and English are complete (CI test); Norwegian
// (bokmål) falls back to English for missing keys.

import { PRODUCT_NAME, PRODUCT_NAME_PATTERN } from "@laganda/shared/product-name";

import en from "../messages/en.json" with { type: "json" };
import nb from "../messages/nb.json" with { type: "json" };
import sv from "../messages/sv.json" with { type: "json" };

export const SUPPORTED_LOCALES = ["sv", "en", "nb"] as const;
export type Locale = (typeof SUPPORTED_LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";
/** Catalogues that must have every key (the others fall back to English). */
export const COMPLETE_LOCALES: readonly Locale[] = ["sv", "en"];

export type Messages = typeof en;
/** A nested catalogue; `nb` may lack keys. */
export interface Catalogue {
  [key: string]: string | Catalogue;
}
/** The catalogues as written, with `{product}` where a message names the product. */
export const templates: Readonly<Record<Locale, Catalogue>> = { en, sv, nb };

// --- The product's name (ADR 0071) ---------------------------------------------------
// Messages name the product as {product}. It is filled in here, once per
// language, so no caller that formats a message has to pass it.

let product: string = PRODUCT_NAME;
const filled = new Map<Locale, Catalogue>();
const merged = new Map<Locale, Catalogue>();

/** The name this installation shows: "Laganda", or PRODUCT_NAME from the environment. */
export const productName = (): string => product;

/** Set at start-up by the API, the worker, the web and the app. */
export function setProductName(name: string): void {
  if (name === product) return;
  if (!PRODUCT_NAME_PATTERN.test(name)) throw new Error("not a valid product name");
  product = name;
  filled.clear();
  merged.clear();
}

function fillProduct(catalogue: Catalogue): Catalogue {
  return Object.fromEntries(
    Object.entries(catalogue).map(([key, value]): [string, string | Catalogue] => [
      key,
      typeof value === "string" ? value.replaceAll("{product}", product) : fillProduct(value),
    ]),
  );
}

function catalogueOf(locale: Locale): Catalogue {
  let catalogue = filled.get(locale);
  if (!catalogue) filled.set(locale, (catalogue = fillProduct(templates[locale])));
  return catalogue;
}

/** The catalogues with the product's name filled in. */
export const catalogues: Readonly<Record<Locale, Catalogue>> = {
  get en() {
    return catalogueOf("en");
  },
  get sv() {
    return catalogueOf("sv");
  },
  get nb() {
    return catalogueOf("nb");
  },
};

type Leaves<T, Prefix extends string = ""> = {
  [K in keyof T & string]: T[K] extends string ? `${Prefix}${K}` : Leaves<T[K], `${Prefix}${K}.`>;
}[keyof T & string];
/** A message's full key, e.g. "problem.not-found" or "nav.home". */
export type MessageKey = Leaves<Messages>;

/**
 * A supported locale for a language tag ("sv-SE" → "sv"; Norwegian "no",
 * "nn" and "nb-NO" → "nb"), or null.
 */
export function localeOf(tag: string | null | undefined): Locale | null {
  const language = tag?.trim().toLowerCase().split(/[-_]/)[0] ?? "";
  if (language === "no" || language === "nn") return "nb";
  return SUPPORTED_LOCALES.find((locale) => locale === language) ?? null;
}

/** Picks the best supported locale from an Accept-Language header (RFC 9110 q-values). */
export function negotiateLocale(acceptLanguage: string | undefined): Locale {
  if (!acceptLanguage) return DEFAULT_LOCALE;
  const ranked = acceptLanguage
    .split(",")
    .map((part, index) => {
      const [tag = "", ...params] = part.trim().split(";");
      const q = params.map((p) => /^\s*q=([0-9.]+)\s*$/.exec(p)?.[1]).find((v) => v !== undefined);
      return { tag: tag.trim(), q: q === undefined ? 1 : Number(q), index };
    })
    .filter((entry) => entry.tag !== "" && entry.q > 0)
    .sort((a, b) => b.q - a.q || a.index - b.index);
  for (const { tag } of ranked) {
    const match = localeOf(tag);
    if (match) return match;
  }
  return DEFAULT_LOCALE;
}

/** Every key of a nested catalogue, dotted. */
export function keysOf(catalogue: Catalogue, prefix = ""): string[] {
  return Object.entries(catalogue).flatMap(([key, value]) =>
    typeof value === "string" ? [`${prefix}${key}`] : keysOf(value, `${prefix}${key}.`),
  );
}

function lookup(catalogue: Catalogue, key: string): string | undefined {
  // Namespaces are the dotted prefix; the last segment is the message (it may contain hyphens).
  let node: string | Catalogue | undefined = catalogue;
  for (const part of key.split(".")) {
    if (typeof node !== "object") return undefined;
    node = node[part];
  }
  return typeof node === "string" ? node : undefined;
}

/** The catalogue with English filled in for missing keys (for `nb`). */
export function withFallback(locale: Locale): Catalogue {
  if (COMPLETE_LOCALES.includes(locale)) return catalogues[locale];
  const merge = (base: Catalogue, over: Catalogue): Catalogue =>
    Object.fromEntries(
      Object.entries(base).map(([key, value]): [string, string | Catalogue] => {
        const own = over[key];
        if (typeof value === "string") return [key, typeof own === "string" ? own : value];
        return [key, merge(value, typeof own === "object" ? own : {})];
      }),
    );
  let catalogue = merged.get(locale);
  if (!catalogue) {
    merged.set(locale, (catalogue = merge(catalogues[DEFAULT_LOCALE], catalogues[locale])));
  }
  return catalogue;
}

/** Namespaces whose keys are the values of an API enum (roles, group kinds, ...). */
export type EnumNamespace =
  | "clubLook.variants"
  | "training.kinds"
  | "training.statuses"
  | "training.tags"
  | "training.languages"
  | "training.licences"
  | "training.licenceShort"
  | "training.licenceMeaning"
  | "training.report.reasons"
  | "matchRules.texts"
  | "matchRules.groups"
  | "matchRules.headings"
  | "matches.series"
  | "profiles.families"
  | "profiles.names"
  | "profiles.kinds"
  | "profiles.wordOne"
  | "profiles.wordMany"
  | "profiles.toolNames"
  | "profiles.toolIntros"
  | "profiles.fields"
  | "profiles.choices"
  | "profiles.bases"
  | "profiles.fieldTargets"
  | "profiles.fieldTypes"
  | "profiles.fieldReaders"
  | "accounting.tabs"
  | "fees.tabs"
  | "automations.triggers"
  | "automations.sentenceTriggers"
  | "automations.actions"
  | "automations.reasons"
  | "automations.categories"
  | "automations.runStatus"
  | "automations.appletStatus"
  | "automations.conditions"
  | "automations.variables"
  | "automations.parameterKinds"
  | "automations.decisions"
  | "automations.languages"
  | "automations.examples"
  | "fees.status"
  | "fees.runStatus"
  | "fees.exportKinds"
  | "fees.invoiceKinds"
  | "fees.kinds"
  | "fees.periods"
  | "fees.groupings"
  | "fees.discounts"
  | "fees.sources"
  | "fees.groupStates"
  | "fees.referenceKinds"
  | "fees.pdf.accountKinds"
  | "payments.status"
  | "payments.attempt"
  | "payments.methods"
  | "payments.fee"
  | "payments.refundStatus"
  | "payments.reason"
  | "accounting.accountKinds"
  | "accounting.postingRoles"
  | "accounting.chart.kindHint"
  | "accounting.chart.notices"
  | "accounting.objects.notices"
  | "accounting.yearStatuses"
  | "accounting.methods"
  | "accounting.voucherStatuses"
  | "accounting.rateSources"
  | "accounting.locking.rules"
  | "accounting.locking.countryDefault"
  | "accounting.reports.names"
  | "budgets.statuses"
  | "budgets.bodies"
  | "budgets.sources"
  | "budgets.papers.kinds"
  | "accounting.yearPage.explain"
  | "accounting.yearPage.closeHint"
  | "accounting.yearPage.notices"
  | "accounting.adoption.bodies"
  | "accounting.adoption.discharges"
  | "accounting.adoption.dischargeResult"
  | "accounting.reopening.statuses"
  | "accounting.reopening.decisions"
  | "accounting.signerRoles"
  | "fieldErrors"
  | "notifyCategories"
  | "carpool.transportModes"
  | "carpool.directions"
  | "duties.childContacts"
  | "duties.swapKinds"
  | "duties.visibilities"
  | "expenses.statuses"
  | "expenses.kinds"
  | "expenses.account.kinds"
  | "payouts.statuses"
  | "payouts.itemStatuses"
  | "payouts.methods"
  | "payouts.notes"
  | "duties.buyout.statuses"
  | "fees.credits.sources"
  | "notifications.emailModes"
  | "notifications.platforms"
  | "roles"
  | "functions"
  | "kinds"
  | "membershipStatus"
  | "guardianKinds"
  | "genders"
  | "locales"
  | "joinPolicies"
  | "joinRequestStatus"
  | "invitationKinds"
  | "invitationStates"
  | "creationStatus"
  | "joinErrors"
  | "membershipTypes"
  | "consentPurposes"
  | "memberExports.status"
  | "memberExport.columns"
  | "guardianRights"
  | "duplicateReasons"
  | "memberImport.status"
  | "memberImport.counts"
  | "memberImport.fields"
  | "memberImport.guardianFields"
  | "memberImport.rowStatus"
  | "memberImport.issues"
  | "memberImport.resolution"
  | "activityKinds"
  | "homeAway"
  | "responseModes"
  | "responseStatus"
  | "attendanceStatus"
  | "grantHints.lok"
  | "grants.statuses"
  | "backgroundChecks.saved"
  | "backgroundChecks.statuses"
  | "backgroundChecks.categories"
  | "backgroundChecks.methods"
  | "backgroundChecks.levels"
  | "programmes.warnings"
  | "programmes.refusals"
  | "programmes.saved"
  | "plugins.dataFields"
  | "plugins.capabilities"
  | "events.waitlistModes"
  | "events.questionTypes"
  | "events.registrationStatus"
  | "groupForm.genderCategories"
  | "groupForm.admissionModes"
  | "history.closedReasons"
  | "history.priorityReasons"
  | "waitlist.statuses"
  | "waitlist.removalReasons"
  | "documents.states"
  | "announcements.statuses"
  | "waitlist.decisionKinds"
  | "calendar.ui.scopes"
  | "protection.sources"
  | "protection.viewers"
  | "protection.viewerRoles"
  | "billing.saved"
  | "billing.statuses"
  | "billing.features"
  | "billing.invoiceStatuses"
  | "billing.vatNotes"
  | "billing.methods"
  | "billing.ops.reasons"
  | "chat.system"
  | "chat.reasons"
  | "chat.pushSettings"
  | "chat.visibilityShort"
  | "chat.reportReasons"
  | "safeguarding.outcomes"
  | "safeguarding.statuses"
  | "dataProtection.kinds"
  | "dataProtection.states"
  | "dataProtection.myStates"
  | "dataProtection.outcomes"
  | "dataProtection.empty"
  | "dataProtection.conflicts"
  | "governing.seriesKinds"
  | "governing.statuses"
  | "governing.signerRoles"
  | "governing.decisionBodies"
  | "meetings.statuses"
  | "tasks.statuses"
  | "dietary.choices"
  | "matches.formats"
  | "matches.positionLabels"
  | "matches.positionNames"
  | "matches.status"
  | "matches.admin.pitches"
  | "cashDesks.kinds"
  | "cashDesks.receiptStates"
  | "cashDesks.holdings"
  | "cashDesks.shareStates"
  | "cashDesks.contributionStatuses"
  | "facilities.purposes"
  | "facilities.statuses"
  | "publicSite.kinds"
  | "publicPosts.statuses"
  | "publicPosts.reasons"
  | "publicPosts.pictures.held"
  | "publicPosts.appearances.kinds"
  // The operator console (P3.26).
  | "audit.actions"
  | "ops.nav.groups"
  | "ops.nav.links"
  | "ops.overview"
  | "ops.issues"
  | "ops.fine"
  | "ops.accessStates"
  | "ops.club.done"
  | "ops.club.access.set"
  | "ops.jobs.done"
  | "ops.jobs.causes"
  | "ops.jobs.channels"
  | "ops.backups.kinds"
  | "ops.backups.warnings"
  | "ops.capabilities"
  | "ops.capabilityHelp"
  | "ops.operators.done"
  | "ops.testUsers.done";

/**
 * The message key for an enum value from the API. A newer server may send a
 * value this client does not know yet (ADR 0029): it is shown as "Other",
 * never as a raw key or an error.
 */
export function enumKey(namespace: EnumNamespace, value: string): MessageKey {
  const key = `${namespace}.${value}`;
  return (
    lookup(catalogues[DEFAULT_LOCALE], key) === undefined ? "common.other" : key
  ) as MessageKey;
}

export function translate(locale: Locale, key: MessageKey): string {
  return lookup(catalogues[locale], key) ?? lookup(catalogues[DEFAULT_LOCALE], key) ?? key;
}

/** A message with `{name}` placeholders filled in (plain values only; the web app uses next-intl for ICU). */
export function format(
  locale: Locale,
  key: MessageKey,
  values: Readonly<Record<string, string | number>> = {},
): string {
  return translate(locale, key).replace(/\{([A-Za-z0-9_]+)\}/g, (whole, name: string) =>
    name in values ? String(values[name]) : whole,
  );
}
