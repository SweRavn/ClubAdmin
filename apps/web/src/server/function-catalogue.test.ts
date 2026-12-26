// SPDX-License-Identifier: AGPL-3.0-only
// The function search is complete: every page is in the catalogue or listed
// with a reason, every address leads to a page, and nobody is shown what
// they may not do.

import { readdirSync, readFileSync } from "node:fs";

import { catalogues } from "@laganda/i18n";
import { describe, expect, it } from "vitest";

import {
  findFunctions,
  type FunctionIndex,
  respelled,
} from "../components/function-search/match.ts";
import { type FunctionEntry, FUNCTIONS, NOT_FUNCTIONS } from "./function-catalogue.ts";
import { addressOf, type ClubToSearch, placesOf } from "./functions.ts";

const app = new URL("../app/", import.meta.url);
/** Route → file, e.g. "/clubs/[clubId]/roles". */
const pages = new Map(
  readdirSync(app, { recursive: true, encoding: "utf8" })
    .filter((file) => /(^|\/)page\.tsx$/.test(file))
    .map((file) => [
      `/${file
        .split("/")
        .slice(0, -1)
        .filter((part) => !part.startsWith("("))
        .join("/")}`,
      file,
    ]),
);
const entries = Object.entries(FUNCTIONS as Record<string, FunctionEntry>);
const textsOf = (locale: "sv" | "en" | "nb") =>
  (
    catalogues[locale].functionSearch as unknown as {
      items: Record<string, { title: string; words: string }>;
    }
  ).items;
