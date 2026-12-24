// SPDX-License-Identifier: AGPL-3.0-only
import { PUBLIC_GROUP_ITEMS } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { changedBlocks, PUBLIC_SITE_ACTIONS, toggled } from "./public-site-actions.ts";

const form = (entries: [string, string][]) => {
  const f = new FormData();
  for (const [k, v] of entries) f.append(k, v);
  return f;
};
const BLOCKS: [string, string][] = [
  ["block", "about:true"],
  ["block", "groups:true"],
  ["block", "events:false"],
];
const keys = (f: FormData) => changedBlocks(f)?.map((b) => b.key);

describe("the blocks of the page", () => {
  it("move up and down, by a drop, and are shown or hidden", () => {
    expect(keys(form([...BLOCKS, ["up", "2"]]))).toEqual(["about", "events", "groups"]);
    expect(keys(form([...BLOCKS, ["down", "0"]]))).toEqual(["groups", "about", "events"]);
    expect(keys(form([...BLOCKS, ["up", "0"]]))).toEqual(["about", "groups", "events"]);
    expect(keys(form([...BLOCKS, ["dragged", "2"], ["dropped", "0"]]))).toEqual([
      "events",
      "about",
      "groups",
    ]);
    expect(changedBlocks(form([...BLOCKS, ["toggle", "2"]]))![2]).toEqual({
      key: "events",
      shown: true,
    });
  });

  it("nothing pressed, a place outside or an unknown block changes nothing", () => {
    expect(changedBlocks(form(BLOCKS))).toBeNull();
    expect(changedBlocks(form([...BLOCKS, ["toggle", "7"]]))).toBeNull();
    expect(
      changedBlocks(
        form([
          ["block", "html:true"],
          ["up", "0"],
        ]),
      ),
    ).toBeNull();
  });
});

describe("the choices", () => {
  it("adds and removes one item, in the registry's order", () => {
    const on = form([
      ["current", "results"],
      ["item", "leaders"],
      ["on", "true"],
    ]);
    expect(toggled(on, PUBLIC_GROUP_ITEMS)).toEqual(["leaders", "results"]);
    const off = form([
      ["current", "results"],
      ["item", "results"],
      ["on", "false"],
    ]);
    expect(toggled(off, PUBLIC_GROUP_ITEMS)).toEqual([]);
    expect(toggled(form([["item", "addresses"]]), PUBLIC_GROUP_ITEMS)).toBeNull();
  });

  it("one colour clears the second, and an empty text is none", () => {
    const clubId = "01900000-0000-7000-8000-000000000001";
    const call = (name: string, entries: [string, string][]) =>
      PUBLIC_SITE_ACTIONS[name]!.call(form([["clubId", clubId], ...entries]));
    expect(
      call("public-site-colours", [
        ["primaryColour", "#0b4f9c"],
        ["accentColour", "#ffd200"],
        ["oneColour", "on"],
      ]),
    ).toMatchObject({ body: { primaryColour: "#0b4f9c", accentColour: null } });
    expect(call("public-site-about", [["about", "  "]])).toMatchObject({ body: { about: null } });
    expect(
      call("public-mark", [
        ["item", "people"],
        ["sourceId", clubId],
      ]),
    ).toBeNull();
  });
});
