// SPDX-License-Identifier: AGPL-3.0-only
// The product's mark and its ready-made variants (P3.32, ADR 0092,
// docs/graphic-profile.md): the one place with the drawings. The web draws
// them as SVG (packages/ui) and the app with react-native-svg, from the same
// paths. Everything is on a square of 64; a motif is in a box of -8 to 8.

/** The leg of the A, and the L whose foot is its bar. */
export const MARK_LEG =
  "M27.79 13.7A1.2 1.2 0 0 1 28.88 12L34.45 12A3 3 0 0 1 37.18 13.74L54.08 50.3A1.2 1.2 0 0 1 52.99 52L47.42 52A3 3 0 0 1 44.69 50.26z";
export const MARK_L =
  "M12 15A3 3 0 0 1 15 12L17.5 12A3 3 0 0 1 20.5 15L20.5 33A1 1 0 0 0 21.5 34L30.78 34A3 3 0 0 1 33.5 35.74L35.84 40.8A1.2 1.2 0 0 1 34.75 42.5L20 42.5A8 8 0 0 1 12 34.5z";

/** Where the mark is: alone in the middle, or lower to the left with a motif in the corner. */
export const MARK_ALONE = "translate(32 32) scale(1.15) translate(-33.5 -32)";
export const MARK_WITH_MOTIF = "translate(30.5 33.5) scale(1.1) translate(-33.5 -32)";
export const MOTIF_PLACE = "translate(50 15.5) scale(0.95)";
/** The radius of the tile's corners. */
export const TILE_RADIUS = 14;

export const LOOK_VARIANTS = [
  "general",
  "sport",
  "music",
  "scouting",
  "outdoors",
  "water",
  "winter",
  "dance",
  "culture",
  "games",
  "local",
  "animals",
] as const;
export type LookVariant = (typeof LOOK_VARIANTS)[number];

/** Filled, or a line of this width; white, or cut out in the tile's colour. */
export interface MotifShape {
  d: string;
  line?: number;
  cut?: true;
}

export interface VariantDrawing {
  /** The tile's colour, which the club's look is computed from. */
  tile: string;
  leg: string;
  motif: readonly MotifShape[];
}

export const LOOK_DRAWINGS: Readonly<Record<LookVariant, VariantDrawing>> = {
  general: { tile: "#7f5bb5", leg: "#dcc6f5", motif: [] },
  sport: {
    tile: "#2f74a8",
    leg: "#b9dcf5",
    motif: [
      { d: "M-7 0a7 7 0 1 0 14 0a7 7 0 1 0 -14 0z" },
      {
        d: "M-6.6-1.500C-3-1 .5-3 1.500-6.800M-4.500 5.200C-2.500 1.500 2.500-.5 6.900.5M1.200-1.600C2.500 1 2.700 4 1.800 6.700",
        line: 1.5,
        cut: true,
      },
    ],
  },
  music: {
    tile: "#a04d7c",
    leg: "#f7c6dd",
    motif: [
      {
        d: "M-4.200 1.300A3.100 2.600 -18 1 0-1.300 4.600V-3.400L5.200-4.900V1.200A3.100 2.600 -18 1 0 7.300 3.700V-8.200L-3.300-5.700V1.500z",
      },
    ],
  },
  scouting: {
    tile: "#3f7d54",
    leg: "#c2e6c5",
    motif: [{ d: "M0-8L8 6.500H-8z" }, { d: "M0-1L3.300 6.500H-3.300z", cut: true }],
  },
  outdoors: {
    tile: "#5b7a34",
    leg: "#dbe8ae",
    motif: [
      { d: "M0-8.500L4.500-2.500H2.700L6.500 3H1.300V7.500H-1.300V3H-6.500L-2.700-2.500H-4.500z" },
    ],
  },
  water: {
    tile: "#22808a",
    leg: "#b3e6e4",
    motif: [
      {
        d: "M-7.500-4C-5-6.500-2.500-6.500 0-4S5-1.500 7.500-4M-7.500 1C-5-1.500-2.500-1.500 0 1S5 3.500 7.500 1M-7.500 6C-5 3.500-2.500 3.500 0 6S5 8.500 7.500 6",
        line: 2.3,
      },
    ],
  },
  winter: {
    tile: "#4b6fb8",
    leg: "#cfe0fb",
    motif: [
      {
        d: "M0-7.500V7.500M-6.500-3.750L6.500 3.750M-6.500 3.750L6.500-3.750M-2-6.200L0-4.300 2-6.200M-2 6.200L0 4.300 2 6.200",
        line: 1.9,
      },
    ],
  },
  dance: {
    tile: "#b5506a",
    leg: "#fbcbd3",
    motif: [
      {
        d: "M0-7.500C1.800-7.500 2.800-5.800 2.600-4 4.300-5 6.500-4.600 7.100-2.800 7.700-1 6.300.6 4.500 1 5.900 2.400 6 4.600 4.500 5.700 3 6.800 1 6 0 4.400-1 6-3 6.800-4.500 5.700-6 4.600-5.900 2.400-4.500 1-6.300.6-7.700-1-7.100-2.800-6.500-4.600-4.300-5-2.600-4-2.800-5.800-1.800-7.500 0-7.500z",
      },
    ],
  },
  culture: {
    tile: "#8a4a9c",
    leg: "#ecc8f3",
    motif: [
      { d: "M-7-6.500C-3-5 3-5 7-6.500V0C7 4.500 3.500 7.500 0 8-3.500 7.500-7 4.500-7 0z" },
      {
        d: "M-4-1.500C-3.300-2.400-2.200-2.400-1.500-1.500M1.500-1.500C2.200-2.400 3.300-2.400 4-1.500M-3 2.500C-1.500 4.700 1.500 4.700 3 2.500",
        line: 1.4,
        cut: true,
      },
    ],
  },
  games: {
    tile: "#5a5fb0",
    leg: "#cdd0fa",
    motif: [
      {
        d: "M0-8A3.500 3.500 0 0 1 2.300-1.900C2.500 1 3.500 3 5 4.500H5.500V7.500H-5.500V4.500H-5C-3.500 3-2.500 1-2.300-1.900A3.500 3.500 0 0 1 0-8z",
      },
    ],
  },
  local: {
    tile: "#a85f3c",
    leg: "#f8d3bb",
    motif: [
      { d: "M0-7.500L8-.5H5.800V7H-5.800V-.5H-8z" },
      { d: "M-1.700 7V2H1.700V7z", cut: true },
    ],
  },
  animals: {
    tile: "#7d6a45",
    leg: "#ebdcb6",
    motif: [
      { d: "M-7.3999999999999995 -1.2a1.8 2.3 0 1 0 3.6 0a1.8 2.3 0 1 0 -3.6 0z" },
      { d: "M-4 -5a1.8 2.5 0 1 0 3.6 0a1.8 2.5 0 1 0 -3.6 0z" },
      { d: "M0.40000000000000013 -5a1.8 2.5 0 1 0 3.6 0a1.8 2.5 0 1 0 -3.6 0z" },
      { d: "M3.8 -1.2a1.8 2.3 0 1 0 3.6 0a1.8 2.3 0 1 0 -3.6 0z" },
      {
        d: "M0-1C2.500-1 5 2.500 4.500 4.800 4 7 1.800 6 0 6S-4 7-4.500 4.800C-5 2.500-2.500-1 0-1z",
      },
    ],
  },
};
