// SPDX-License-Identifier: AGPL-3.0-only
// Every page has a "?" (P3.14): it declares a help topic, or is listed with
// a reason in help-exclusions.ts. For a new page: add its topic, its short
// text and its help page (docs/development.md, "Help texts").

import { readdirSync, readFileSync } from "node:fs";

import { HELP_TOPICS, HELP_TOPICS_WAITING } from "@laganda/help";
import { readHelp, screensOf } from "@laganda/help/build";
import { describe, expect, it } from "vitest";

import { HELP_EXCLUSIONS } from "./help-exclusions.ts";

const read = (directory: URL, pattern: RegExp): Map<string, string> =>
  new Map(
    readdirSync(directory, { recursive: true, encoding: "utf8" })
      .filter((file) => pattern.test(file))
      .map((file) => [
        file,
        readFileSync(new URL(file.split("/").map(encodeURIComponent).join("/"), directory), "utf8"),
      ]),
  );

/** Route → source, e.g. "/clubs/[clubId]/roles". */
const pages = new Map(
  [...read(new URL("./app/", import.meta.url), /(^|\/)page\.tsx$/)].map(([file, source]) => [
    `/${file
      .split("/")
      .slice(0, -1)
      .filter((part) => !part.startsWith("("))
      .join("/")}`,
    source,
  ]),
);

const topicsIn = (source: string): string[] =>
  [...source.matchAll(/(?:helpTopic|<HelpButton\s+topic)="([^"]+)"/g)].map((m) => m[1]!);

const covers = (entry: string, route: string) =>
  entry.endsWith("/*") ? `${route}/`.startsWith(entry.slice(0, -1)) : route === entry;
const excluded = (route: string) => Object.keys(HELP_EXCLUSIONS).some((e) => covers(e, route));

const known = new Set<string>([...Object.keys(HELP_TOPICS), ...Object.keys(HELP_TOPICS_WAITING)]);

describe("help topics", () => {
  it("are declared by every page, or the page is listed with a reason", () => {
    expect(pages.size).toBeGreaterThan(150);
    const without = [...pages]
      .filter(([route, source]) => !excluded(route) && !/helpTopic="/.test(source))
      .map(([route]) => route);
    expect(without).toEqual([]);
  });

  it("exist in the registry", () => {
    const unknown = [...pages].flatMap(([route, source]) =>
      topicsIn(source)
        .filter((topic) => !known.has(topic))
        .map((topic) => `${route}: ${topic}`),
    );
    expect(unknown).toEqual([]);
  });

  it("are all used, on the web or in the app", () => {
    const sources = [
      ...read(new URL("./", import.meta.url), /\.tsx$/).values(),
      ...read(new URL("../../mobile/src/", import.meta.url), /\.tsx$/).values(),
    ];
    const used = new Set(sources.flatMap(topicsIn));
    expect([...known].filter((topic) => !used.has(topic))).toEqual([]);
  });

  it("list only pages that exist as not needing one", () => {
    const stale = Object.keys(HELP_EXCLUSIONS).filter(
      (entry) => ![...pages.keys()].some((route) => covers(entry, route)),
    );
    expect(stale).toEqual([]);
  });
});

describe("help pages", () => {
  it("say which pages they are about, and those exist", () => {
    const missing = readHelp().sv.flatMap((source) =>
      screensOf(source)
        .filter((screen) => !pages.has(screen))
        .map((screen) => `${source.id}: ${screen}`),
    );
    expect(missing).toEqual([]);
  });
});
