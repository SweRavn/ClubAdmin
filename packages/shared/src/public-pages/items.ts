// SPDX-License-Identifier: AGPL-3.0-only
// What a club can show to everyone (P3.11, ADR 0077, decisions 1 and 2): one
// entry per public item. A new item is an entry here, a provider in the
// module that owns the data (apps/api, public-pages/public-content.ts) and a
// function in the database that returns its closed projection.

import type { Permission } from "../permissions.ts";

export const PUBLIC_CLUB_ITEMS = [
  "about",
  "news",
  "events",
  "groups",
  "open_places",
  "documents",
  "contacts",
] as const;
export type PublicClubItem = (typeof PUBLIC_CLUB_ITEMS)[number];

export const PUBLIC_GROUP_ITEMS = [
  "leaders",
  "squad",
  "results",
  "match_reports",
  "blog",
  "upcoming",
  "training_times",
] as const;
export type PublicGroupItem = (typeof PUBLIC_GROUP_ITEMS)[number];

export type PublicItemKey = PublicClubItem | PublicGroupItem;

/** What a children's group must choose between: who they are, or where they will be. */
export const PUBLIC_SHOWS = ["names", "times"] as const;
export type PublicShows = (typeof PUBLIC_SHOWS)[number];

export interface PublicItem {
  level: "club" | "group";
  /** Shown when the page is turned on, before anyone has chosen (club items only). */
  default: boolean;
  /**
   * Single things of the item have a mark of their own in `public_marks`:
   * shown only when marked (`opt_in`) or unless marked (`opt_out`).
   */
  marks: "opt_in" | "opt_out" | null;
  /** Who may mark one: this permission in one of its groups (or the club for the club's own). */
  markPermission: Permission | null;
  /** For a children's group: it names them, it tells where they will be, or neither. */
  children: PublicShows | null;
  /** Search engines may never index the item for a children's group (decision 22). */
  neverIndexedForChildren: boolean;
  /** Built in a later part: kept out of the settings until then. */
  available: boolean;
}

const club = (item: Partial<PublicItem> = {}): PublicItem => ({
  level: "club",
  default: false,
  marks: null,
  markPermission: null,
  children: null,
  neverIndexedForChildren: false,
  available: true,
  ...item,
});
const group = (item: Partial<PublicItem> = {}): PublicItem => ({ ...club(item), level: "group" });

export const PUBLIC_ITEMS: Readonly<Record<PublicItemKey, PublicItem>> = {
  about: club({ default: true }),
  // Part B.
  news: club({ neverIndexedForChildren: true, available: false }),
  events: club({ marks: "opt_in", markPermission: "group.public_page.manage" }),
  groups: club({
    default: true,
    marks: "opt_out",
    markPermission: "group.public_page.manage",
  }),
  open_places: club(),
  documents: club(),
  contacts: club({ default: true }),
  leaders: group(),
  squad: group({ children: "names", neverIndexedForChildren: true }),
  results: group({ marks: "opt_out", markPermission: "group.public_page.manage" }),
  // Part B.
  match_reports: group({ children: "names", neverIndexedForChildren: true, available: false }),
  blog: group({ children: "names", neverIndexedForChildren: true, available: false }),
  upcoming: group(),
  training_times: group({ children: "times" }),
};

/** Items whose single things can be marked. */
export const PUBLIC_MARK_ITEMS = ["groups", "events", "results"] as const;
export type PublicMarkItem = (typeof PUBLIC_MARK_ITEMS)[number];

/** Kinds of groups that have a page; boards, committees and collections have none. */
export const PUBLIC_GROUP_KINDS = [
  "section",
  "team",
  "training_group",
  "age_group",
  "other",
] as const;

/** RF: below this age sport is about effort and learning before results (a hint, not a rule). */
export const RESULTS_HINT_BELOW_AGE = 13;

export interface PublicBlock {
  key: PublicClubItem;
  shown: boolean;
}

/**
 * The blocks of the home page in order: the club's own order and choices,
 * then what the registry has that the club has not chosen about. Unknown keys
 * (of a later version) are left out.
 */
export function publicBlocks(chosen: readonly { key: string; shown: boolean }[]): PublicBlock[] {
  const known = new Set<string>(PUBLIC_CLUB_ITEMS);
  const seen = new Set<string>();
  const blocks: PublicBlock[] = [];
  for (const { key, shown } of chosen) {
    if (!known.has(key) || seen.has(key)) continue;
    seen.add(key);
    blocks.push({ key: key as PublicClubItem, shown });
  }
  for (const key of PUBLIC_CLUB_ITEMS) {
    if (!seen.has(key)) blocks.push({ key, shown: PUBLIC_ITEMS[key].default });
  }
  return blocks.filter((b) => PUBLIC_ITEMS[b.key].available);
}

export const PUBLIC_SQUADS = ["none", "adults", "all"] as const;
export type PublicSquads = (typeof PUBLIC_SQUADS)[number];
export const PUBLIC_POST_APPROVAL = ["team", "club"] as const;
export type PublicPostApproval = (typeof PUBLIC_POST_APPROVAL)[number];

/** Why a team's item that is turned on, or could be, is not shown. */
export const PUBLIC_ITEM_BLOCKS = ["club", "squads", "names_or_times"] as const;
export type PublicItemBlock = (typeof PUBLIC_ITEM_BLOCKS)[number];

/**
 * What stops a team from showing an item, or null: the club has not allowed
 * it, the club's rule for squads, or that children's names and coming times
 * are alternatives. `app.public_group_states` is the same rule in SQL (the
 * integration tests compare them).
 */
export function groupItemBlock(
  item: PublicGroupItem,
  rules: {
    allowed: readonly string[];
    squads: PublicSquads;
    childrens: boolean;
    shows: PublicShows;
  },
): PublicItemBlock | null {
  if (!rules.allowed.includes(item)) return "club";
  if (item === "squad") {
    if (rules.squads === "none" || (rules.squads === "adults" && rules.childrens)) return "squads";
  }
  // Reports and blog posts of a team that shows times are shown without names (part B).
  if (rules.childrens && (item === "squad" || item === "training_times")) {
    if (PUBLIC_ITEMS[item].children !== rules.shows) return "names_or_times";
  }
  return null;
}
