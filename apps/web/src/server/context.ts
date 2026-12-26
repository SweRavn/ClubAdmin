// SPDX-License-Identifier: AGPL-3.0-only
// The request's context for the app frame and i18n: the current club (the
// page's own, club-of-page.ts, else the one the person chose, else their
// first), and the locale and time zone. The chosen club stays until another
// is chosen: only the switcher's "Alla föreningar" leaves it. Locale: user
// preference → current club's default → on an invitation's pages the inviting
// club's → the browser's Accept-Language → en. Time zone: user preference →
// club → browser.

import { DEFAULT_LOCALE, type Locale, localeOf, negotiateLocale } from "@laganda/i18n";
import type { ClubLook, MyClubs } from "@laganda/shared";
import { cookies, headers } from "next/headers";
import { after } from "next/server";
import { cache } from "react";

import { clubOfPage, clubRule } from "./club-of-page.ts";
import {
  currentPath,
  getActivity,
  getBookingRequest,
  getClub,
  getEvent,
  getGroup,
  getMe,
  getMyClubs,
  getMyWards,
  getPost,
  getSeries,
  getSession,
  lookupGuardianInvitation,
  lookupInvitation,
} from "./data.ts";
import { helpLocaleInPath, isHelpPath } from "./help-path.ts";
import { invitationInPath, langInPath } from "./invitation-path.ts";
import { clubChoice, rememberClub } from "./last-club.ts";

/** Set by a small script in the browser (BrowserTimeZone) with its IANA time zone. */
export const TIME_ZONE_COOKIE = "ca-tz";

export interface CurrentClub {
  id: string;
  name: string;
  defaultLocale: string;
  timeZone: string;
  /** Its colours and logo (ADR 0092); absent from an older API. */
  look?: ClubLook | undefined;
  /** From GET /me/clubs: the viewer's own club (else reached through a URL, e.g. a ward's club). */
  mine: MyClubs["clubs"][number] | null;
}

/** Runs a loader, turning redirects, 404s and failures into null (for layout and i18n decisions). */
async function quietly<T>(load: () => Promise<T>): Promise<T | null> {
  try {
    return await load();
  } catch {
    return null;
  }
}

const isTimeZone = (value: string | undefined | null): value is string => {
  if (!value || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
};

const readers = {
  group: getGroup,
  activity: getActivity,
  series: getSeries,
  event: getEvent,
  bookingRequest: getBookingRequest,
  publicPost: getPost,
};

/**
 * A person opened this page (not a script that reads the page again, such as
 * the chat in another tab): only that moves the choice to the page's club.
 */
const isVisit = async (): Promise<boolean> => (await headers()).get("sec-fetch-dest") !== "empty";

/**
 * The current club, whether the menu shows it (not after "Alla föreningar"),
 * and whether it is the page's own (not only the one that was chosen).
 */
const getClubContext = cache(
  async (): Promise<{
    club: CurrentClub | null;
    all: boolean;
    here: boolean;
  }> => {
    const session = await getSession();
    if (!session) return { club: null, all: false, here: false };
    const chooser = { personId: session.record.personId, viewingAs: session.record.viewingAs };
    const [clubs, pageClub, choice] = await Promise.all([
      quietly(getMyClubs).then((mine) => mine?.clubs ?? []),
      currentPath().then((path) => clubOfPage(path, readers)),
      clubChoice(chooser),
    ]);
    /** One of my clubs, else one I may read (a child's); null: no longer, or never. */
    const read = async (id: string | null | undefined): Promise<CurrentClub | null> => {
      if (!id) return null;
      const own = clubs.find((c) => c.club.id === id);
      if (own) return { ...own.club, mine: own };
      const other = await quietly(() => getClub(id));
      return other ? { ...other, mine: null } : null;
    };
    const here = await read(pageClub);
    if (here) {
      if (choice?.all || choice?.clubId !== here.id) {
        if (await isVisit()) after(() => rememberClub(chooser, here.id));
      }
      return { club: here, all: false, here: true };
    }
    // A club left since then is passed over: the first of mine, else of my children's.
    const chosen = await read(choice?.clubId);
    const first =
      clubs[0]?.club.id ?? (await quietly(getMyWards))?.wards.flatMap((w) => w.clubs ?? [])[0]?.id;
    return { club: chosen ?? (await read(first)), all: choice?.all ?? false, here: false };
  },
);

/** The current club: the page's, the chosen one or the first; for the language and time zone too. */
export const getCurrentClub = async (): Promise<CurrentClub | null> =>
  (await getClubContext()).club;

/** The club whose menu every page shows; null only after "Alla föreningar", or without a club. */
export const getMenuClub = async (): Promise<CurrentClub | null> => {
  const { club, all } = await getClubContext();
  return all ? null : club;
};

/**
 * The look of the page's own club (ADR 0092). Null, the product's: on one's
 * own pages, in the help, for the operator, with "Alla föreningar", for a
 * person who wants the same colours everywhere, and on the public pages,
 * which have their own frame. Costs no request: the frame reads all of it.
 */
export const getPageLook = cache(async (): Promise<ClubLook | null> => {
  const path = await currentPath();
  if (!clubRule(new URL(path, "https://internal.invalid").pathname)) return null;
  const { club, here } = await getClubContext();
  if (!here || !club?.look) return null;
  return (await quietly(getMe))?.preferences.sameColours ? null : club.look;
});

/** The language of the club that an invitation's page is about (the page looks it up too: cached). */
async function invitationLocale(path: string): Promise<Locale | null> {
  const invitation = invitationInPath(path);
  if (!invitation) return null;
  if (invitation.kind === "guardian") {
    return localeOf((await quietly(() => lookupGuardianInvitation(invitation.secret)))?.clubLocale);
  }
  const answer = await quietly(() =>
    lookupInvitation(invitation.secret, invitation.kind, invitation.proof),
  );
  return answer?.state === "found" ? localeOf(answer.invitation.clubLocale) : null;
}

export const resolveLocale = cache(async (): Promise<Locale> => {
  const path = await currentPath();
  const addressed = helpLocaleInPath(path);
  if (addressed) return addressed;
  if (await getSession()) {
    const me = await quietly(getMe);
    if (me?.preferences.locale) return me.preferences.locale;
    const club = await getCurrentClub();
    const fromClub = localeOf(club?.defaultLocale);
    if (fromClub) return fromClub;
  }
  const invited = langInPath(path) ?? (await invitationLocale(path));
  if (invited) return invited;
  const accepted = (await headers()).get("accept-language");
  return accepted ? negotiateLocale(accepted) : DEFAULT_LOCALE;
});

/** The browser's zone, if it told us (cookie; public pages read none). */
export const browserTimeZone = cache(async (): Promise<string | null> => {
  if (isHelpPath(await currentPath())) return null;
  const value = (await cookies()).get(TIME_ZONE_COOKIE)?.value;
  return isTimeZone(value) ? value : null;
});

/** The viewer's own zone: their preference, else the browser's. */
export const viewerTimeZone = cache(async (): Promise<string | null> => {
  const me = (await getSession()) ? await quietly(getMe) : null;
  return me?.preferences.timeZone ?? (await browserTimeZone());
});

/** The zone for times without a club of their own: user → current club → browser → UTC. */
export const resolveTimeZone = cache(async (): Promise<string> => {
  const me = (await getSession()) ? await quietly(getMe) : null;
  return (
    me?.preferences.timeZone ??
    (await getCurrentClub())?.timeZone ??
    (await browserTimeZone()) ??
    "UTC"
  );
});
