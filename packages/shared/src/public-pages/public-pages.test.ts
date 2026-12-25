// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { PERMISSIONS } from "../permissions.ts";
import { contrast, PAGE_BACKGROUND, PANEL_BACKGROUND, themeColours } from "./colours.ts";
import { isIndexable, PUBLIC_PAGE_KINDS } from "./indexing.ts";
import { groupItemBlock, PUBLIC_CLUB_ITEMS, PUBLIC_ITEMS, publicBlocks } from "./items.ts";
import { mayBePublished, missingYes, type PublicationConsent, publicName } from "./people.ts";
import { UpdateGroupPublicPageSchema, UpdatePublicSiteSchema } from "./schemas.ts";

describe("the registry", () => {
  it("everything is off until chosen, except the club's own text, teams and contacts", () => {
    const shown = Object.entries(PUBLIC_ITEMS).filter(([, item]) => item.default);
    expect(shown.map(([key]) => key).sort()).toEqual(["about", "contacts", "groups"]);
    expect(shown.every(([, item]) => item.level === "club")).toBe(true);
    for (const { markPermission } of Object.values(PUBLIC_ITEMS)) {
      if (markPermission) expect(PERMISSIONS).toContain(markPermission);
    }
  });

  it("the club's order comes first, unknown and repeated blocks are left out", () => {
    const blocks = publicBlocks([
      { key: "contacts", shown: false },
      { key: "html", shown: true },
      { key: "contacts", shown: true },
    ]);
    expect(blocks[0]).toEqual({ key: "contacts", shown: false });
    expect(blocks.map((b) => b.key).sort()).toEqual(
      PUBLIC_CLUB_ITEMS.filter((k) => PUBLIC_ITEMS[k].available).sort(),
    );
  });

  it("a children's team shows names or times", () => {
    const rules = { allowed: ["squad", "training_times"], squads: "all", childrens: true } as const;
    expect(groupItemBlock("squad", { ...rules, shows: "names" })).toBeNull();
    expect(groupItemBlock("squad", { ...rules, shows: "times" })).toBe("names_or_times");
    expect(groupItemBlock("training_times", { ...rules, shows: "names" })).toBe("names_or_times");
    expect(groupItemBlock("squad", { ...rules, squads: "adults", shows: "names" })).toBe("squads");
    expect(groupItemBlock("results", { ...rules, shows: "names" })).toBe("club");
    const adults = { ...rules, childrens: false, squads: "adults" } as const;
    for (const shows of ["names", "times"] as const) {
      expect(groupItemBlock("squad", { ...adults, shows })).toBeNull();
      expect(groupItemBlock("training_times", { ...adults, shows })).toBeNull();
    }
  });

  it("everything in the registry can be chosen", () => {
    const groupItems = ["blog", "match_reports"];
    expect(UpdatePublicSiteSchema.safeParse({ groupItems }).success).toBe(true);
    expect(UpdateGroupPublicPageSchema.safeParse({ items: groupItems }).success).toBe(true);
    expect(
      UpdatePublicSiteSchema.safeParse({ blocks: [{ key: "news", shown: true }] }).success,
    ).toBe(true);
    expect(
      UpdatePublicSiteSchema.safeParse({ blocks: [{ key: "html", shown: true }] }).success,
    ).toBe(false);
  });
});

