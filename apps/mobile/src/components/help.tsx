// SPDX-License-Identifier: AGPL-3.0-only
// Help from the screen one is on (P3.34 part D): a question mark in the
// header, or a row, that opens the web's help page inside the app. The app
// has no help texts of its own; without coverage it says so.

import { openBrowserAsync } from "expo-web-browser";
import { Alert, Pressable } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import { useLocale, useTranslations } from "use-intl";

import { useTheme } from "../theme.ts";
import { type HelpPage, helpUrl } from "../web-url.ts";
import { useOnline } from "./form.tsx";
import { LinkButton } from "./ui.tsx";

export function useOpenHelp() {
  const t = useTranslations("mobile");
  const locale = useLocale();
  const online = useOnline();
  return (page?: HelpPage) => {
    if (!online) return Alert.alert(t("needsConnection"));
    openBrowserAsync(helpUrl(locale, page)).catch(() => Alert.alert(t("needsConnection")));
  };
}

export function HelpButton({ page }: { page: HelpPage }) {
  const t = useTranslations("mobile.easier");
  const theme = useTheme();
  const open = useOpenHelp();
  const line = {
    stroke: theme.colors.accent,
    strokeWidth: 2,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    fill: "none",
  } as const;
  return (
    <Pressable
      onPress={() => open(page)}
      accessibilityRole="button"
      accessibilityLabel={t("help")}
      testID="open-help"
      style={({ pressed }) => ({
        width: theme.touch,
        height: theme.touch,
        alignItems: "center",
        justifyContent: "center",
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Svg width={24} height={24} viewBox="0 0 24 24">
        <Circle cx={12} cy={12} r={9.5} {...line} />
        <Path d="M9 9.2a3 3 0 1 1 4.6 2.6c-1 .6-1.6 1.1-1.6 2.2" {...line} />
        <Circle cx={12} cy={17.2} r={1.2} fill={theme.colors.accent} />
      </Svg>
    </Pressable>
  );
}

/** The same as a line of its own, where the header has no room. */
export function HelpLink({ page }: { page?: HelpPage }) {
  const t = useTranslations();
  const open = useOpenHelp();
  return (
    <LinkButton
      label={page ? t("mobile.easier.help") : t("help.title")}
      onPress={() => open(page)}
      testID="open-help"
    />
  );
}
