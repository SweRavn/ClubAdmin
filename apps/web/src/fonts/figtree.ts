// SPDX-License-Identifier: AGPL-3.0-only
// Figtree, the typeface of the whole product (docs/graphic-profile.md), from
// our own server: no page tells a font company who visits. Nothing is
// preloaded: the 20 KB would compete with the style sheets for a phone's line
// and make the first text about 0.1 s later (docs/performance.md). The text is
// first drawn in the device's typeface, measured like Figtree so that nothing
// moves when it is swapped (fallback.css; Next's own knows only Arial, which
// Android lacks). Letters of other languages and the italics are only
// fetched by a page that has them. Letters that Figtree lacks (Greek, Cyrillic,
// Arabic) come from the device's own typeface.
// Licence: SIL Open Font License 1.1 (OFL.txt).
import localFont from "next/font/local";

const latin = localFont({
  src: "./figtree-latin-wght-normal.woff2",
  weight: "300 900",
  variable: "--font-figtree",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
    },
  ],
});
const italic = localFont({
  src: "./figtree-latin-wght-italic.woff2",
  weight: "300 900",
  style: "italic",
  variable: "--font-figtree-italic",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
});
const latinExtended = localFont({
  src: [
    { path: "./figtree-latin-ext-wght-normal.woff2", weight: "300 900", style: "normal" },
    { path: "./figtree-latin-ext-wght-italic.woff2", weight: "300 900", style: "italic" },
  ],
  variable: "--font-figtree-extended",
  display: "swap",
  preload: false,
  adjustFontFallback: false,
  declarations: [
    {
      prop: "unicode-range",
      value:
        "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+0304,U+0308,U+0329,U+1D00-1DBF,U+1E00-1E9F,U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF",
    },
  ],
});

/** The classes of `<html>`: they name the typeface for `--font-sans` in tokens.css. */
export const fontClass = `${latin.variable} ${italic.variable} ${latinExtended.variable}`;
