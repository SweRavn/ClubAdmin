// SPDX-License-Identifier: AGPL-3.0-only
// The club menu stays on every page: walks every page of the signed-in app
// and asserts which club it shows, for someone who chose a club.

import { readdirSync, readFileSync } from "node:fs";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { CHOSEN, CLUB_OF_PAGE, clubOfPage, clubRule } from "./club-of-page.ts";

const CHOSEN_CLUB = "0199a000-0000-7000-8001-000000000001";
const OTHER_CLUB = "0199a000-0000-7000-8001-000000000002";
const WARD_CLUB = "0199a000-0000-7000-8001-000000000003";
const LEFT_CLUB = "0199a000-0000-7000-8001-000000000009";
const THING = "0199a000-0000-7000-8002-000000000001";
const PERSON = "0199a000-0000-7000-8000-000000000001";
const WARD = "0199a000-0000-7000-8000-000000000002";

const state = vi.hoisted(() => ({
  path: "/",
  headers: new Map<string, string>(),
  stored: new Map<string, string>(),
  clubs: [] as { club: { id: string; name: string } }[],
  wards: [] as { clubs: { id: string; name: string }[] }[],
  viewingAs: null as string | null,
  later: [] as Promise<unknown>[],
}));

vi.mock("react", async (original) => ({
  ...(await original<object>()),
  // Outside a request nothing is remembered between two pages.
  cache: (fn: unknown) => fn,
}));
vi.mock("next/headers", () => ({
  headers: () => Promise.resolve({ get: (name: string) => state.headers.get(name) ?? null }),
  cookies: () => Promise.resolve({ get: () => undefined }),
}));
vi.mock("next/server", () => ({
  after: (run: () => Promise<unknown>) => state.later.push(run()),
}));
vi.mock("./valkey.ts", () => ({
  valkey: () => ({
    get: (key: string) => Promise.resolve(state.stored.get(key) ?? null),
    set: (key: string, value: string) => Promise.resolve(state.stored.set(key, value)),
  }),
}));
vi.mock("./data.ts", () => {
  const thing = () => Promise.resolve({ clubId: OTHER_CLUB });
  return {
    currentPath: () => Promise.resolve(state.path),
    getSession: () =>
      Promise.resolve({ id: "s", record: { personId: PERSON, viewingAs: state.viewingAs } }),
    getMyClubs: () => Promise.resolve({ clubs: state.clubs }),
    getMyWards: () => Promise.resolve({ wards: state.wards }),
    getMe: () => Promise.resolve({ preferences: {} }),
    getClub: (id: string) =>
      id === LEFT_CLUB ? Promise.reject(new Error("404")) : Promise.resolve({ id, name: "Read" }),
    getGroup: thing,
    getActivity: thing,
    getSeries: thing,
    getEvent: thing,
    getBookingRequest: thing,
    getPost: thing,
  };
});

const { getCurrentClub, getMenuClub } = await import("./context.ts");
const { rememberAllClubs } = await import("./last-club.ts");

async function visit(path: string): Promise<string | null> {
  state.path = path;
  const club = await getMenuClub();
  await Promise.all(state.later.splice(0));
  return club?.id ?? null;
}

const chosen = () => state.stored.get(`web:last-club:${PERSON}`);

beforeEach(() => {
  state.headers = new Map([["sec-fetch-dest", "document"]]);
  state.stored = new Map([[`web:last-club:${PERSON}`, CHOSEN_CLUB]]);
  state.clubs = [{ club: { id: OTHER_CLUB, name: "B" } }, { club: { id: CHOSEN_CLUB, name: "A" } }];
  state.wards = [];
  state.viewingAs = null;
});

/** "/groups/[groupId]/edit": every page under (app). */
const routes = readdirSync(new URL("../app/(app)/", import.meta.url), {
  recursive: true,
  encoding: "utf8",
})
  .filter((file) => /(^|\/)page\.tsx$/.test(file))
  .map((file) => `/${file.split("/").slice(0, -1).join("/")}`);

const filled = (route: string) =>
  route.replace(/^\/clubs\/\[clubId\]/, `/clubs/${CHOSEN_CLUB}`).replace(/\[[^\]]+\]/g, THING);
const start = (route: string) => route.replace(/\[[^\]]+\]/g, "[id]");
const under = (route: string, entry: string) => `${start(route)}/`.startsWith(`${entry}/`);

