// SPDX-License-Identifier: AGPL-3.0-only
// The club a person chose, per person (not per browser), so the app opens
// there on every device; and whether they chose "all clubs" instead, which
// only the club switcher does (src/app/me/current-club). While a guardian
// views as a child, the choice is kept apart: the child's clubs are others.
// Only IDs are stored.

import { valkey } from "./valkey.ts";

/** Who chooses: the person logged in, and the child they view as. */
export interface Chooser {
  personId: string;
  viewingAs?: string | null | undefined;
}
export interface ClubChoice {
  clubId: string | null;
  /** "Alla föreningar"; `clubId` is then the club before that (language, time zone). */
  all: boolean;
}

const ALL = "all:";
const key = ({ personId, viewingAs }: Chooser) =>
  `web:last-club:${personId}${viewingAs ? `:${viewingAs}` : ""}`;
const ONE_YEAR_SECONDS = 365 * 24 * 3600;

export function parseChoice(stored: string | null): ClubChoice | null {
  if (!stored) return null;
  const all = stored.startsWith(ALL);
  return { clubId: (all ? stored.slice(ALL.length) : stored) || null, all };
}

/** What was chosen; viewing as a child without a choice of its own, the guardian's. */
export async function clubChoice(chooser: Chooser): Promise<ClubChoice | null> {
  try {
    const own = parseChoice(await valkey().get(key(chooser)));
    if (own || !chooser.viewingAs) return own;
    return parseChoice(await valkey().get(key({ personId: chooser.personId })));
  } catch {
    return null;
  }
}

export async function rememberClub(chooser: Chooser, clubId: string): Promise<void> {
  await valkey().set(key(chooser), clubId, "EX", ONE_YEAR_SECONDS);
}

export async function rememberAllClubs(chooser: Chooser): Promise<void> {
  const before = (await clubChoice(chooser))?.clubId ?? "";
  await valkey().set(key(chooser), `${ALL}${before}`, "EX", ONE_YEAR_SECONDS);
}