describe("who may be shown", () => {
  const ages = { consentAge: 13, publicationAge: 16, adultAge: 18 };
  const own: PublicationConsent = {
    source: "self",
    guardianConfirmed: false,
    withdrawnByGuardian: false,
  };
  const guardians = { ...own, source: "guardian" as const };
  const both = { ...own, guardianConfirmed: true };

  it.each([
    [10, guardians, null],
    [10, own, "guardian"],
    [null, own, "guardian"],
    [null, guardians, null],
    [14, own, "guardian"],
    [14, guardians, "person"],
    [14, both, null],
    [14, { ...both, withdrawnByGuardian: true }, "guardian"],
    [16, own, null],
    [16, { ...own, withdrawnByGuardian: true }, "guardian"],
    [18, { ...own, withdrawnByGuardian: true }, null],
    [18, guardians, "person"],
    [14, null, "person"],
    [10, null, "guardian"],
  ] as const)("at %s with %o the yes of %s is missing", (age, consent, missing) => {
    expect(missingYes(consent, age, "name_publication", ages)).toBe(missing);
  });

  it("never protected, never outside the club, contacts only adults", () => {
    const facts = { protected: false, inClub: true, age: 30, consent: own };
    expect(mayBePublished(facts, "name_publication", ages)).toBe(true);
    expect(mayBePublished({ ...facts, protected: true }, "name_publication", ages)).toBe(false);
    expect(mayBePublished({ ...facts, inClub: false }, "name_publication", ages)).toBe(false);
    expect(mayBePublished({ ...facts, consent: null }, "name_publication", ages)).toBe(false);
    for (const age of [null, 17]) {
      const child = { ...facts, age, consent: both };
      expect(mayBePublished(child, "contact_publication", ages)).toBe(false);
    }
  });

  it("a child has a first name only, also if the family name slips through", () => {
    expect(publicName({ givenName: "Elsa", familyName: "Lind", child: true })).toBe("Elsa");
    expect(publicName({ givenName: "Johan", familyName: "Nilsson", child: false })).toBe(
      "Johan Nilsson",
    );
  });
});

describe("the colours", () => {
  it("no choice of colours makes the page unreadable", () => {
    // 200 colours of every kind, the same every time.
    let seed = 7;
    const next = () => (seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648) % 0x1000000;
    const hex = () => `#${next().toString(16).padStart(6, "0")}`;
    const colours = ["#000000", "#ffffff", "#ffff00", "#ffd200", "#777777", "#0000ff"];
    while (colours.length < 200) colours.push(hex());
    for (const primary of colours) {
      for (const accent of [null, hex()]) {
        const c = themeColours(primary, accent);
        expect(contrast(c.onPrimary, c.primary), primary).toBeGreaterThanOrEqual(4.5);
        expect(contrast(c.onAccent, c.accent), primary).toBeGreaterThanOrEqual(4.5);
        for (const background of [PAGE_BACKGROUND, PANEL_BACKGROUND]) {
          expect(contrast(c.text, background), primary).toBeGreaterThanOrEqual(4.5);
          expect(contrast(c.accent, background), primary).toBeGreaterThanOrEqual(3);
        }
        // What was computed is its own answer (the stylesheet computes it again).
        const { adjusted: _, ...again } = themeColours(c.primary, c.accent);
        const { adjusted: _a, ...first } = c;
        expect(again).toEqual(first);
      }
    }
  });

  it("says what was made darker, and refuses what is not a colour", () => {
    expect(themeColours("#0b4f9c", "#ffd200").adjusted).toEqual(["accent"]);
    expect(themeColours("#ffd200", null).adjusted).toEqual(["primary"]);
    expect(themeColours("#0b4f9c", null).adjusted).toEqual([]);
    expect(() => themeColours("red;}", null)).toThrow();
  });
});

describe("search engines", () => {
  it("never a children's squad or a post with a child, whatever the club chose", () => {
    for (const kind of PUBLIC_PAGE_KINDS) {
      expect(isIndexable({ kind, siteIndexed: false }), kind).toBe(false);
      expect(isIndexable({ kind, siteIndexed: true }), kind).toBe(true);
    }
    expect(isIndexable({ kind: "squad", siteIndexed: true, childrens: true })).toBe(false);
    expect(isIndexable({ kind: "post", siteIndexed: true, showsChild: true })).toBe(false);
    expect(isIndexable({ kind: "team", siteIndexed: true, childrens: true })).toBe(true);
  });
});
