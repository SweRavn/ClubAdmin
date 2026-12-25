// SPDX-License-Identifier: AGPL-3.0-only
// The manifesto on the web's About page, from the files at the repository's
// root (MANIFESTO.sv.md is the original), so that it is written in one place.
// Links to other files are marked `repo:`; the page points them at the source
// of the running version.

import { readFileSync } from "node:fs";

import { type Locale, SUPPORTED_LOCALES } from "@laganda/i18n";

export type Manifesto = Record<Locale, string>;

const FILES: Record<Locale, string> = {
  sv: "MANIFESTO.sv.md",
  en: "MANIFESTO.md",
  nb: "MANIFESTO.nb.md",
};

const starts = (line: string): boolean => /^(#|- |\d+\. )/.test(line);

/**
 * The text below the title and the line of other languages, one line per
 * paragraph and list item: the shared Markdown subset keeps line breaks.
 */
export function manifestoText(markdown: string): string {
  const out: string[] = [];
  for (const raw of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    if (line.startsWith("# ") || line.startsWith("*[")) continue;
    const previous = out.at(-1);
    if (line && previous && !previous.startsWith("#") && !starts(line)) {
      out[out.length - 1] = `${previous} ${line}`;
    } else out.push(line);
  }
  return out
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/\]\((?!https:|mailto:)([^)\s]+)\)/g, "](repo:$1)")
    .trim();
}

export function readManifesto(): Manifesto {
  return Object.fromEntries(
    SUPPORTED_LOCALES.map((locale) => [
      locale,
      manifestoText(readFileSync(new URL(`../../../${FILES[locale]}`, import.meta.url), "utf8")),
    ]),
  ) as Manifesto;
}
