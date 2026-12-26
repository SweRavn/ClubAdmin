// SPDX-License-Identifier: AGPL-3.0-only
// Which club a page belongs to. The menu shows the club a person chose on
// every page (context.ts); a page that is about something in a club (a
// group, an activity, an invoice) says so here, and the menu follows there.
// Pages not listed belong to no club and keep the one that was chosen.
//
// A new page with an ID in its address: add it here, or to CHOSEN with the
// reason why it belongs to no club. club-of-page.test.ts walks every page
// and fails for one that is in neither.

import { isUuid } from "@laganda/shared";

/** Reads the club of a thing; the pages read the same through the same cache. */
export interface ClubReaders {
  group: (id: string) => Promise<{ clubId: string }>;
  activity: (id: string) => Promise<{ clubId: string }>;
  series: (id: string) => Promise<{ clubId: string }>;
  event: (id: string) => Promise<{ clubId: string }>;
  bookingRequest: (id: string) => Promise<{ clubId: string }>;
  publicPost: (id: string) => Promise<{ clubId: string }>;
}

type Rule =
  /** The ID in the address is the club's. */
  | "club"
  /** The club is in ?clubId=. */
  | "query"
  | keyof ClubReaders;

/** The start of an address, with [id] for the ID the rule reads → where the club is. */
export const CLUB_OF_PAGE: Readonly<Record<string, Rule>> = {
  "/clubs/[id]": "club",
  "/groups/[id]": "group",
  "/activities/[id]": "activity",
  "/activity-series/[id]": "series",
  "/events/[id]": "event",
  "/booking-requests/[id]": "bookingRequest",
  "/public-posts/[id]": "publicPost",
  "/people/[id]": "query",
  "/me/fees/[id]": "club",
  "/me/messages/[id]": "club",
  "/me/payments/[id]": "club",
  "/me/privacy/questions/[id]": "club",
};

/** Addresses with an ID that belong to no club of the viewer's, and why. */
export const CHOSEN: Readonly<Record<string, string>> = {
  "/clubs/find/[id]": "a club the viewer is not a member of yet",
  "/me/family/[id]": "a child, who may be in several clubs",
  "/ops/applet-reviews/[id]": "for the operator, about all clubs",
  "/ops/billing/clubs/[id]": "for the operator, who is not in the club",
  "/ops/clubs/[id]": "for the operator, who is not in the club",
  "/ops/club-types/[id]": "for the operator, about all clubs",
  "/ops/shared-content-reports/[id]": "for the operator, about all clubs",
  "/ops/messages/[id]": "for the operator, about all clubs",
  "/ops/support/[id]": "for the operator, who is not in the club",
  "/me/platform-messages/[id]": "from the operators, about the installation",
  "/shared-training/[id]": "shared by a club to all the others",
};

const RULES = Object.entries(CLUB_OF_PAGE).map(([start, rule]) => ({
  segments: start.split("/").slice(1),
  rule,
}));

/** The rule for an address, and the ID it is about. */
export function clubRule(pathname: string): { rule: Rule; id: string } | null {
  const path = pathname.split("/").slice(1);
  for (const { segments, rule } of RULES) {
    let id: string | null = null;
    const matches = segments.every((segment, i) => {
      if (segment !== "[id]") return segment === path[i];
      id = path[i] ?? null;
      return id !== null && isUuid(id);
    });
    if (matches && id) return { rule, id };
  }
  return null;
}

/** The club an address belongs to; null: none, or the viewer may not see the thing. */
export async function clubOfPage(path: string, read: ClubReaders): Promise<string | null> {
  const url = new URL(path, "https://internal.invalid");
  const found = clubRule(url.pathname);
  if (!found) return null;
  if (found.rule === "club") return found.id;
  if (found.rule === "query") {
    const club = url.searchParams.get("clubId");
    return club && isUuid(club) ? club : null;
  }
  try {
    return (await read[found.rule](found.id)).clubId;
  } catch {
    // Not found, forbidden or a failure: the page itself says so.
    return null;
  }
}
