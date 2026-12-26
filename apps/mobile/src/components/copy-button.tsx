// SPDX-License-Identifier: AGPL-3.0-only
// The copy button beside a link, a code or a number that people hand on or
// type in another app (ADR 0055, rule 11): two overlapping squares, a tick
// and "Kopierad" (read out) once it is copied. Only for what the screen shows.
import { setStringAsync } from "expo-clipboard";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Pressable, View } from "react-native";
import Svg, { Path, Rect } from "react-native-svg";
import { useTranslations } from "use-intl";

import { useTheme } from "../theme.ts";

const SHOWN_MS = 2500;

/** The text and, beside it, the button that copies `text`. `what`: "OCR-nummer". */
export function Copyable({
  text,
  what,
  children,
}: {
  text: string;
  what: string;
  children: ReactNode;
}) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: theme.space(1) }}>
      <View style={{ flexShrink: 1 }}>{children}</View>
      <CopyButton text={text} what={what} />
    </View>
  );
}

function CopyButton({ text, what }: { text: string; what: string }) {
  const t = useTranslations("forms");
  const theme = useTheme();
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const copy = async () => {
    try {
      await setStringAsync(text);
    } catch {
      return;
    }
    setCopied(true);
    AccessibilityInfo.announceForAccessibility(t("copied"));
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), SHOWN_MS);
  };
  const line = {
    stroke: copied ? theme.colors.accent : theme.colors.muted,
    strokeWidth: 2,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    fill: "none",
  } as const;
  return (
    <Pressable
      onPress={() => void copy()}
      accessibilityRole="button"
      accessibilityLabel={copied ? t("copied") : t("copyWhat", { what })}
      testID="copy-button"
      style={({ pressed }) => ({
        width: theme.touch,
        height: theme.touch,
        alignItems: "center",
        justifyContent: "center",
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Svg width={20} height={20} viewBox="0 0 24 24">
        {copied ? (
          <Path d="M5 13l4 4L19 7" {...line} />
        ) : (
          <>
            <Rect x={9} y={9} width={12} height={12} rx={2} {...line} />
            <Path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" {...line} />
          </>
        )}
      </Svg>
    </Pressable>
  );
}
