// SPDX-License-Identifier: AGPL-3.0-only
// The app may be older than the server it reads help from.
import { SUPPORTED_LOCALES } from "@laganda/i18n";
import { describe, expect, it } from "vitest";

import { buildHelp, readHelp } from "./build.ts";
import { HelpIndexSchema, HelpPageSchema } from "./schemas.ts";

const built = buildHelp(readHelp());

describe("reading the help as JSON", () => {
  it.each(SUPPORTED_LOCALES)("%s: every page and the index, unchanged", (locale) => {
    const { index, pages } = JSON.parse(JSON.stringify(built[locale])) as (typeof built)["sv"];
    expect(HelpIndexSchema.parse(index)).toEqual(index);
    for (const page of Object.values(pages)) expect(HelpPageSchema.parse(page)).toEqual(page);
  });

  it("leaves out what it does not know", () => {
    const page = built.sv.pages.chat!;
    const text = { type: "text", text: "Hej" };
    const parsed = HelpPageSchema.parse({
      ...page,
      rating: 5,
      guides: ["member", "referee"],
      blocks: [
        { type: "film", src: "x" },
        { type: "paragraph", children: [text, { type: "sparkle" }] },
        { type: "list", ordered: false, items: [[text, { type: "sparkle" }]] },
      ],
    });
    expect(parsed.guides).toEqual(["member"]);
    expect(parsed.blocks).toEqual([
      { type: "paragraph", children: [text] },
      { type: "list", ordered: false, items: [[text]] },
    ]);
    expect(parsed).not.toHaveProperty("rating");
  });

  it("never takes an address that could run something", () => {
    const parsed = HelpPageSchema.parse({
      ...built.sv.pages.chat!,
      blocks: [
        {
          type: "paragraph",
          children: [{ type: "link", href: "javascript:alert(1)", children: [] }],
        },
      ],
    });
    expect(parsed.blocks).toEqual([{ type: "paragraph", children: [] }]);
  });
});
