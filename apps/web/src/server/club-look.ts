// SPDX-License-Identifier: AGPL-3.0-only
// A club's colours for the pages for members as a small style sheet (P3.32,
// ADR 0092): its address says the one or two colours, its class carries them,
// as for the public pages (public-theme.ts). It replaces the accents, the
// focus ring and the club's line of tokens.css and nothing else, in the light
// and the dark theme.

import {
  HEX_COLOUR,
  lookAccent,
  type LookBase,
  type LookColours,
  lookPrimary,
  lookTheme,
} from "@laganda/shared";

/** What the style sheet is computed from; no accent: the first colour's own line. */
export interface ColourPair {
  primary: string;
  accent: string | null;
}
export const colourPair = (look: LookBase): ColourPair => ({
  primary: lookPrimary(look),
  accent: lookAccent(look),
});

const nameOf = ({ primary, accent }: ColourPair): string =>
  [primary, accent].flatMap((c) => (c ? [c.slice(1)] : [])).join("-");
export const lookClass = (colours: ColourPair): string => `cl-${nameOf(colours)}`;
export const lookHref = (colours: ColourPair): string => `/club-look/${nameOf(colours)}.css`;

const variables = (c: LookColours): string =>
  Object.entries({
    "--ca-accent": c.accent,
    "--ca-accent-fg": c.accentFg,
    "--ca-accent-soft": c.accentSoft,
    "--ca-focus": c.accent,
    "--ca-club-line": c.line,
  })
    .map(([key, value]) => `${key}:${value}`)
    .join(";");

/** The style sheet for an address, or null if it does not name one or two colours. */
export function lookStylesheet(name: string): string | null {
  const [, first, second] = /^([0-9a-f]{6})(?:-([0-9a-f]{6}))?\.css$/.exec(name) ?? [];
  if (!first) return null;
  const pair: ColourPair = { primary: `#${first}`, accent: second ? `#${second}` : null };
  if (!HEX_COLOUR.test(pair.primary) || (pair.accent && !HEX_COLOUR.test(pair.accent))) return null;
  const { light, dark } = lookTheme(pair.primary, pair.accent);
  const c = `.${lookClass(pair)}`;
  // The page's theme as tokens.css decides it; [data-preview] is the settings' preview.
  return `:root${c},${c}[data-preview="light"]{${variables(light)}}
@media (prefers-color-scheme:dark){:root${c}:not([data-theme="light"]){${variables(dark)}}}
:root${c}[data-theme="dark"],${c}[data-preview="dark"]{${variables(dark)}}
`;
}
