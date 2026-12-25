// SPDX-License-Identifier: AGPL-3.0-only
// Finding a function from what someone types (no request: the list is in the
// browser). Every word must be found: in the title, in what else people call
// it, or in the name of a group or a club ("närvaro F2015"). The start of a
// word is enough, accents may be left out and one letter may be wrong.

export interface FunctionItem {
  id: string;
  title: string;
  /** What else people call it, separated by spaces. */
  words: string;
  href: string;
  /** Which of the index's places it can be done in; `href` asks when there are several. */
  in?: readonly number[];
  /** The address in one of them, with [place] for its ID. */
  path?: string;
  /** What it is for or in, shown beside the title; empty in the chosen club. */
  about: string;
}
export interface FunctionIndex {
  /** The groups and clubs things can be done in. */
  places: readonly { id: string; name: string }[];
  /** Best first when nothing else decides. */
  items: readonly FunctionItem[];
}
export interface FunctionHit {
  key: string;
  title: string;
  about: string;
  href: string;
}

/** Said around what one wants to do; left out unless nothing else is written. */
const FILLERS = new Set(
  (
    "jag vill kan hur gör man en ett att och i på för till av om min mitt mina någon något " +
    "how do can i want to a an the and of in on for my is someone something " +
    "hvordan gjør jeg vil et å og er mi mitt mine noen noe"
  ).split(" "),
);

const words = (text: string): string[] =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean);

/** Without accents: "närvaro" and "narvaro" are the same. */
const bare = (word: string): string =>
  word
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/ø/g, "o")
    .replace(/æ/g, "a")
    .replace(/å/g, "a");

/** At most `limit` letters added, left out, changed or swapped with the next. */
function near(a: string, b: string, limit: number): boolean {
  if (Math.abs(a.length - b.length) > limit) return false;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      let cost = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        cost = Math.min(cost, before[j - 2]! + 1);
      row.push(cost);
    }
    before = last;
    last = row;
  }
  return last[b.length]! <= limit;
}

/** How well a word is what was typed: 1 the word itself, 0 not at all. */
export function wordScore(asked: string, word: string): number {
  if (word === asked) return 1;
  if (word.startsWith(asked)) return 0.85;
  const [a, w] = [bare(asked), bare(word)];
  if (w === a) return 0.95;
  if (w.startsWith(a)) return 0.8;
  // Another ending: "träningen" for "träning", "medlemmar" for "medlem".
  if (w.length >= 4 && a.startsWith(w) && a.length - w.length <= 4) return 0.7;
  // One wrong letter in a long word, or another form of it: "bjuder" for "bjuda".
  if (a.length >= 6 && a[0] === w[0] && near(a, w, 1)) return 0.65;
  let same = 0;
  while (same < a.length && a[same] === w[same]) same += 1;
  if (same >= 4 && a.length - same <= 2 && w.length - same <= 2) return 0.6;
  // Compounds: "avgift" in "medlemsavgift".
  if (a.length >= 3 && w.includes(a)) return 0.5;
  if (a.length >= 4) {
    const limit = a.length >= 8 ? 2 : 1;
    // The first letter is seldom wrong, and without it short words match anything.
    if (w[0] === a[0]) {
      if (near(a, w, limit)) return 0.45;
      if (w.length > a.length && near(a, w.slice(0, a.length), 1)) return 0.35;
    }
  }
  return 0;
}

const best = (asked: string, among: readonly string[]): number =>
  among.reduce((score, word) => Math.max(score, wordScore(asked, word)), 0);

interface Prepared {
  title: string[][];
  words: string[][];
  places: string[][];
}
const prepared = new WeakMap<FunctionIndex, Prepared>();
function prepare(index: FunctionIndex): Prepared {
  let known = prepared.get(index);
  if (!known) {
    known = {
      title: index.items.map((i) => words(i.title)),
      words: index.items.map((i) => words(i.words)),
      places: index.places.map((p) => words(p.name)),
    };
    prepared.set(index, known);
  }
  return known;
}

/** The function that opens a group (function-catalogue.ts). */
const GROUP_ITSELF = "groupHome";
/** At most this many groups named beside one function. */
const PLACES_SHOWN = 3;

/** What matches, the best first. */
export function findFunctions(index: FunctionIndex, query: string, limit = 8): FunctionHit[] {
  const typed = words(query).slice(0, 8);
  const meant = typed.filter((w) => !FILLERS.has(w));
  const asked = meant.length > 0 ? meant : typed;
  if (asked.length === 0) return [];
  const text = prepare(index);
  // The groups and clubs each word names: from its start, not by a guess.
  const named = asked.map(
    (word) =>
      new Set(
        text.places.flatMap((name, i) =>
          name.some((w) => w.startsWith(word) || bare(w).startsWith(bare(word))) ? [i] : [],
        ),
      ),
  );
  const hits: { score: number; order: number; found: FunctionHit[] }[] = [];
  index.items.forEach((item, order) => {
    let score = 0;
    let inTitle = 0;
    let byPlace = 0;
    let places: readonly number[] | null = null;
    for (const [i, word] of asked.entries()) {
      const title = best(word, text.title[order]!);
      const other = best(word, text.words[order]!);
      const own = Math.max(title * 10, other * 8);
      const among: readonly number[] = (places ?? item.in ?? []).filter((p) => named[i]!.has(p));
      // Weakly like the function but the start of a group's name: the group is meant.
      if (among.length > 0 && own < 5) {
        places = among;
        byPlace += 1;
        score += 4;
      } else if (own > 0) {
        score += own;
        if (title > 0) inTitle += 1;
      } else return;
    }
    // Only a group's name: the group itself, not every function there is in it.
    if (byPlace === asked.length && item.id !== GROUP_ITSELF) return;
    score = score / asked.length + inTitle / text.title[order]!.length;
    const one = { key: item.id, title: item.title, about: item.about, href: item.href };
    const found =
      places && item.path && places.length <= PLACES_SHOWN
        ? places.map((p) => {
            const place = index.places[p]!;
            return {
              ...one,
              key: `${item.id}-${place.id}`,
              about: place.name,
              href: item.path!.replaceAll("[place]", place.id),
            };
          })
        : [one];
    hits.push({ score, order, found });
  });
  // Much weaker than the best is noise.
  const least = Math.max(0, ...hits.map((h) => h.score)) * 0.6;
  return hits
    .filter((h) => h.score >= least)
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .flatMap((h) => h.found)
    .slice(0, limit);
}

/**
 * The question as the help would have it: without the filler, and each word
 * spelled as it is in the functions' texts ("narvaro" → "närvaro"). For when
 * the help, which keeps å, ä and ö apart, finds nothing for what was typed.
 */
export function respelled(index: FunctionIndex, query: string): string {
  const text = prepare(index);
  const known = [...new Set([...text.title, ...text.words].flat())];
  return words(query)
    .filter((w) => !FILLERS.has(w))
    .map((asked) => {
      let [closest, score] = [asked, 0];
      for (const word of known) {
        const s = wordScore(asked, word);
        // Not a compound that only holds it.
        if (s > score && s !== 0.5) [closest, score] = [word, s];
      }
      return closest;
    })
    .join(" ");
}
