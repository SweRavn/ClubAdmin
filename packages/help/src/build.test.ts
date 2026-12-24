// SPDX-License-Identifier: AGPL-3.0-only
// The texts as they are (every rule of helpProblems), the rules themselves
// on texts with mistakes, and the topics of the "?" against pages and messages.

import { type Catalogue, SUPPORTED_LOCALES, templates } from "@laganda/i18n";
import { describe, expect, it } from "vitest";

import {
  buildHelp,
  helpProblems,
  type HelpSource,
  type HelpSources,
  parseHelpFile,
  readHelp,
} from "./build.ts";
import { HELP_GUIDE_IDS, ownGuidesFirst } from "./guides.ts";
import { hasHelp, HELP_TOPICS, HELP_TOPICS_WAITING } from "./topics.ts";

const sources = readHelp();
const built = buildHelp(sources);

describe("the help texts", () => {
  it("have no mistakes", () => {
    expect(helpProblems(sources)).toEqual([]);
  });

  it("keep the addresses from before P3.14", () => {
    expect(Object.keys(built.sv.pages)).toEqual(
      expect.arrayContaining(["chat", "roles", "protected-identity"]),
    );
  });

  it("are in the guides in the order their front matter gives", () => {
    const leader = built.sv.index.guides.find((g) => g.id === "leader");
    // Among the pages that may come between them (30, 60 and 70).
    const known = ["take-attendance", "chat", "protected-identity"];
    expect(leader?.pages.filter((p) => known.includes(p))).toEqual(known);
    expect(built.sv.index.guides.map((g) => g.id)).toEqual(
      HELP_GUIDE_IDS.filter((id) => built.sv.index.guides.some((g) => g.id === id)),
    );
  });

  it("name permissions as the role editor does", () => {
    expect(built.sv.pages["take-attendance"]?.permissions).toContainEqual({
      id: "activity.attendance.manage",
      name: "Föra och rätta närvaro",
    });
  });
});

const FRONT = {
  id: "a-page",
  title: "Sida",
  summary: "Om sidan.",
  guides: "leader 1",
  screens: "/me",
  updated: "2026-12-24",
};
const page = (
  locale: "sv" | "en" | "nb",
  body = "Text",
  fields: Record<string, string> = {},
): HelpSource => {
  const front = Object.entries({ ...FRONT, ...fields }).map(([k, v]) => `${k}: ${v}`);
  return parseHelpFile(locale, "a-page", `---\n${front.join("\n")}\n---\n${body}\n`);
};
const all = (body?: string, fields?: Record<string, string>): HelpSources => ({
  sv: [page("sv", body, fields)],
  en: [page("en", body, fields)],
  nb: [page("nb", body, fields)],
});

