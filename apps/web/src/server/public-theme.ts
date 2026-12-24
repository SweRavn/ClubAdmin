// SPDX-License-Identifier: AGPL-3.0-only
// The colours of a club's page as a small stylesheet (P3.11, ADR 0077,
// decision 20): its address says the two colours, its class carries every
// colour of the page. A file and not a style in the page, so the same markup
// works in the settings' preview under the member pages' CSP.

import { HEX_COLOUR, themeColours } from "@laganda/shared";

const plain = (hex: string) => hex.slice(1);

export const themeClass = (colours: { primary: string; accent: string }): string =>
  `pp-${plain(colours.primary)}-${plain(colours.accent)}`;
export const themeHref = (colours: { primary: string; accent: string }): string =>
  `/public-theme/${plain(colours.primary)}-${plain(colours.accent)}.css`;

/** The stylesheet for an address, or null if it does not name two colours. */
export function themeStylesheet(name: string): string | null {
  const [, primary, accent] = /^([0-9a-f]{6})-([0-9a-f]{6})\.css$/.exec(name) ?? [];
  if (!primary || !accent) return null;
  const [a, b] = [`#${primary}`, `#${accent}`];
  if (!HEX_COLOUR.test(a) || !HEX_COLOUR.test(b)) return null;
  const c = themeColours(a, b);
  const variables: Record<string, string> = {
    // The page is light whatever the visitor's device prefers: the colours are computed for it.
    "color-scheme": "light",
    "--ca-bg": "#ffffff",
    "--ca-surface": "#f3f4f6",
    "--ca-surface-raised": "#ffffff",
    "--ca-fg": "#161a22",
    "--ca-muted": "#4b5362",
    "--ca-border": "#d6dae2",
    "--ca-accent": c.text,
    "--ca-accent-fg": "#ffffff",
    "--ca-focus": c.text,
    "--pp-primary": c.primary,
    "--pp-on-primary": c.onPrimary,
    "--pp-line": c.accent,
    "--pp-on-line": c.onAccent,
  };
  return `.${themeClass({ primary: a, accent: b })}{${Object.entries(variables)
    .map(([key, value]) => `${key}:${value}`)
    .join(";")}}\n`;
}
