// SPDX-License-Identifier: AGPL-3.0-only
// Who may be shown on a public page, and as what (P3.11, ADR 0077, decisions
// 4, 5 and 7), as pure functions. `app.publishable_people` is the same rule
// in SQL and what queries start from; a test compares the two.

import type { ConsentPurpose, ConsentSource } from "../domain/core.ts";

/** The purposes that make somebody visible to everyone. */
export const PUBLICATION_PURPOSES = [
  "name_publication",
  "photo_publication",
  "contact_publication",
] as const satisfies readonly ConsentPurpose[];
export type PublicationPurpose = (typeof PUBLICATION_PURPOSES)[number];

export const isPublicationPurpose = (purpose: string): purpose is PublicationPurpose =>
  (PUBLICATION_PURPOSES as readonly string[]).includes(purpose);

export interface PublicationAges {
  consentAge: number;
  publicationAge: number;
  adultAge: number;
}

/** The open consent's part of the question. */
export interface PublicationConsent {
  /** Who gave it: the person, a guardian, or the club from a paper form. */
  source: ConsentSource;
  /** A full guardian has said yes beside the person's own. */
  guardianConfirmed: boolean;
  /** A guardian said no last and has not said yes again. */
  withdrawnByGuardian: boolean;
}

export interface PublicationFacts {
  /** Protected by either flag. */
  protected: boolean;
  /** Now a member, leader or office-holder of the club. */
  inClub: boolean;
  /** Whole years in the club's time zone; null: unknown, which counts as a child. */
  age: number | null;
  consent: PublicationConsent | null;
}

/** Whose yes is missing, or null when the consent is complete for the age. */
export function missingYes(
  consent: PublicationConsent | null,
  age: number | null,
  purpose: PublicationPurpose,
  ages: PublicationAges,
): "person" | "guardian" | null {
  const adult = age !== null && age >= ages.adultAge;
  const own = consent !== null && consent.source !== "guardian";
  if (adult || purpose === "contact_publication") return own ? null : "person";
  if (age === null || age < ages.consentAge) {
    return consent &&
      !consent.withdrawnByGuardian &&
      (consent.source !== "self" || consent.guardianConfirmed)
      ? null
      : "guardian";
  }
  if (!own) return "person";
  if (consent.withdrawnByGuardian) return "guardian";
  return age < ages.publicationAge && !consent.guardianConfirmed ? "guardian" : null;
}

/** Decisions 4 and 5: may this person be shown for this purpose now? */
export function mayBePublished(
  facts: PublicationFacts,
  purpose: PublicationPurpose,
  ages: PublicationAges,
): boolean {
  if (facts.protected || !facts.inClub || !facts.consent) return false;
  if (purpose === "contact_publication" && (facts.age === null || facts.age < ages.adultAge)) {
    return false;
  }
  return missingYes(facts.consent, facts.age, purpose, ages) === null;
}

/** What the database gives of a person who may be shown. */
export interface PublishablePerson {
  givenName: string;
  /** Null for a child: it does not leave the database. */
  familyName: string | null;
  child: boolean;
}

/**
 * Decision 7: a child's first name, an adult's full name. Two children with
 * the same first name get no initial; their jersey numbers tell them apart.
 */
export function publicName(person: PublishablePerson): string {
  const name = person.child
    ? person.givenName
    : [person.givenName, person.familyName].filter(Boolean).join(" ");
  return name.trim();
}
