// SPDX-License-Identifier: AGPL-3.0-only
// Who may give and withdraw a consent (P1.8a, ADR 0041), as pure functions:
// - the person themselves from the country pack's consent age;
// - a full guardian (parent, legal guardian with act_on_behalf) gives for a
//   ward below the consent age and withdraws until the adult age; a consent
//   given before the consent age stays until someone withdraws it;
// - registrars and club managers record a paper consent (with a note) and
//   withdraw on request;
// - nobody gives a purpose the club does not ask for, or a photo, video,
//   streaming or contact purpose for a protected person;
// - what everyone may read on the club's page (P3.11, ADR 0077, decision 5):
//   from the consent age the person's own yes counts, also where a guardian
//   gave one before; a guardian says yes too up to the publication age, and
//   after a guardian's no until the person is an adult. A function in the
//   club's public contacts is only an adult's.

import { ageOn, type AgeRules } from "@laganda/country-packs";
import {
  type ConsentPurpose,
  type ConsentSource,
  DEFAULT_CONSENT_TEXT_VERSIONS,
  isPublicationPurpose,
  missingYes,
  PROTECTED_INAPPLICABLE_PURPOSES,
} from "@laganda/shared";

export type ConsentCaller = "self" | "guardian" | "admin";

export interface ConsentFacts {
  purpose: ConsentPurpose;
  /** The club asks for this purpose. */
  asked: boolean;
  /** Effective protected identity of the person in the club. */
  protected: boolean;
  /** Birth date of the person (null: unknown, treated as an adult). */
  birthDate: string | null;
  ageRules: AgeRules;
  /** An open consent exists. */
  open: boolean;
  /** Of the open consent, for the purposes of the public page. */
  openConsent?: OpenPublication | null;
}

/** What the open consent says about publication. */
export interface OpenPublication {
  source: ConsentSource;
  guardianConfirmed: boolean;
  withdrawnByGuardian: boolean;
}

const ageOf = (birthDate: string | null, now: Date) => (birthDate ? ageOn(birthDate, now) : null);

/** A function of the club (contact_publication) is an adult's, and the age must be known. */
export function isForAge(
  purpose: ConsentPurpose,
  birthDate: string | null,
  ageRules: AgeRules,
  now: Date = new Date(),
): boolean {
  const age = ageOf(birthDate, now);
  return purpose !== "contact_publication" || (age !== null && age >= ageRules.adultAge);
}

/** Whose yes an open consent for the public page still lacks; null: none, or another purpose. */
export function waitingFor(
  facts: Pick<ConsentFacts, "purpose" | "birthDate" | "ageRules" | "openConsent">,
  now: Date = new Date(),
): "person" | "guardian" | null {
  if (!isPublicationPurpose(facts.purpose) || !facts.openConsent) return null;
  return missingYes(facts.openConsent, ageOf(facts.birthDate, now), facts.purpose, facts.ageRules);
}

/**
 * A guardian's yes beside the person's own: where it is missing. That another
 * guardian said no last is the service's question.
 */
export const mayConfirm = (
  caller: ConsentCaller,
  facts: Pick<
    ConsentFacts,
    "purpose" | "birthDate" | "ageRules" | "openConsent" | "asked" | "protected"
  >,
  now: Date = new Date(),
): boolean =>
  caller === "guardian" &&
  facts.asked &&
  isApplicable(facts.purpose, facts.protected) &&
  waitingFor(facts, now) === "guardian";

export const isApplicable = (purpose: ConsentPurpose, isProtected: boolean) =>
  !(isProtected && (PROTECTED_INAPPLICABLE_PURPOSES as readonly string[]).includes(purpose));

export function consentRights(
  caller: ConsentCaller,
  facts: ConsentFacts,
  now: Date = new Date(),
): { mayGive: boolean; mayWithdraw: boolean } {
  const age = facts.birthDate ? ageOn(facts.birthDate, now) : Number.POSITIVE_INFINITY;
  // A guardian's yes from before the consent age waits for the person's own.
  const closed = facts.open && waitingFor(facts, now) !== "person";
  const canGive =
    facts.asked &&
    isApplicable(facts.purpose, facts.protected) &&
    isForAge(facts.purpose, facts.birthDate, facts.ageRules, now) &&
    !closed;
  switch (caller) {
    case "self":
      return {
        mayGive: canGive && age >= facts.ageRules.consentAge,
        mayWithdraw: facts.open && age >= facts.ageRules.consentAge,
      };
    case "guardian":
      return {
        mayGive: canGive && age < facts.ageRules.consentAge,
        mayWithdraw: facts.open && age < facts.ageRules.adultAge,
      };
    case "admin":
      return { mayGive: canGive, mayWithdraw: facts.open };
  }
}

/** Why giving is refused (a domain error code), or null if allowed. */
export function giveRefusal(
  caller: ConsentCaller,
  facts: Omit<ConsentFacts, "open">,
  now: Date = new Date(),
): "consent_purpose_not_asked" | "consent_not_applicable" | "consent_age_required" | null {
  if (!facts.asked) return "consent_purpose_not_asked";
  if (!isApplicable(facts.purpose, facts.protected)) return "consent_not_applicable";
  if (!isForAge(facts.purpose, facts.birthDate, facts.ageRules, now)) return "consent_age_required";
  if (caller === "admin") return null;
  const { mayGive } = consentRights(caller, { ...facts, open: false }, now);
  return mayGive ? null : "consent_age_required";
}

/** The current text version of a purpose: the club's latest, else the platform default. */
export function currentTextVersion(purpose: ConsentPurpose, clubVersion: number | null): string {
  return clubVersion ? `club:${clubVersion}` : `default:${DEFAULT_CONSENT_TEXT_VERSIONS[purpose]}`;
}
