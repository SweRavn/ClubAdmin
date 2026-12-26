// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from "node:fs";

import { LOOK_BACKGROUNDS, PRODUCT_LOOK } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { colourPair, lookClass, lookHref, lookStylesheet } from "./club-look.ts";
import { CLUB_LOOK_ACTIONS, typedColour } from "./club-look-actions.ts";

const clubId = "01900000-0000-7000-8000-000000000001";
const form = (entries: [string, string][]) => {
  const data = new FormData();
  for (const [name, value] of [["clubId", clubId], ...entries] as [string, string][])
    data.append(name, value);
  return data;
};
const call = (name: string, entries: [string, string][] = []) =>
  CLUB_LOOK_ACTIONS[name]!.call(form(entries));

describe("the style sheet of a club's colours", () => {
  it("is computed from its address, for both themes and the preview", () => {
    const colours = { primary: "#0b4f9c", accent: "#ffd200" };
    expect(lookHref(colours)).toBe("/club-look/0b4f9c-ffd200.css");
    const css = lookStylesheet("0b4f9c-ffd200.css")!;
    const name = lookClass(colours);
    expect(css).toContain(`:root.${name},.${name}[data-preview="light"]{--ca-accent:#0b4f9c`);
    expect(css).toContain(`:root.${name}:not([data-theme="light"])`);
    expect(css).toContain(`:root.${name}[data-theme="dark"],.${name}[data-preview="dark"]`);
    expect(lookStylesheet("0b4f9c.css")).toContain(":root.cl-0b4f9c,");
  });

  it("replaces nothing that says danger, warning, protection or whom one acts for", () => {
    const names = [...lookStylesheet("c00000.css")!.matchAll(/(--[a-z-]+):/g)].map((m) => m[1]);
    expect([...new Set(names)].sort()).toEqual([
      "--ca-accent",
      "--ca-accent-fg",
      "--ca-accent-soft",
      "--ca-club-line",
      "--ca-focus",
    ]);
  });

  it("answers nothing for an address that is not one or two colours", () => {
    for (const bad of ["red.css", "0b4f9c-ffd200.css;x", "0B4F9C.css", "0b4f9c", "", "a}.css"]) {
      expect(lookStylesheet(bad)).toBeNull();
    }
  });

  it("takes a variant's colour when the club has none, and no second colour with it", () => {
    expect(
      colourPair({ variant: "scouting", primaryColour: null, accentColour: "#ffd200" }),
    ).toEqual({ primary: "#3f7d54", accent: null });
  });

  it("is computed against the backgrounds that tokens.css has", () => {
    const css = readFileSync(
      new URL("../../../../packages/ui/src/tokens.css", import.meta.url),
      "utf8",
    );
    const block = (start: string) =>
      css.slice(css.indexOf(start), css.indexOf("}", css.indexOf(start)));
    const themes = { light: block(":root,"), dark: block(':root[data-theme="dark"]') };
    for (const theme of ["light", "dark"] as const) {
      const value = (name: string) =>
        new RegExp(`--ca-${name}: (#[0-9a-f]{6});`).exec(themes[theme])?.[1];
      for (const name of ["bg", "surface", "surface-raised"])
        expect(LOOK_BACKGROUNDS[theme]).toContain(value(name));
      expect(value("accent")).toBe(PRODUCT_LOOK[theme].accent);
      expect(value("accent-fg")).toBe(PRODUCT_LOOK[theme].accentFg);
      expect(value("accent-soft")).toBe(PRODUCT_LOOK[theme].accentSoft);
      // Whom one acts for looks the same whatever the club's colours are.
      expect(value("viewing-as")).toBe(PRODUCT_LOOK[theme].accent);
    }
  });
});

describe("the forms of the club's look", () => {
  it("reads a colour as people write it", () => {
    expect(typedColour(" 0B4F9C ")).toBe("#0b4f9c");
    expect(typedColour("#0b4f9c")).toBe("#0b4f9c");
    expect(typedColour("blå")).toBeNull();
  });

  it("saves one or two colours, and says which field is not a colour", () => {
    const both: [string, string][] = [
      ["primaryColour", "0B4F9C"],
      ["accentColour", "#ffd200"],
    ];
    expect(call("club-look-colours", both)).toMatchObject({
      method: "PUT",
      body: { primaryColour: "#0b4f9c", accentColour: "#ffd200" },
    });
    expect(call("club-look-colours", [...both, ["oneColour", "on"]])).toMatchObject({
      body: { accentColour: null },
    });
    expect(call("club-look-colours", [["primaryColour", "blue"], both[1]!])).toEqual({
      invalid: "invalid_input",
      fields: { primaryColour: "colour" },
    });
  });

  it("follows the activity with an empty variant, and goes back to it", () => {
    expect(call("club-look-variant", [["variant", ""]])).toMatchObject({ body: { variant: null } });
    expect(call("club-look-reset")).toEqual({
      path: `/api/v1/clubs/${clubId}/look`,
      method: "DELETE",
    });
    expect(call("club-look-remove-logo")).toEqual({
      path: `/api/v1/clubs/${clubId}/look/logo`,
      method: "DELETE",
    });
  });
});
