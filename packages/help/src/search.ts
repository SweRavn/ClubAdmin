// SPDX-License-Identifier: AGPL-3.0-only
// Searching the help (P3.14), on the reader's device over the index: no
// query is ever sent anywhere. Every word asked for must be found in the
// page. Swedish and Norwegian write compounds as one word, so the start of
// a word counts for more than its middle, and both count: "avgift" finds
// "medlemsavgift". Where it is found counts most: a page about reminders
// comes before the pages that mention them.

import type { HelpIndex, HelpIndexPage } from "./types.ts";

export interface HelpHit {
  page: HelpIndexPage;
  /** The section whose heading matched, when the title did not. */
  section: { id: string; title: string } | null;
}

const WEIGHTS = { title: 12, keywords: 8, sections: 5, summary: 3 } as const;

/** Lower case, without accents except å, ä, ö, æ and ø, which are letters of their own. */
const plain = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^åäöæø]/gu, (c) => c.normalize("NFD").replace(/\p{M}/gu, ""))
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Endings dropped from the asked word, so that "påminnelser" finds "påminnelse". */
const ENDINGS = ["erna", "arna", "orna", "ene", "ane", "ar", "er", "or", "en", "et", "na", "s"];

const forms = (word: string): string[] => {
  const ending = ENDINGS.find((e) => word.endsWith(e) && word.length - e.length >= 4);
  return ending ? [word, word.slice(0, -ending.length)] : [word];
};

/** 4: the word itself, 3: starts a word, 1: inside a word (from three letters), 0: not there. */
function match(text: string, asked: string): number {
  let best = 0;
  for (const [i, form] of forms(asked).entries()) {
    for (const word of text.split(" ")) {
      const score =
        word === form
          ? 4
          : word.startsWith(form)
            ? 3
            : form.length >= 3 && word.includes(form)
              ? 1
              : 0;
      best = Math.max(best, i === 0 ? score : score * 0.8);
    }
  }
  return best;
}

/** The pages that hold every word of the query, the best first. */
export function searchHelp(index: Pick<HelpIndex, "pages">, query: string): HelpHit[] {
  const words = plain(query).split(" ").filter(Boolean).slice(0, 8);
  if (words.length === 0) return [];
  const hits: (HelpHit & { score: number })[] = [];
  for (const page of index.pages) {
    const fields = {
      title: plain(page.title),
      keywords: plain(page.keywords.join(" ")),
      sections: plain(page.sections.map((s) => s.title).join(" ")),
      summary: plain(page.summary),
    };
    let score = 0;
    let all = true;
    for (const word of words) {
      const found = (Object.keys(WEIGHTS) as (keyof typeof WEIGHTS)[]).map(
        (field) => match(fields[field], word) * WEIGHTS[field],
      );
      const best = Math.max(...found);
      if (best === 0) all = false;
      // Mostly where it is found best; the other places only decide between equals.
      score += best + found.reduce((a, b) => a + b, 0) / 100;
    }
    if (!all) continue;
    const inTitle = words.some((w) => match(fields.title, w) > 0);
    const section = inTitle
      ? undefined
      : page.sections.find((s) => words.some((w) => match(plain(s.title), w) > 0));
    hits.push({ page, section: section ?? null, score });
  }
  return hits
    .sort((a, b) => b.score - a.score || a.page.title.localeCompare(b.page.title))
    .map(({ page, section }) => ({ page, section }));
}
