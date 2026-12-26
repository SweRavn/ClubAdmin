// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { parseEmailList } from "./email-list.ts";

describe("parseEmailList", () => {
  it.each([
    ["commas", "a@x.se, b@x.se,c@x.se"],
    ["semicolons", "a@x.se; b@x.se;c@x.se"],
    ["spaces and new lines", " a@x.se b@x.se\r\n\tc@x.se\n"],
    ["names", 'Anna Berg <a@x.se>, "Berg, Bo" <b@x.se>; <c@x.se>'],
    ["names on lines", "Anna <a@x.se>\nBo Ek <b@x.se>\nc@x.se"],
    ["a mix without separators", "a@x.se Bo Ek <b@x.se> c@x.se."],
    ["links", "mailto:a@x.se, (b@x.se) 'c@x.se'"],
    ["empty parts", ",,a@x.se,;b@x.se,, c@x.se ;"],
  ])("reads %s", (_, text) => {
    const list = parseEmailList(text);
    expect(new Set(list.emails)).toEqual(new Set(["a@x.se", "b@x.se", "c@x.se"]));
    expect(list.invalid).toEqual([]);
  });

  it("takes each address once, whatever its case", () => {
    expect(parseEmailList("Anna@X.se, anna@x.se\nANNA@x.SE").emails).toEqual(["anna@x.se"]);
  });

  it("names everything that is not an address", () => {
    expect(parseEmailList("a@x.se, bo, c@, Eva <eva(at)x.se>")).toEqual({
      emails: ["a@x.se"],
      invalid: ["eva(at)x.se", "bo", "c@"],
    });
  });

  it("has nothing in an empty text", () => {
    expect(parseEmailList(" \n, ")).toEqual({ emails: [], invalid: [] });
  });
});
