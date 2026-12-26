// SPDX-License-Identifier: AGPL-3.0-only
// Colours, spacing and type for light and dark mode, matching the web tokens
// (packages/ui/src/tokens.css). Contrast ≥ 4.5:1 for text on its background.
// Two densities (P3.1, ADR 0059): "compact" (the default) and "comfortable";
// screens take spacing and font sizes from here, never as literals, and the
// touch target stays 44 pt in both (rows and controls keep a minimum height
// or a hit slop instead of padding). Text scales with the system font size.

import {
  isProductLook,
  lookAccent,
  type LookBase,
  type LookColours,
  lookPrimary,
  lookTheme,
  PRODUCT_LOOK,
} from "@laganda/shared";
import {
  createContext,
  createElement,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import { AccessibilityInfo, type TextStyle, useColorScheme } from "react-native";

import { appSettings } from "./cache/settings.ts";

/**
 * The typeface of the whole app. The files are built into the app under this
 * name (app.config.ts), so nothing is loaded at start.
 */
export const FONT_FAMILY = "Figtree";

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
    /** "Viewing as": the product's own, whatever the club chose (ADR 0092). */
    viewingAs: string;
    viewingAsAction: string;
  };
  /** The club's line under the header (P3.32); null: the product's look, without one. */
  clubLine: string | null;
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
  bg: "#f8f7fa",
  surface: "#ffffff",
  fg: "#1d1626",
  muted: "#5b5366",
  border: "#dcd5e5",
  ...PRODUCT_LOOK.light,
  warning: "#fff4d6",
  warningFg: "#5c4300",
  danger: "#a3241b",
  viewingAs: PRODUCT_LOOK.light.accentSoft,
  viewingAsAction: PRODUCT_LOOK.light.accent,
};

const darkColors: Theme["colors"] = {
  bg: "#131017",
  surface: "#1b1721",
  fg: "#ece8f2",
  muted: "#b0a8bd",
  border: "#40374d",
  ...PRODUCT_LOOK.dark,
  warning: "#3d3010",
  warningFg: "#ffe3a3",
  danger: "#ff8a80",
  viewingAs: PRODUCT_LOOK.dark.accentSoft,
  viewingAsAction: PRODUCT_LOOK.dark.accent,
};

/**
 * The band that says "test server" (S.4, ADR 0086 decision 7): the same in
 * light, dark and every club's look, and used for nothing else. Contrast 8:1.
 */
export const TEST_BAND = { bg: "#ff9f1c", fg: "#1d1626" } as const;

export type ThemePreference = "light" | "dark" | "system" | null | undefined;

/** What a club's look changes, for both modes; null: nothing (the product's own look). */
export function clubColours(
  look: LookBase | null | undefined,
): Record<"light" | "dark", LookColours> | null {
  if (!look || isProductLook(look)) return null;
  try {
    return lookTheme(lookPrimary(look), lookAccent(look));
  } catch {
    // A colour that this version cannot read must not stop the app.
    return null;
  }
}

export function themeFor(
  preference: ThemePreference,
  system: string | null | undefined,
  density: Density = "compact",
  club: ReturnType<typeof clubColours> = null,
): Theme {
  const mode = preference === "light" || preference === "dark" ? preference : system;
  const dark = mode === "dark";
  const own = dark ? darkColors : lightColors;
  const { line, ...accents } = club ? club[dark ? "dark" : "light"] : { line: null };
  return {
    dark,
    density,
    colors: { ...own, ...accents },
    clubLine: line,
    touch: 44,
    ...DENSITY[density],
  };
}

const ThemeContext = createContext<ThemePreference>(null);
const LookContext = createContext<ReturnType<typeof clubColours>>(null);
const DensityContext = createContext<{ density: Density; setDensity: (d: Density) => void }>({
  density: "compact",
  setDensity: () => undefined,
});

type FontWeight = "400" | "500" | "600" | "700" | "800";

/** The weight of a style, which may be a number or a word. */
export function fontWeightOf(weight: TextStyle["fontWeight"]): FontWeight {
  if (weight == null || weight === "normal") return "400";
  if (weight === "bold") return "700";
  const known = String(weight);
  return known in BOLDER ? (known as FontWeight) : Number(known) < 400 ? "400" : "800";
}

/** One step up, among the weights the app has files for. */
const BOLDER: Record<FontWeight, FontWeight> = {
  "400": "600",
  "500": "700",
  "600": "700",
  "700": "800",
  "800": "800",
};

const plainWeight = { bold: false, of: (weight: FontWeight) => weight };
const bolderWeight = { bold: true, of: (weight: FontWeight) => BOLDER[weight] };
const FontWeightContext = createContext<typeof plainWeight>(plainWeight);

/**
 * "Bold Text" in the iPhone's settings: iOS makes only its own font bolder, so
 * the app takes the next weight itself. React Native does not tell of the same
 * setting on Android (it is always off there, as it was with Android's font).
 */
export function useFontWeight() {
  return useContext(FontWeightContext);
}

function useBoldText(): boolean {
  const [bold, setBold] = useState(false);
  useEffect(() => {
    let current = true;
    AccessibilityInfo.isBoldTextEnabled().then(
      (on) => current && setBold(on),
      () => undefined,
    );
    const subscription = AccessibilityInfo.addEventListener("boldTextChanged", setBold);
    return () => {
      current = false;
      subscription.remove();
    };
  }, []);
  return bold;
}

/** The typeface for the titles, tabs and badges that the navigation draws itself. */
export function useNavigationFonts() {
  const { of } = useFontWeight();
  return useMemo(() => {
    const font = (weight: FontWeight) => ({ fontFamily: FONT_FAMILY, fontWeight: of(weight) });
    return {
      regular: font("400"),
      medium: font("500"),
      bold: font("600"),
      heavy: font("700"),
    };
  }, [of]);
}

/**
 * The user's theme preference (GET /me), the chosen club's look and the
 * phone's bold text for everything below.
 */
export function ThemeProvider({
  preference,
  look,
  children,
}: {
  preference: ThemePreference;
  /** The chosen club's (P3.32), from what is kept on the phone; null: the product's. */
  look?: LookBase | null | undefined;
  children: ReactNode;
}) {
  const { variant, primaryColour, accentColour } = look ?? {};
  // By the look's values: the clubs are fetched anew often, the colours rarely change.
  const club = useMemo(
    () =>
      variant === undefined
        ? null
        : clubColours({
            variant,
            primaryColour: primaryColour ?? null,
            accentColour: accentColour ?? null,
          }),
    [variant, primaryColour, accentColour],
  );
  const weight = useBoldText() ? bolderWeight : plainWeight;
  return createElement(
    ThemeContext.Provider,
    { value: preference },
    createElement(
      LookContext.Provider,
      { value: club },
      createElement(FontWeightContext.Provider, { value: weight }, children),
    ),
  );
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
  const preference = useContext(ThemeContext);
  const club = useContext(LookContext);
  // One theme for as long as nothing changes: hundreds of components read it.
  return useMemo(
    () => themeFor(preference, system, density, club),
    [preference, system, density, club],
  );
}
