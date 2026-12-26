// SPDX-License-Identifier: AGPL-3.0-only
// A club's colours in the pages for members and in the app (P3.32, ADR 0092,
// decision 3). The club gives one or two; what is shown is computed for the
// light and the dark theme, so that text always has a contrast of at least
// 4.5:1 and lines and rings 3:1, on every background of the theme.

import { contrast, HEX_COLOUR } from "../public-pages/colours.ts";
import { LOOK_DRAWINGS, type LookVariant, type VariantDrawing } from "./drawings.ts";

/** What a theme's accents are seen against (packages/ui/src/tokens.css, apps/mobile/src/theme.ts). */
export const LOOK_BACKGROUNDS = {
  light: ["#ffffff", "#f6f4f9", "#f8f7fa"],
  dark: ["#131017", "#1b1721", "#241f2c"],
} as const;
/** The theme's text, which is also read on the soft accent. */
export const LOOK_TEXT = {
  light: ["#1d1626", "#5b5366"],
  dark: ["#ece8f2", "#b0a8bd"],
} as const;

/** The product's own ("Syren"): what applies without a club. */
export const PRODUCT_LOOK = {
  light: { accent: "#7650ad", accentFg: "#ffffff", accentSoft: "#f0e9fa" },
  dark: { accent: "#cbb2f0", accentFg: "#1a1322", accentSoft: "#32264a" },
} as const;

export interface LookColours {
  /** Buttons, links, the chosen tab and the focus ring. */
  accent: string;
  /** Text on `accent`. */
  accentFg: string;
  /** The background of what is chosen. */
  accentSoft: string;
  /** The club's second colour (or its first) as a line. */
  line: string;
}
export const LOOK_ADJUSTMENTS = [
  "primary_light",
  "primary_dark",
  "accent_light",
  "accent_dark",
] as const;
export type LookAdjustment = (typeof LOOK_ADJUSTMENTS)[number];

export interface LookTheme {
  light: LookColours;
  dark: LookColours;
  /** Which of the club's colours are shown darker or lighter than chosen, and where. */
  adjusted: LookAdjustment[];
}

type Rgb = readonly [number, number, number];
const rgb = (hex: string): Rgb => {
  if (!HEX_COLOUR.test(hex)) throw new Error("not a colour");
  return [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as unknown as Rgb;
};
/** `share` of the colour, the rest of `other`. */
export function mixColours(colour: string, other: string, share: number): string {
  const [a, b] = [rgb(colour), rgb(other)];
  return `#${a
    .map((c, i) => Math.round(c * share + b[i]! * (1 - share)))
    .map((c) => c.toString(16).padStart(2, "0"))
    .join("")}`;
}

const STEPS = 50;
/** The colour moved towards `end` in small steps until it can be told from all of these. */
function until(colour: string, end: string, against: readonly string[], ratio: number): string {
  for (let step = 0; step < STEPS; step++) {
    const shown = mixColours(colour, end, 1 - step / STEPS);
    if (against.every((b) => contrast(shown, b) >= ratio)) return shown;
  }
  return end;
}

/** The most of the colour, up to `most`, that text can still be read on. */
function soft(colour: string, base: string, text: readonly string[], most: number): string {
  for (let share = most; share > 0; share -= 0.01) {
    const shown = mixColours(colour, base, share);
    if (text.every((t) => contrast(t, shown) >= 4.5)) return shown;
  }
  return base;
}

const DARK_FG = "#1a1322";

export function lookTheme(primary: string, accent: string | null): LookTheme {
  const second = accent ?? primary;
  const lightSoft = soft(primary, "#ffffff", LOOK_TEXT.light, 0.13);
  const darkSoft = soft(primary, LOOK_BACKGROUNDS.dark[0], LOOK_TEXT.dark, 0.35);
  const onLight = until(primary, "#000000", [...LOOK_BACKGROUNDS.light, lightSoft], 4.5);
  // Brighter than it must be: a colour that only just passes is dull on black.
  const onDark = until(primary, "#ffffff", [...LOOK_BACKGROUNDS.dark, darkSoft], 5.5);
  const light: LookColours = {
    accent: onLight,
    accentFg: "#ffffff",
    accentSoft: lightSoft,
    line: until(second, "#000000", LOOK_BACKGROUNDS.light, 3),
  };
  const dark: LookColours = {
    accent: onDark,
    accentFg: DARK_FG,
    accentSoft: darkSoft,
    line: until(second, "#ffffff", LOOK_BACKGROUNDS.dark, 3),
  };
  return {
    light,
    dark,
    adjusted: [
      ...(light.accent === primary ? [] : (["primary_light"] as const)),
      ...(dark.accent === primary ? [] : (["primary_dark"] as const)),
      ...(accent === null || light.line === accent ? [] : (["accent_light"] as const)),
      ...(accent === null || dark.line === accent ? [] : (["accent_dark"] as const)),
    ],
  };
}

/** The two colours that a look is computed from. */
export interface LookBase {
  variant: LookVariant;
  /** The club's own colours; null: the variant's. */
  primaryColour: string | null;
  accentColour: string | null;
}

/** The drawing of a variant; the product's own for one that this version does not know. */
export const drawingOf = (variant: LookVariant): VariantDrawing =>
  (LOOK_DRAWINGS as Partial<Record<LookVariant, VariantDrawing>>)[variant] ?? LOOK_DRAWINGS.general;

export const lookPrimary = (look: LookBase): string =>
  look.primaryColour ?? drawingOf(look.variant).tile;
/** The second colour belongs to a first one of the club's own. */
export const lookAccent = (look: LookBase): string | null =>
  look.primaryColour ? look.accentColour : null;

/** Whether this is exactly the product's own look, which needs no computing. */
export const isProductLook = (look: LookBase): boolean =>
  look.primaryColour === null && look.variant === "general";

/** The mark's two colours: the variant's, or the club's own with white still told from the tile. */
export function markColours(look: LookBase): { tile: string; leg: string } {
  const drawing = drawingOf(look.variant);
  if (!look.primaryColour) return { tile: drawing.tile, leg: drawing.leg };
  const tile = until(look.primaryColour, "#000000", ["#ffffff"], 3);
  return { tile, leg: mixColours(tile, "#ffffff", 0.3) };
}