const routeOf = (href: string) => href.split(/[?#]/, 1)[0]!;

describe("the catalogue of functions", () => {
  it("has every page of a club, a group, a person and the console, or a reason why not", () => {
    const covered = new Set(entries.map(([, e]) => routeOf(e.href)));
    const missing = [...pages.keys()]
      .filter((route) => /^\/(clubs|groups|me|ops)(\/|$)/.test(route))
      .filter((route) => !covered.has(route) && !Object.hasOwn(NOT_FUNCTIONS, route));
    expect(missing).toEqual([]);
  });

  it("lists as exceptions only pages that exist and are not in it", () => {
    const covered = new Set(entries.map(([, e]) => routeOf(e.href)));
    expect(Object.keys(NOT_FUNCTIONS).filter((r) => !pages.has(r) || covered.has(r))).toEqual([]);
  });

  it("leads only to pages that exist, and to places on them that do", () => {
    const broken = entries.filter(([, { href }]) => {
      const file = pages.get(routeOf(href));
      if (!file) return true;
      const place = href.split("#")[1];
      const path = file.split("/").map(encodeURIComponent).join("/");
      return place && !readFileSync(new URL(path, app), "utf8").includes(`id="${place}"`);
    });
    expect(broken.map(([key, e]) => `${key}: ${e.href}`)).toEqual([]);
  });

  it("says what is needed for everything in a club or a group", () => {
    const open = entries.filter(([, e]) => e.href.includes("[") && [...(e.any ?? [])].length === 0);
    expect(open.map(([key]) => key)).toEqual([]);
  });

  it.each(["sv", "en", "nb"] as const)("has a title of its own and other words in %s", (locale) => {
    const items = textsOf(locale);
    expect(Object.keys(items).sort()).toEqual(entries.map(([key]) => key).sort());
    const titles = Object.values(items).map((i) => i.title);
    expect(new Set(titles).size).toBe(titles.length);
    expect(Object.entries(items).filter(([, i]) => i.words.trim() === "")).toEqual([]);
  });
});

const group = (id: string, name: string, permissions: string[], more = {}) => ({
  groupId: id,
  name,
  kind: "team" as const,
  permissions,
  tools: [],
  ...more,
});
const club = (more: Partial<ClubToSearch> = {}): ClubToSearch => ({
  id: "c1",
  name: "Klubben",
  permissions: ["club.read"],
  features: {},
  billing: false,
  groups: [],
  ...more,
});
const usable = (clubs: ClubToSearch[]) =>
  entries.filter(([, e]) => (placesOf(e, clubs)?.length ?? 0) > 0).map(([key]) => key);

describe("what a person is shown", () => {
  it("is nothing they may not do", () => {
    expect(usable([club()])).toEqual(["clubHome", "clubGroups", "clubPrivacy"]);
    expect(usable([])).toEqual([]);
  });

  it("follows the club's permissions, tools and plan", () => {
    const fees = club({ permissions: ["club.fees.manage"] });
    expect(usable([fees])).not.toContain("clubFeePlans");
    expect(usable([{ ...fees, features: { member_fees: true } }])).toContain("clubFeePlans");
    const billing = club({ permissions: ["billing.subscription.read"] });
    expect(usable([billing])).not.toContain("clubBilling");
    expect(usable([{ ...billing, billing: true }])).toContain("clubBilling");
  });

  it("is in the groups where they may do it, never in others", () => {
    const manage = ["group.activities.manage"];
    const where = club({
      groups: [
        group("g1", "F2015", manage),
        group("g2", "P2012", ["group.read"]),
        group("g3", "Sektionen", manage, { kind: "section" }),
      ],
    });
    expect(placesOf(FUNCTIONS.groupActivityNew, [where])?.map((p) => p.id)).toEqual(["g1"]);
    expect(placesOf(FUNCTIONS.groupBadges, [where])).toEqual([]);
    expect(addressOf(FUNCTIONS.groupChannelNew, { id: "g1", clubId: "c1" })).toBe(
      "/clubs/c1/chats/new?groupId=g1",
    );
  });
});

/** Everything, as a club manager with two groups sees it, in a language. */
function everything(locale: "sv" | "en" | "nb"): FunctionIndex {
  const items = textsOf(locale);
  return {
    places: [
      { id: "g1", name: "F2015" },
      { id: "g2", name: "Herr senior" },
    ],
    items: entries.map(([id, e]) => ({
      id,
      ...items[id]!,
      about: "",
      href: e.href,
      ...(e.href.includes("[groupId]")
        ? { in: [0, 1], path: e.href.replaceAll("[groupId]", "[place]") }
        : {}),
    })),
  };
}

describe("searching", () => {
  const first = (locale: "sv" | "en" | "nb", query: string) =>
    findFunctions(everything(locale), query)[0]?.key;

  it.each([
    ["bjud in", "clubInvitations"],
    ["bjuda", "clubInvitations"],
    ["hur bjuder jag in någon", "clubInvitations"],
    ["skicka inbjudan", "clubInvitations"],
    ["lägga till medlem", "clubMemberNew"],
    ["lagga till medlem", "clubMemberNew"],
    ["importera", "clubMemberImport"],
    ["excel", "clubMemberImport"],
    ["byt namn", "myName"],
    ["språk", "myLanguage"],
    ["sprak", "myLanguage"],
    ["profilbild", "myPicture"],
    ["obetalda fakturor", "clubInvoices"],
    ["skicka faktura", "clubFeeRuns"],
    ["bokföring", "clubAccounting"],
    ["bokforing", "clubAccounting"],
    ["bokförng", "clubAccounting"],
    ["närvaro", "groupAttendance"],
    ["stadgar", "clubGoverning"],
    ["logotyp", "clubPublicSite"],
    ["ny träning", "groupActivityNew"],
    ["lägg in träning", "groupActivityNew"],
    ["kassör", "clubRoleMatrix"],
    ["inställningar", "clubSettings"],
    ["skriva anslag", "clubAnnouncementNew"],
    ["ta bort konto", "myDeletion"],
    ["lok-stöd", "clubGrants"],
    ["idrott", "clubProfiles"],
    ["volleyboll", "clubProfiles"],
    ["aktivitetspaket", "clubProfiles"],
    ["verksamhet", "clubProfiles"],
    ["starta bokföring", "clubAccounting"],
    ["koppla lag till idrott", "groupProfile"],
    ["spelform", "groupProfile"],
    ["nivå", "groupProfile"],
  ])("sv: %s → %s", (query, key) => {
    expect(first("sv", query)).toBe(key);
  });

  it.each([
    ["en", "invite", "clubInvitations"],
    ["en", "how do I add a member", "clubMemberNew"],
    ["en", "langauge", "myLanguage"],
    ["en", "attendance", "groupAttendance"],
    ["en", "sport", "clubProfiles"],
    ["en", "volleyball", "clubProfiles"],
    ["en", "form of play", "groupProfile"],
    ["nb", "spilleform", "groupProfile"],
    ["nb", "idrett", "clubProfiles"],
    ["nb", "volleyball", "clubProfiles"],
    ["nb", "aktivitetspakke", "clubProfiles"],
    ["nb", "virksomhet", "clubProfiles"],
    ["nb", "inviter", "clubInvitations"],
    ["nb", "sprak", "myLanguage"],
    ["nb", "oppmote", "groupAttendance"],
  ] as const)("%s: %s → %s", (locale, query, key) => {
    expect(first(locale, query)).toBe(key);
  });

  it("shows what is looked for among the answers when others match as well", () => {
    const answers = (query: string) => findFunctions(everything("sv"), query).map((h) => h.key);
    expect(answers("sport")).toContain("clubProfiles");
    expect(answers("aktivitet")).toContain("clubProfiles");
    expect(answers("mitt konto")).toContain("myAccount");
  });

  it("has the person's own among the first, also for someone who runs the club", () => {
    const three = (query: string) =>
      findFunctions(everything("sv"), query, 3).map((hit) => hit.key);
    expect(three("faktura")).toContain("myPayments");
    expect(three("samåkning")).toContain("myCarpools");
    expect(three("chatt")).toContain("myChats");
  });

  it("goes straight to a group that is named", () => {
    expect(findFunctions(everything("sv"), "närvaro f2015")[0]).toMatchObject({
      about: "F2015",
      href: "/groups/g1/attendance",
    });
    expect(findFunctions(everything("sv"), "herr sen").map((h) => h.href)).toEqual(["/groups/g2"]);
  });

  it("spells a question for the help as the texts do", () => {
    expect(respelled(everything("sv"), "hur tar jag narvaro")).toMatch(/ närvaro$/);
    expect(respelled(everything("sv"), "bokförng")).toBe("bokföring");
    expect(respelled(everything("sv"), "xyzzy")).toBe("xyzzy");
  });

  it("finds nothing for what is nowhere", () => {
    expect(findFunctions(everything("sv"), "xyzzy")).toEqual([]);
    expect(findFunctions(everything("sv"), "bjud in xyzzy")).toEqual([]);
    expect(findFunctions(everything("sv"), "  ")).toEqual([]);
  });
});
