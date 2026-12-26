// SPDX-License-Identifier: AGPL-3.0-only
// Which game forms belong to which profile (ADR 0073 decision 6 and its
// amendment). A form says its sport in words, as a profile does, and so do a
// club's own; what they are called in our languages is listed here. Nothing
// else asks which sport it is.

import type { MatchFormatCopy } from "../matches/formats.ts";
import type { ActivityProfileContent } from "./profile.ts";

/** What the sports of the shipped profiles are called, in lower case. */
const SPELLINGS: Readonly<Record<string, readonly string[]>> = {
  football: ["fotboll", "fotball", "football", "soccer"],
  floorball: ["innebandy", "innebandi", "floorball"],
  handball: ["handboll", "håndball", "handball"],
  ice_hockey: ["ishockey", "ice hockey", "ice-hockey"],
  basketball: ["basket", "basketboll", "basketball"],
  volleyball: [
    "volleyboll",
    "volleyball",
    "beachvolley",
    "beachvolleyboll",
    "beachvolleyball",
    "beach volley",
    "beach volleyball",
    "sandvolleyball",
    "kidsvolley",
  ],
};

/** The key of the shipped profile a sport's name stands for; null: another, or none. */
export function sportKeyOf(name: string | null | undefined): string | null {
  const wanted = name?.trim().toLowerCase();
  if (!wanted) return null;
  return Object.keys(SPELLINGS).find((key) => SPELLINGS[key]!.includes(wanted)) ?? null;
}

/** Whether the profile is a sport's, shipped or a club's own: only those have game forms. */
export const isSport = (profile: Pick<ActivityProfileContent, "family"> | undefined): boolean =>
  profile?.family === "sport";

/** Nothing chosen, or the profile for groups that are nothing in particular. */
export const isGeneral = (profile: { key: string | null }): boolean => profile.key === "general";

/** "Another sport": the shipped profile that names no sport, which own ones start from. */
export const isAnotherSport = (profile: { key: string | null }): boolean => profile.key === "sport";

type Profile = Pick<ActivityProfileContent, "family" | "sport">;
type Form = Pick<MatchFormatCopy, "sport">;

/**
 * Whether a team with the profile can play the form. The general profile says
 * no sport, so all can be; a sport has its own forms and the club's of a
 * sport we do not know (futsal in a football team); music has none.
 */
export function formSuits(profile: Profile, form: Form): boolean {
  if (profile.family === "general") return true;
  if (profile.family !== "sport") return false;
  const sport = sportKeyOf(form.sport);
  return sport === null || sport === sportKeyOf(profile.sport);
}

/**
 * The form of a sport that has only one of the shipped (floorball): what a
 * team of it plays without choosing.
 */
export function onlyFormOf<T extends { format: Form }>(
  profile: Profile,
  shipped: readonly T[],
): T | null {
  const sport = profile.family === "sport" ? sportKeyOf(profile.sport) : null;
  const mine = sport ? shipped.filter((f) => sportKeyOf(f.format.sport) === sport) : [];
  return mine.length === 1 ? mine[0]! : null;
}

/**
 * The shipped profile a group's own things are looked up under (the training
 * library's filter); null: none, so nothing is left out.
 */
export function shippedKeyOf(profile: { key: string | null }, sport: string | null): string | null {
  const { key } = profile;
  return key && key !== "general" && key !== "sport" ? key : sportKeyOf(sport);
}