describe("the rules for help texts", () => {
  it("pass a simple page", () => {
    expect(helpProblems(all("## Rubrik {#a}\n\n{product} och [mer](help:#a)."))).toEqual([]);
  });

  it.each<[string, string | undefined, Record<string, string>, string]>([
    ["an unknown permission", undefined, { permissions: "club.everything" }, "unknown permission"],
    [
      "a permission no role can have",
      undefined,
      { permissions: "activity.respond" },
      "a permission that a club cannot give",
    ],
    ["an unknown guide", undefined, { guides: "coach 1" }, "unknown guide"],
    ["a guide without a place", undefined, { guides: "leader" }, "no place in the guide"],
    ["a field nobody reads", undefined, { colour: "red" }, "unknown field"],
    ["a day that does not exist", undefined, { updated: "2026-02-30" }, "updated is not a day"],
    ["a related page that does not exist", undefined, { related: "nowhere" }, "related"],
    ["a link to no page", "[x](help:nowhere)", {}, "link to a page that does not exist"],
    ["a link to no section", "[x](help:#nowhere)", {}, "link to a section that does not exist"],
    ["a heading without a section name", "## Rubrik", {}, "a heading without a section name"],
    ["a section named twice", "## A {#a}\n\n## B {#a}", {}, "section named twice"],
    ["a second title", "# Rubrik {#a}", {}, "the title is in the front matter"],
    ["the product's name", "I Laganda finns", {}, "the product is written {product}"],
    ["a declined product", "I {product}s app", {}, "{product} is never declined"],
    ["another placeholder", "Hej {name}", {}, "a { that means nothing"],
    ["HTML", "Hej <b>du</b>", {}, "HTML is shown as text"],
    ["straight quotation marks", 'Välj "Spara"', {}, "quotation marks"],
  ])("find %s", (_name, body, fields, problem) => {
    const found = helpProblems(all(body, fields));
    expect(found.filter((p) => p.startsWith("sv/a-page.md") && p.includes(problem))).not.toEqual(
      [],
    );
  });

  it("find a quoted button that the apps no longer have", () => {
    const with_ = (sv: string) => ({ ...all(), sv: [page("sv", sv)] });
    expect(helpProblems(with_("Välj ”Ta närvaro”."))).toEqual([]);
    expect(helpProblems(with_("Välj ”Ta uppropet”."))).toEqual([
      "sv/a-page.md: not a text in the apps: ”Ta uppropet”",
    ]);
  });

  it("find languages that differ", () => {
    const one = all("## A {#a}\n\n![x](shot:one)");
    expect(helpProblems({ ...one, en: [] })).toEqual(["en/a-page.md is missing"]);
    expect(helpProblems({ ...one, en: [page("en", "## A {#b}\n\n![x](shot:two)")] })).toEqual([
      "en/a-page.md: sections differ from sv",
      "en/a-page.md: pictures differ from sv",
    ]);
    expect(
      helpProblems({ ...one, nb: [page("nb", one.nb[0]!.body, { guides: "member 1" })] }),
    ).toEqual(["nb/a-page.md: guides differs from sv"]);
  });

  it("need front matter", () => {
    expect(() => parseHelpFile("sv", "x", "Text")).toThrow("no front matter");
    expect(() => parseHelpFile("sv", "x", "---\ntitel\n---\n")).toThrow("not a field");
  });

  it("leave a picture out until there is a screenshot, and give its size then", () => {
    const pictured = all("![Listan](shot:list)");
    expect(buildHelp(pictured).sv.pages["a-page"]?.blocks).toEqual([]);
    const size = { width: 800, height: 600 };
    expect(buildHelp(pictured, { picture: () => size }).sv.pages["a-page"]?.blocks).toEqual([
      { type: "picture", id: "list", alt: "Listan", ...size },
    ]);
  });
});

describe("the topics", () => {
  it.each(Object.entries(HELP_TOPICS))("%s leads to a page and section", (_topic, target) => {
    for (const locale of SUPPORTED_LOCALES) {
      const entry = built[locale].index.pages.find((p) => p.id === target.page);
      expect(entry, `${locale}/${target.page}`).toBeDefined();
      if (target.section) expect(entry!.sections.map((s) => s.id)).toContain(target.section);
    }
  });

  const messages = (locale: (typeof SUPPORTED_LOCALES)[number]) =>
    Object.entries(templates[locale].helpTopics as Record<string, Catalogue>).flatMap(
      ([area, texts]) =>
        Object.entries(texts).map(([name, text]) => [`${area}.${name}`, text as string] as const),
    );

  it.each(SUPPORTED_LOCALES)("%s: each has a short text, and no text is left over", (locale) => {
    const texts = messages(locale);
    expect(texts.map(([topic]) => topic).sort()).toEqual(Object.keys(HELP_TOPICS).sort());
    // One or two sentences.
    expect(texts.filter(([, text]) => text.length > 200).map(([topic]) => topic)).toEqual([]);
    // They are in the app's bundle (at most 20 KB per language).
    expect(Buffer.byteLength(JSON.stringify(texts))).toBeLessThan(20 * 1024);
  });

  it("are written or waiting, not both", () => {
    expect(Object.keys(HELP_TOPICS_WAITING).filter((t) => t in HELP_TOPICS)).toEqual([]);
    expect(hasHelp("chat.mine")).toBe(true);
    expect(hasHelp("fees.plans")).toBe("fees.plans" in HELP_TOPICS);
  });
});

describe("the reader's own guides", () => {
  it("come first by what they may do", () => {
    const { own, others } = ownGuidesFirst(
      built.sv.index.guides,
      new Set(["activity.responses.read"]),
    );
    expect(own.map((g) => g.id)).toEqual(["leader"]);
    expect(others.map((g) => g.id)).not.toContain("leader");
    expect(ownGuidesFirst(built.sv.index.guides, new Set()).own).toEqual([]);
  });
});
