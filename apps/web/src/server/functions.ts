// SPDX-License-Identifier: AGPL-3.0-only
// The functions a person may use where they are: in the chosen club, or in
// all their clubs after "Alla föreningar". Read once, when the search is
// first used; the same permissions as the menu, and the API's answer about
// each group. The pages check again.

import {
  type EntitlementFeature,
  GROUP_KINDS_WITH_REACH,
  GROUP_KINDS_WITHOUT_ACTIVITIES,
  type MyGroupPermissions,
} from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import type { FunctionIndex } from "../components/function-search/match.ts";
import { opsPages } from "../components/ops.tsx";
import {
  getClub,
  getEntitlements,
  getMe,
  getMyClubs,
  getMyGroupPermissions,
  getOpsOverview,
} from "./data.ts";
import { type FunctionEntry, type FunctionKey, FUNCTIONS } from "./function-catalogue.ts";

type GroupItem = MyGroupPermissions["items"][number];

export interface ClubToSearch {
  id: string;
  name: string;
  permissions: readonly string[];
  /** Null: not to be read (a child's club): no restriction, and hardly any permission. */
  features: Readonly<Partial<Record<EntitlementFeature, boolean>>> | null;
  billing: boolean;
  groups: readonly GroupItem[];
}

const quietly = <T>(read: Promise<T>): Promise<T | null> => read.catch(() => null);

export function kindFits(kinds: FunctionEntry["kinds"], kind: GroupItem["kind"]): boolean {
  if (kinds === "teams") return !GROUP_KINDS_WITHOUT_ACTIVITIES.includes(kind);
  if (kinds === "reach") return GROUP_KINDS_WITH_REACH.includes(kind);
  if (kinds === "collection") return kind === "collection";
  if (kinds === "tree") return kind !== "collection";
  return true;
}

const inUse = (club: ClubToSearch, feature: FunctionEntry["feature"]): boolean =>
  !feature ||
  (feature === "billing" ? club.billing : (club.features?.[feature] ?? club.features === null));

/** Where a function can be done, of these clubs and their groups; null: it is the person's own. */
export function placesOf(
  entry: FunctionEntry,
  clubs: readonly ClubToSearch[],
): { id: string; clubId: string; name: string }[] | null {
  const may = (permissions: readonly string[]) =>
    !entry.any || [...entry.any].some((p) => permissions.includes(p));
  if (entry.href.includes("[groupId]")) {
    return clubs
      .filter((club) => inUse(club, entry.feature))
      .flatMap((club) =>
        club.groups
          .filter(
            (g) =>
              may(g.permissions) &&
              kindFits(entry.kinds, g.kind) &&
              (!entry.tool || g.tools.includes(entry.tool)),
          )
          .map((g) => ({ id: g.groupId, clubId: club.id, name: g.name })),
      );
  }
  if (entry.href.includes("[clubId]")) {
    return clubs
      .filter((club) => inUse(club, entry.feature) && may(club.permissions))
      .map((club) => ({ id: club.id, clubId: club.id, name: club.name }));
  }
  return null;
}

export const addressOf = (entry: FunctionEntry, place: { id: string; clubId: string }): string =>
  entry.href.replaceAll("[groupId]", place.id).replaceAll("[clubId]", place.clubId);

/** All of a club's groups with what the person may do in them (pages of 200). */
async function groupsOf(clubId: string): Promise<GroupItem[]> {
  const items: GroupItem[] = [];
  let cursor: string | null = null;
  do {
    const page: MyGroupPermissions | null = await quietly(getMyGroupPermissions(clubId, cursor));
    items.push(...(page?.items ?? []));
    cursor = page?.nextCursor ?? null;
  } while (cursor);
  return items;
}

/** At most this many clubs at once, for someone who has chosen them all. */
const CLUBS_READ = 6;

/** The chosen club, or all of the person's; what they may do there. */
export async function clubsToSearch(clubId: string | null): Promise<ClubToSearch[]> {
  const mine = (await getMyClubs()).clubs.map((c) => ({
    id: c.club.id,
    name: c.club.name,
    permissions: c.permissions,
  }));
  let clubs = clubId ? mine.filter((c) => c.id === clubId) : mine;
  if (clubId && clubs.length === 0) {
    // A child's club: what everyone in it may read.
    const other = await quietly(getClub(clubId));
    if (other) clubs = [{ id: other.id, name: other.name, permissions: ["club.read"] }];
  }
  return Promise.all(
    clubs.slice(0, CLUBS_READ).map(async (club) => {
      const [entitlements, groups] = await Promise.all([
        quietly(getEntitlements(club.id)),
        groupsOf(club.id),
      ]);
      return {
        ...club,
        features: entitlements?.features ?? null,
        billing: entitlements?.billingEnabled === true,
        groups,
      };
    }),
  );
}

/** The console's pages this operator's capabilities open; none for everyone else. */
async function operatorPages(): Promise<ReadonlySet<string>> {
  if (!(await getMe()).operator) return new Set();
  const overview = await quietly(getOpsOverview());
  if (!overview) return new Set();
  return new Set(["/ops", ...opsPages(overview).flatMap((g) => g.links.map((l) => l.href))]);
}

export async function functionIndex(clubId: string | null): Promise<FunctionIndex> {
  const [t, clubs] = await Promise.all([getTranslations(), clubsToSearch(clubId)]);
  const operator = await operatorPages();
  const places: { id: string; name: string }[] = [];
  const numbers = new Map<string, number>();
  const number = (place: { id: string; name: string; clubId: string }): number => {
    const known = numbers.get(place.id);
    if (known !== undefined) return known;
    const club = clubs.length > 1 ? clubs.find((c) => c.id === place.clubId)?.name : undefined;
    places.push({
      id: place.id,
      name: club && place.id !== place.clubId ? `${place.name} · ${club}` : place.name,
    });
    numbers.set(place.id, places.length - 1);
    return places.length - 1;
  };
  const items: FunctionIndex["items"][number][] = [];
  for (const [key, value] of Object.entries(FUNCTIONS)) {
    const id = key as FunctionKey;
    const entry: FunctionEntry = value;
    if (entry.operator && !operator.has(entry.href)) continue;
    const where = placesOf(entry, clubs);
    if (where?.length === 0) continue;
    const text = {
      id,
      title: t(`functionSearch.items.${id}.title`),
      words: t(`functionSearch.items.${id}.words`),
    };
    if (!where) {
      const about = t(entry.operator ? "functionSearch.operator" : "functionSearch.mine");
      items.push({ ...text, href: entry.href, about });
      continue;
    }
    const inGroup = entry.href.includes("[groupId]");
    const several = where.length > 1;
    const path = entry.href
      .replaceAll(inGroup ? "[groupId]" : "[clubId]", "[place]")
      .replaceAll("[clubId]", clubs[0]?.id ?? "");
    items.push({
      ...text,
      href: several
        ? `/search?function=${id}${clubId ? `&club=${clubId}` : ""}`
        : addressOf(entry, where[0]!),
      about: several
        ? t(inGroup ? "functionSearch.chooseGroup" : "functionSearch.chooseClub")
        : // The chosen club is in the menu already.
          inGroup || clubs.length > 1
          ? where[0]!.name
          : "",
      ...(inGroup || several ? { in: where.map(number) } : {}),
      // An address with both the group and its club cannot be put together
      // in the browser when there are several clubs: it then asks.
      ...(inGroup && clubs.length > 1 && entry.href.includes("[clubId]") ? {} : { path }),
    });
  }
  return { places, items };
}
