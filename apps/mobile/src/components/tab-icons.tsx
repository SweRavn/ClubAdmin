// SPDX-License-Identifier: AGPL-3.0-only
// The tabs' symbols (P3.34 part D), drawn here: a calendar, a speech bubble,
// a note on a board and three dots. Always with the tab's text under them,
// which is what screen readers read.

import type { ReactNode } from "react";
import type { ColorValue } from "react-native";
import Svg, { Circle, Path, Rect } from "react-native-svg";

const SIZE = 24;
const Frame = ({ color, children }: { color: ColorValue; children: ReactNode }) => (
  <Svg
    width={SIZE}
    height={SIZE}
    viewBox="0 0 24 24"
    fill="none"
    stroke={color}
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    {children}
  </Svg>
);

export const ScheduleIcon = ({ color }: { color: ColorValue }) => (
  <Frame color={color}>
    <Rect x={3} y={5} width={18} height={16} rx={2} />
    <Path d="M3 10h18M8 3v4M16 3v4" />
  </Frame>
);

export const ChatIcon = ({ color }: { color: ColorValue }) => (
  <Frame color={color}>
    <Path d="M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8l-5 4v-4H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z" />
  </Frame>
);

export const BoardIcon = ({ color }: { color: ColorValue }) => (
  <Frame color={color}>
    <Path d="M5 6h14v9l-5 5H5z" />
    <Path d="M14 20v-5h5M12 3v5M8.5 11.5h7" />
  </Frame>
);

export const MoreIcon = ({ color }: { color: ColorValue }) => (
  <Frame color={color}>
    {[5, 12, 19].map((x) => (
      <Circle key={x} cx={x} cy={12} r={1} fill={color} />
    ))}
  </Frame>
);
