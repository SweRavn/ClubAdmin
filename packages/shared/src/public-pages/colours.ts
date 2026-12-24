// SPDX-License-Identifier: AGPL-3.0-only
// The colours of a club's page (P3.11, ADR 0077, decision 20): the club gives
// one or two, the rest is computed so that no choice makes the page
// unreadable (WCAG 2.2 AA: 4.5:1 for text, 3:1 for controls).

export const HEX_COLOUR = /^#[0-9a-f]{6}$/;

type Rgb = readonly [number, number, number];

function parse(hex: string): Rgb {
  if (!HEX_COLOUR.test(hex)) throw new Error("not a colour");
  return [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as unknown as Rgb;
}
const format = (rgb: Rgb): string =>
  `#${rgb.map((c) => Math.round(c).toString(16).padStart(2, "0")).join("")}`;

function luminance(hex: string): number {
  const [r, g, b] = parse(hex).map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as unknown as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The WCAG contrast between two colours (1 to 21). */
export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** The page's own backgrounds: text and controls are readable on both. */
export const PAGE_BACKGROUND = "#ffffff";
export const PANEL_BACKGROUND = "#f3f4f6";

/** The colour, darkened in small steps until it stands out from both backgrounds. */
function darkenTo(hex: string, ratio: number): string {
  let rgb = parse(hex);
  let colour = hex;
  while (contrast(colour, PANEL_BACKGROUND) < ratio) {
    rgb = rgb.map((c) => c * 0.96 - 0.5).map((c) => Math.max(0, c)) as unknown as Rgb;
    colour = format(rgb);
  }
  return colour;
}

/** White or black, whichever is easier to read on the colour (always at least 4.5:1). */
const textOn = (background: string): string =>
  contrast(background, "#ffffff") >= contrast(background, "#000000") ? "#ffffff" : "#000000";

export interface ThemeColours {
  /** The club's first colour, for areas (the header of `bold`). */
  primary: string;
  /** Text on `primary`. */
  onPrimary: string;
  /** Links and headings on the page: the first colour, dark enough to read. */
  text: string;
  /** Buttons and lines: the second colour (or the first), visible against the page. */
  accent: string;
  /** Text on `accent`. */
  onAccent: string;
  /** What was made darker than the club chose, for "Vi gjorde din gula lite mörkare". */
  adjusted: ("primary" | "accent")[];
}

export function themeColours(primary: string, accent: string | null): ThemeColours {
  const text = darkenTo(primary, 4.5);
  const second = accent ?? primary;
  const shownAccent = darkenTo(second, 3);
  return {
    primary,
    onPrimary: textOn(primary),
    text,
    accent: shownAccent,
    onAccent: textOn(shownAccent),
    adjusted: [
      ...(text !== primary ? (["primary"] as const) : []),
      ...(accent !== null && shownAccent !== accent ? (["accent"] as const) : []),
    ],
  };
}