describe("the club menu", () => {
  it.each(routes)("stays on %s", async (route) => {
    const club = await visit(filled(route));
    // Never the general menu; another club only for what belongs to one.
    expect(club).not.toBeNull();
    if (!clubRule(filled(route))) expect(club).toBe(CHOSEN_CLUB);
  });

  it("follows to the club of a page about something in a club", async () => {
    expect(await visit(`/activities/${THING}`)).toBe(OTHER_CLUB);
    // And stays there on the way back to a page about the person.
    expect(await visit("/me/tasks")).toBe(OTHER_CLUB);
  });

  it("knows for every page with an ID which club it belongs to, or why to none", () => {
    expect(routes.length).toBeGreaterThan(150);
    const unknown = routes.filter(
      (route) =>
        route.includes("[") &&
        ![...Object.keys(CLUB_OF_PAGE), ...Object.keys(CHOSEN)].some((e) => under(route, e)),
    );
    expect(unknown).toEqual([]);
    const stale = [...Object.keys(CLUB_OF_PAGE), ...Object.keys(CHOSEN)].filter(
      (entry) => !routes.some((route) => under(route, entry)),
    );
    expect(stale).toEqual([]);
  });

  it("is asked for by the frame, which has no other rule", () => {
    const frame = readFileSync(new URL("../components/app-frame.tsx", import.meta.url), "utf8");
    expect(frame).toContain("getMenuClub()");
    expect(frame).toContain("\n  if (club) {\n");
  });
});

describe("all clubs", () => {
  it("is shown only after it was chosen, and until a club is", async () => {
    await rememberAllClubs({ personId: PERSON });
    expect(await visit("/")).toBeNull();
    expect(await visit("/me/profile")).toBeNull();
    // The language and the time zone still come from the club before.
    expect((await getCurrentClub())?.id).toBe(CHOSEN_CLUB);
    expect(await visit(`/groups/${THING}`)).toBe(OTHER_CLUB);
    expect(await visit("/")).toBe(OTHER_CLUB);
  });

  it("is shown to someone without a club", async () => {
    state.clubs = [];
    state.stored.clear();
    expect(await visit("/")).toBeNull();
  });
});

describe("the choice", () => {
  it("falls back to a club the person is in when they left the chosen one", async () => {
    state.stored.set(`web:last-club:${PERSON}`, LEFT_CLUB);
    expect(await visit("/")).toBe(OTHER_CLUB);
    // An old link to it changes nothing.
    expect(await visit(`/clubs/${LEFT_CLUB}/members`)).toBe(OTHER_CLUB);
  });

  it("may be a child's club", async () => {
    state.wards = [{ clubs: [{ id: WARD_CLUB, name: "C" }] }];
    expect(await visit(`/clubs/${WARD_CLUB}`)).toBe(WARD_CLUB);
    expect(await visit("/me/family")).toBe(WARD_CLUB);
    state.clubs = [];
    state.stored.clear();
    expect(await visit("/")).toBe(WARD_CLUB);
  });

  it("is not moved by a page in another tab that reads itself again", async () => {
    state.headers.set("sec-fetch-dest", "empty");
    expect(await visit(`/clubs/${OTHER_CLUB}/chats/${THING}`)).toBe(OTHER_CLUB);
    expect(chosen()).toBe(CHOSEN_CLUB);
  });

  it("is kept apart while a guardian views as a child", async () => {
    state.viewingAs = WARD;
    expect(await visit("/")).toBe(CHOSEN_CLUB);
    expect(await visit(`/clubs/${OTHER_CLUB}`)).toBe(OTHER_CLUB);
    expect(await visit("/me/tasks")).toBe(OTHER_CLUB);
    expect(chosen()).toBe(CHOSEN_CLUB);
    state.viewingAs = null;
    expect(await visit("/")).toBe(CHOSEN_CLUB);
  });
});

describe("clubOfPage", () => {
  const read = (clubId: string) => () => Promise.resolve({ clubId });
  const readers = {
    group: read("group"),
    activity: read("activity"),
    series: read("series"),
    event: () => Promise.reject(new Error("404")),
    bookingRequest: read("bookingRequest"),
    publicPost: read("publicPost"),
  };
  it.each([
    [`/groups/${THING}/edit?x=1`, "group"],
    [`/activity-series/${THING}`, "series"],
    [`/me/fees/${OTHER_CLUB}/${THING}`, OTHER_CLUB],
    [`/people/${THING}?clubId=${OTHER_CLUB}`, OTHER_CLUB],
    [`/people/${THING}`, null],
    // May not be seen: the page says so, and the menu stays.
    [`/events/${THING}`, null],
    // Only a filter on a page about the person.
    [`/me/tasks?clubId=${OTHER_CLUB}`, null],
    [`/clubs/find/${OTHER_CLUB}`, null],
    ["/clubs/new", null],
  ])("%s → %s", async (path, club) => {
    expect(await clubOfPage(path, readers)).toBe(club);
  });
});
