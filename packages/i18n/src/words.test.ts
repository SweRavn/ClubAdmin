// SPDX-License-Identifier: AGPL-3.0-only
// One word per thing (docs/word-list.md, P3.33): words that are not used in
// what people read. A chat is "chatt" / "chat", never "kanal" or "channel";
// a club is "förening" in Swedish, never "klubb" (Norwegian says "klubb").

import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { type Catalogue, catalogues } from "./index.ts";

/** Per language: the word that is not used, and the one that is. */
const NOT_USED = {
  sv: [
    [/kanal/i, "chatt"],
    [/klubb/i, "förening"],
  ],
  nb: [[/kanal/i, "chat"]],
  en: [[/channel/i, "chat"]],
} as const;
type Locale = keyof typeof NOT_USED;
const LOCALES = Object.keys(NOT_USED) as Locale[];

/** Messages that may have them, and why. */
const ALLOWED: readonly { keys: RegExp; why: string }[] = [
  {
    keys: /^functionSearch\.items\.[^.]+\.words$/,
    why: "words people search for: the old ones must still find the page",
  },
  {
    keys: /^consentTexts\.[^.]+\.v1$/,
    why: "what somebody agreed to is never edited (ADR 0041); a new version uses the word list",
  },
];

const ROOT = new URL("../../../", import.meta.url);

/** `file or key: text` for each text with a word that is not used. */
function found(locale: Locale, texts: Iterable<readonly [string, string]>): string[] {
  return [...texts].flatMap(([where, text]) =>
    NOT_USED[locale]
      .filter(([word]) => word.test(text))
      .map(([, use]) => `${where} (use "${use}"): ${text.trim().slice(0, 100)}`),
  );
}

function* messages(catalogue: Catalogue, path = ""): Generator<[string, string]> {
  for (const [name, value] of Object.entries(catalogue)) {
    const key = path ? `${path}.${name}` : name;
    if (typeof value === "string") yield [key, value];
    else yield* messages(value, key);
  }
}

describe.each(LOCALES)("words in %s", (locale) => {
  it("messages", () => {
    const texts = [...messages(catalogues[locale])].filter(
      ([key]) => !ALLOWED.some(({ keys }) => keys.test(key)),
    );
    expect(texts.length).toBeGreaterThan(1000);
    expect(found(locale, texts)).toEqual([]);
  });

  it("help pages (their search words may have them)", () => {
    const folder = new URL(`packages/help/content/${locale}/`, ROOT);
    const lines = readdirSync(folder).flatMap((file) =>
      readFileSync(new URL(file, folder), "utf8")
        .split("\n")
        .map((line, i) => [`${file}:${i + 1}`, line] as const)
        .filter(([, line]) => !line.startsWith("keywords:")),
    );
    expect(lines.length).toBeGreaterThan(100);
    expect(found(locale, lines)).toEqual([]);
  });

  it("the automations that come with the product", () => {
    const folder = new URL("applets/", ROOT);
    const texts: [string, string][] = [];
    const walk = (value: unknown, where: string) => {
      if (typeof value !== "object" || value === null) return;
      for (const [key, inner] of Object.entries(value)) {
        if (key === locale && typeof inner === "string") texts.push([where, inner]);
        else walk(inner, `${where}.${key}`);
      }
    };
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      walk(
        JSON.parse(readFileSync(new URL(`${entry.name}/applet.json`, folder), "utf8")),
        entry.name,
      );
    }
    expect(texts.length).toBeGreaterThan(5);
    expect(found(locale, texts)).toEqual([]);
  });
});

it("every exception is still needed", () => {
  const keys = LOCALES.flatMap((locale) =>
    found(locale, messages(catalogues[locale])).map((line) => line.split(" ")[0] ?? ""),
  );
  for (const { keys: allowed, why } of ALLOWED) {
    expect(
      keys.some((key) => allowed.test(key)),
      why,
    ).toBe(true);
  }
});
