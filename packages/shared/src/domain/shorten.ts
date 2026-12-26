// SPDX-License-Identifier: AGPL-3.0-only
// Shortening a text for a list, an excerpt or a title without cutting a
// character in two. Lengths here are in UTF-16 units, as `maxLength` in the
// browser and the app counts them: an emoji takes two or more. The API (Zod)
// and the database count code points, never more, so what a form lets through
// always fits. An emoji put together of several (a family, a skin tone, a
// flag) is kept whole or left out.

const JOINER = "\u200d";
/** Belongs to the character before it: joiner, variation selector or accent, skin tone, tag. */
const CONTINUES = /^(?:\u200d|\p{M}|\p{Emoji_Modifier}|[\u{e0020}-\u{e007f}])/u;
const FLAG_HALF = /^[\u{1f1e6}-\u{1f1ff}]$/u;

/** At most `max` UTF-16 units of `text`, ending between two characters. */
export function clipText(text: string, max: number): string {
  if (text.length <= max) return text;
  const units = Array.from(text);
  /** Where the last whole character that fits ends. */
  let end = 0;
  let at = 0;
  let flagHalves = 0;
  for (let i = 0; i < units.length; i++) {
    const unit = units[i]!;
    const half = FLAG_HALF.test(unit);
    const inside =
      i > 0 && (CONTINUES.test(unit) || units[i - 1] === JOINER || (half && flagHalves % 2 === 1));
    if (!inside) end = at;
    flagHalves = half ? flagHalves + 1 : 0;
    at += unit.length;
    if (at > max) break;
  }
  return text.slice(0, end);
}

/** The text, or its beginning and "…", at most `max` UTF-16 units together. */
export function shorten(text: string, max: number): string {
  return text.length <= max ? text : `${clipText(text, max - 1).trimEnd()}…`;
}
