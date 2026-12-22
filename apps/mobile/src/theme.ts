// SPDX-License-Identifier: AGPL-3.0-only
// Colours, spacing and type for light and dark mode, matching the web tokens
// (packages/ui/src/tokens.css). Contrast ≥ 4.5:1 for text on its background.
// Two densities (P3.1, ADR 0059): "compact" (the default) and "comfortable";
// screens take spacing and font sizes from here, never as literals, and the
// touch target stays 44 pt in both (rows and controls keep a minimum height
// or a hit slop instead of padding). Text scales with the system font size.

import { createContext, createElement, type ReactNode, useContext, useState } from "react";
import { useColorScheme } from "react-native";

import { appSettings } from "./cache/settings.ts";

export type Density = "compact" | "comfortable";
export const DENSITIES: readonly Density[] = ["compact", "comfortable"];

export interface Theme {
  dark: boolean;
  density: Density;
  colors: {
    bg: string;
    surface: string;
    fg: string;
    muted: string;
    border: string;
    accent: string;
    accentFg: string;
    accentSoft: string;
    warning: string;
    warningFg: string;
    danger: string;
  };
  /** Spacing step n (4 pt per step, 3 pt from the second step when compact). */
  space: (n: number) => number;
  /** Minimum touch target (pt), the same in both densities. */
  touch: number;
  /** Font sizes (pt, before the system's font scale); `clock` is read from a distance. */
  type: {
    clock: number;
    title: number;
    h1: number;
    h2: number;
    body: number;
    small: number;
    tiny: number;
  };
  /** Layout: the screen's padding, the gap between sections, a row's vertical padding. */
  layout: { screen: number; sections: number; rowPadding: number };
}

const comfortableSpace = (n: number) => n * 4;
const compactSpace = (n: number) => (n <= 1 ? n * 4 : n * 3);

const DENSITY: Record<Density, Pick<Theme, "space" | "type" | "layout">> = {
  comfortable: {
    space: comfortableSpace,
    type: { clock: 32, title: 20, h1: 24, h2: 18, body: 16, small: 14, tiny: 13 },
    layout: { screen: 16, sections: 20, rowPadding: 8 },
  },
  compact: {
    space: compactSpace,
    type: { clock: 32, title: 18, h1: 20, h2: 16, body: 15, small: 13, tiny: 12 },
    layout: { screen: 12, sections: 12, rowPadding: 4 },
  },
};

const lightColors: Theme["colors"] = {
  bg: "#f7f8fa",
  surface: "#ffffff",
  fg: "#16202c",
  muted: "#4f5d6d",
  border: "#d4d9e0",
  accent: "#1f4e79",
  accentFg: "#ffffff",
  accentSoft: "#e3edf7",
  warning: "#fff4d6",
  warningFg: "#5c4300",
  danger: "#a3241b",
};

const darkColors: Theme["colors"] = {
  bg: "#0f151c",
  surface: "#18212c",
  fg: "#eef2f6",
  muted: "#a9b4c0",
  border: "#2c3a4a",
  accent: "#8cc2f2",
  accentFg: "#0b1a29",
  accentSoft: "#1d3046",
  warning: "#3d3010",
  warningFg: "#ffe3a3",
  danger: "#ff8a80",
};

export type ThemePreference = "light" | "dark" | "system" | null | undefined;

export function themeFor(
  preference: ThemePreference,
  system: string | null | undefined,
  density: Density = "compact",
): Theme {
  const mode = preference === "light" || preference === "dark" ? preference : system;
  const dark = mode === "dark";
  return { dark, density, colors: dark ? darkColors : lightColors, touch: 44, ...DENSITY[density] };
}

const ThemeContext = createContext<ThemePreference>(null);
const DensityContext = createContext<{ density: Density; setDensity: (d: Density) => void }>({
  density: "compact",
  setDensity: () => undefined,
});

/** The user's theme preference (GET /me) for everything below. */
export function ThemeProvider({
  preference,
  children,
}: {
  preference: ThemePreference;
  children: ReactNode;
}) {
  return createElement(ThemeContext.Provider, { value: preference }, children);
}

/** This phone's density ("Kompakt"/"Luftigt", kept on the phone) for everything below. */
export function DensityProvider({
  initial,
  children,
}: {
  /** For tests; otherwise read from the phone's settings. */
  initial?: Density;
  children: ReactNode;
}) {
  const [density, set] = useState<Density>(() => initial ?? appSettings.density());
  const setDensity = (next: Density) => {
    appSettings.setDensity(next);
    set(next);
  };
  return createElement(DensityContext.Provider, { value: { density, setDensity } }, children);
}

export function useDensity() {
  return useContext(DensityContext);
}

export function useTheme(): Theme {
  const system = useColorScheme();
  const { density } = useContext(DensityContext);
  return themeFor(useContext(ThemeContext), system, density);
}
