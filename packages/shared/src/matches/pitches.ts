// SPDX-License-Identifier: AGPL-3.0-only
// The drawing of each pitch (P3.22), the same in the app and on the web:
// lines in a box 100 wide, the opponent's goal at the top and one's own at
// the bottom.

import type { MatchPitch } from "./formats.ts";

export type PitchShape =
  | { type: "line"; x1: number; y1: number; x2: number; y2: number; thick?: boolean }
  | { type: "circle"; cx: number; cy: number; r: number }
  | { type: "rect"; x: number; y: number; width: number; height: number; rx?: number }
  | { type: "path"; d: string };

export interface PitchDrawing {
  /** The box is 100 wide and this high. */
  height: number;
  shapes: readonly PitchShape[];
}

const HEIGHT: Record<MatchPitch, number> = {
  football: 125,
  floorball: 125,
  handball: 125,
  ice_hockey: 125,
  basketball: 120,
  volleyball: 110,
  badminton: 112,
  beach_volleyball: 104,
  plain: 110,
};
const CORNERS: Partial<Record<MatchPitch, number>> = { ice_hockey: 14, floorball: 6 };

const across = (y: number, thick?: boolean): PitchShape => ({
  type: "line",
  x1: 2,
  y1: y,
  x2: 98,
  y2: y,
  ...(thick ? { thick } : {}),
});
const box = (x: number, y: number, width: number, height: number): PitchShape => ({
  type: "rect",
  x,
  y,
  width,
  height,
});
const circle = (cx: number, cy: number, r: number): PitchShape => ({ type: "circle", cx, cy, r });

function inside(pitch: MatchPitch, h: number): PitchShape[] {
  const half = h / 2;
  switch (pitch) {
    case "football":
      return [
        across(half),
        circle(50, half, 12),
        box(22, 2, 56, 17),
        box(22, h - 19, 56, 17),
        box(37, 2, 26, 7),
        box(37, h - 9, 26, 7),
      ];
    case "floorball":
      return [across(half), box(36, 9, 28, 14), box(36, h - 23, 28, 14), circle(50, half, 1)];
    case "ice_hockey":
      return [
        across(half),
        across(half - 18),
        across(half + 18),
        circle(50, half, 11),
        circle(24, 22, 9),
        circle(76, 22, 9),
        circle(24, h - 22, 9),
        circle(76, h - 22, 9),
      ];
    case "handball":
      return [
        across(half),
        { type: "path", d: "M 14 2 A 30 30 0 0 0 40 28 L 60 28 A 30 30 0 0 0 86 2" },
        {
          type: "path",
          d: `M 14 ${h - 2} A 30 30 0 0 1 40 ${h - 28} L 60 ${h - 28} A 30 30 0 0 1 86 ${h - 2}`,
        },
      ];
    case "basketball":
      return [
        across(half),
        circle(50, half, 10),
        box(34, 2, 32, 26),
        box(34, h - 28, 32, 26),
        { type: "path", d: "M 8 2 L 8 14 A 42 38 0 0 0 92 14 L 92 2" },
        { type: "path", d: `M 8 ${h - 2} L 8 ${h - 14} A 42 38 0 0 1 92 ${h - 14} L 92 ${h - 2}` },
      ];
    // One's own half; the net is at the top.
    case "volleyball":
      return [across(4, true), across(h / 3)];
    // One's own half within the outer lines, with the service lines.
    case "badminton":
      return [
        across(4, true),
        across(h * 0.31),
        across(h * 0.9),
        { type: "line", x1: 9, y1: 2, x2: 9, y2: h - 2 },
        { type: "line", x1: 91, y1: 2, x2: 91, y2: h - 2 },
        { type: "line", x1: 50, y1: h * 0.31, x2: 50, y2: h - 2 },
      ];
    // No attack line in the sand.
    case "beach_volleyball":
      return [across(4, true)];
    case "plain":
      return [across(half)];
  }
}

/** A kind this client does not know (a newer server's) is drawn plain. */
export function pitchDrawing(pitch: string): PitchDrawing {
  const kind = pitch in HEIGHT ? (pitch as MatchPitch) : "plain";
  const height = HEIGHT[kind];
  const outline: PitchShape = {
    type: "rect",
    x: 2,
    y: 2,
    width: 96,
    height: height - 4,
    rx: CORNERS[kind] ?? 1,
  };
  return { height, shapes: [outline, ...inside(kind, height)] };
}
