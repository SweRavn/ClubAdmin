// SPDX-License-Identifier: AGPL-3.0-only
// The generated avatar shown when a person has no picture, or their picture
// is not shown to the viewer (P3.3, ADR 0061): the initials of the presented
// name on a colour chosen from the person's ID. Never from what the name
// means (gender, origin): the same person always gets the same colour, two
// people with the same name usually different ones. Web and app draw it
// alike from this function.

import type { PersonSummary } from "../auth/schemas.ts";
import type { Exactly } from "./person-label.ts";

/**
 * Twelve background colours, each with a contrast of at least 4.5:1 against
 * white text (WCAG AA for the initials), in both themes.
 */
export const AVATAR_COLORS = [
  "#1d4ed8",
  "#0f766e",
  "#b45309",
  "#7c3aed",
  "#be123c",
  "#15803d",
  "#0369a1",
  "#a21caf",
  "#c2410c",
  "#4338ca",
  "#047857",
  "#9f1239",
] as const;

/** The initials' colour on every background. */
export const AVATAR_FOREGROUND = "#ffffff";

export interface Avatar {
  /** One or two letters, upper case; "?" when the name is empty (an erased person). */
  initials: string;
  background: (typeof AVATAR_COLORS)[number];
  foreground: typeof AVATAR_FOREGROUND;
}

/** FNV-1a over the ID's characters: stable across platforms and releases. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
}

/** The first letter of a name part, a whole grapheme (Å, Ø, an accented letter). */
function firstLetter(part: string): string {
  const [first] = Array.from(part.trim().normalize("NFC"));
  return first ? first.toLocaleUpperCase() : "";
}

export function avatarFor<P extends PersonSummary>(person: Exactly<PersonSummary, P>): Avatar {
  const initials = firstLetter(person.givenName) + firstLetter(person.familyName);
  return {
    initials: initials || firstLetter(person.displayName) || "?",
    background: AVATAR_COLORS[hash(person.id.toLowerCase()) % AVATAR_COLORS.length]!,
    foreground: AVATAR_FOREGROUND,
  };
}
