// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { searchHelp } from "./search.ts";
import type { HelpIndexPage } from "./types.ts";

const page = (id: string, title: string, rest: Partial<HelpIndexPage> = {}): HelpIndexPage => ({
  id,
  title,
  summary: "",
  keywords: [],
  sections: [],
  updated: "2026-12-24",
  ...rest,
});

const pages = [
  page("attendance", "Så tar du närvaro", {
    summary: "Markera vilka som är där och skicka en påminnelse.",
    sections: [{ id: "guests", title: "Lägg till en gäst" }],
  }),
  page("fees", "Medlemsavgifter", { keywords: ["faktura", "betala"] }),
  page("reminders", "Skicka påminnelser", { summary: "Till dem som inte har svarat." }),
  page("chat", "Så fungerar chatten", {
    sections: [{ id: "reminders", title: "Påminnelser i chatten" }],
  }),
];
const found = (query: string) => searchHelp({ pages }, query).map((h) => h.page.id);

describe("searching the help", () => {
  it("puts the page about it before the pages that mention it", () => {
    expect(found("påminnelse")).toEqual(["reminders", "chat", "attendance"]);
    expect(found("Påminnelserna")[0]).toBe("reminders");
  });

  it("finds the start and the parts of compound words", () => {
    expect(found("medlem")).toEqual(["fees"]);
    expect(found("avgift")).toEqual(["fees"]);
  });

  it("finds keywords, and needs every word", () => {
    expect(found("faktura")).toEqual(["fees"]);
    expect(found("betala avgift")).toEqual(["fees"]);
    expect(found("betala chatten")).toEqual([]);
  });

  it("points to the section when only its heading matched", () => {
    const [hit] = searchHelp({ pages }, "gäst");
    expect(hit).toMatchObject({ page: { id: "attendance" }, section: { id: "guests" } });
    expect(searchHelp({ pages }, "närvaro")[0]?.section).toBeNull();
  });

  it("keeps å, ä and ö apart from a and o, but not other accents", () => {
    expect(found("narvaro")).toEqual([]);
    expect(searchHelp({ pages: [page("a", "Kafé på arenan")] }, "kafe")).toHaveLength(1);
  });

  it("finds nothing for nothing", () => {
    expect(found("")).toEqual([]);
    expect(found(" ?! ")).toEqual([]);
    expect(found("xyz")).toEqual([]);
  });
});
