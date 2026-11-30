// SPDX-License-Identifier: AGPL-3.0-only
// Layout primitives: screen, section, row, button, empty state. Text comes
// from the message catalogues; touch targets are at least 44 pt and text
// scales with the system font size. Spacing and type come from the theme's
// density (P3.1, ADR 0059); sections can fold away.

import { type ReactNode, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  Text,
  type TextStyle,
  View,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { appSettings } from "../cache/settings.ts";
import { useTheme } from "../theme.ts";

export function Screen({
  children,
  refreshing,
  onRefresh,
  testID,
}: {
  children: ReactNode;
  refreshing?: boolean;
  onRefresh?: () => void;
  testID?: string;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      contentContainerStyle={{
        padding: theme.layout.screen,
        paddingBottom: theme.layout.screen + insets.bottom,
        gap: theme.layout.sections,
      }}
      refreshControl={
        onRefresh ? (
          <RefreshControl refreshing={refreshing ?? false} onRefresh={onRefresh} />
        ) : undefined
      }
      testID={testID}
    >
      {children}
    </ScrollView>
  );
}

export function Heading({ children, level = 1 }: { children: ReactNode; level?: 1 | 2 }) {
  const theme = useTheme();
  return (
    <Text
      accessibilityRole="header"
      style={{
        color: theme.colors.fg,
        fontSize: level === 1 ? theme.type.h1 : theme.type.h2,
        fontWeight: "700",
      }}
    >
      {children}
    </Text>
  );
}

export function Muted({
  children,
  style,
  testID,
}: {
  children: ReactNode;
  style?: TextStyle;
  testID?: string;
}) {
  const theme = useTheme();
  return (
    <Text
      style={[{ color: theme.colors.muted, fontSize: theme.type.small }, style]}
      testID={testID}
    >
      {children}
    </Text>
  );
}

export function Body({
  children,
  style,
  testID,
}: {
  children: ReactNode;
  style?: TextStyle;
  testID?: string;
}) {
  const theme = useTheme();
  return (
    <Text style={[{ color: theme.colors.fg, fontSize: theme.type.body }, style]} testID={testID}>
      {children}
    </Text>
  );
}

/**
 * A titled group of rows. `collapsible` folds it away with a tap on the
 * title (the `summary` shows next to the title, e.g. counts); `storageKey`
 * remembers the choice on the phone (a fixed key, never personal data).
 */
export function Section({
  title,
  children,
  collapsible,
  storageKey,
  initiallyCollapsed = false,
  summary,
  testID,
}: {
  title: string;
  children: ReactNode;
  collapsible?: boolean;
  storageKey?: string;
  initiallyCollapsed?: boolean;
  summary?: string;
  testID?: string;
}) {
  const theme = useTheme();
  const [collapsed, setCollapsed] = useState(() =>
    collapsible ? (storageKey ? appSettings.collapsed(storageKey) : initiallyCollapsed) : false,
  );
  const toggle = () => {
    const next = !collapsed;
    if (storageKey) appSettings.setCollapsed(storageKey, next);
    setCollapsed(next);
  };
  const header = collapsible ? (
    <Pressable
      onPress={toggle}
      accessibilityRole="button"
      accessibilityLabel={summary ? `${title}, ${summary}` : title}
      accessibilityState={{ expanded: !collapsed }}
      testID={testID ? `${testID}-toggle` : undefined}
      hitSlop={{ top: 8, bottom: 8 }}
      style={{
        minHeight: theme.touch - 12,
        flexDirection: "row",
        alignItems: "center",
        gap: theme.space(2),
      }}
    >
      <Text
        accessibilityRole="header"
        style={{ flex: 1, color: theme.colors.fg, fontSize: theme.type.h2, fontWeight: "700" }}
      >
        {title}
      </Text>
      {summary ? (
        <Text style={{ color: theme.colors.muted, fontSize: theme.type.small }}>{summary}</Text>
      ) : null}
      <Text style={{ color: theme.colors.muted, fontSize: theme.type.body }}>
        {collapsed ? "▸" : "▾"}
      </Text>
    </Pressable>
  ) : (
    <Heading level={2}>{title}</Heading>
  );
  return (
    <View style={{ gap: theme.space(2) }} testID={testID}>
      {header}
      {collapsed ? null : (
        <View
          style={{
            backgroundColor: theme.colors.surface,
            borderColor: theme.colors.border,
            borderWidth: 1,
            borderRadius: 8,
            paddingHorizontal: theme.space(3),
          }}
        >
          {children}
        </View>
      )}
    </View>
  );
}

export function Row({
  children,
  onPress,
  accessibilityLabel,
  last,
  testID,
}: {
  children: ReactNode;
  onPress?: () => void;
  accessibilityLabel?: string;
  last?: boolean;
  testID?: string;
}) {
  const theme = useTheme();
  const style: ViewStyle = {
    minHeight: theme.touch,
    paddingVertical: theme.layout.rowPadding,
    borderBottomWidth: last ? 0 : 1,
    borderBottomColor: theme.colors.border,
    justifyContent: "center",
    gap: theme.space(1),
  };
  if (!onPress) {
    return (
      <View style={style} testID={testID}>
        {children}
      </View>
    );
  }
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      {...(accessibilityLabel ? { accessibilityLabel } : {})}
      style={({ pressed }) => [style, pressed ? { opacity: 0.6 } : null]}
      testID={testID}
    >
      {children}
    </Pressable>
  );
}

export function Button({
  label,
  onPress,
  kind = "primary",
  disabled,
  busy,
  testID,
}: {
  label: string;
  onPress: () => void;
  kind?: "primary" | "secondary" | "danger";
  disabled?: boolean;
  busy?: boolean;
  testID?: string;
}) {
  const theme = useTheme();
  const primary = kind === "primary";
  const color = primary
    ? theme.colors.accentFg
    : kind === "danger"
      ? theme.colors.danger
      : theme.colors.accent;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: Boolean(disabled || busy), busy: Boolean(busy) }}
      testID={testID}
      style={({ pressed }) => ({
        minHeight: theme.touch,
        paddingHorizontal: theme.space(4),
        borderRadius: 8,
        alignItems: "center",
        justifyContent: "center",
        flexDirection: "row",
        gap: theme.space(2),
        backgroundColor: primary ? theme.colors.accent : "transparent",
        borderWidth: primary ? 0 : 1,
        borderColor: kind === "danger" ? theme.colors.danger : theme.colors.border,
        opacity: disabled ? 0.5 : pressed ? 0.7 : 1,
      })}
    >
      {busy ? <ActivityIndicator color={color} /> : null}
      <Text style={{ color, fontSize: theme.type.body, fontWeight: "600" }}>{label}</Text>
    </Pressable>
  );
}

export function EmptyState({ title, body }: { title: string; body?: string }) {
  const theme = useTheme();
  return (
    <View style={{ paddingVertical: theme.space(4), gap: theme.space(1) }}>
      <Body style={{ fontWeight: "600" }}>{title}</Body>
      {body ? <Muted>{body}</Muted> : null}
    </View>
  );
}

export function Loading({ label }: { label: string }) {
  const theme = useTheme();
  return (
    <View
      style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: theme.space(8) }}
      accessibilityLabel={label}
      accessible
    >
      <ActivityIndicator color={theme.colors.accent} />
    </View>
  );
}

export function Banner({
  children,
  tone = "info",
  action,
  testID,
}: {
  children: ReactNode;
  tone?: "info" | "warning";
  action?: ReactNode;
  testID?: string;
}) {
  const theme = useTheme();
  const warning = tone === "warning";
  return (
    <View
      accessibilityRole="alert"
      testID={testID}
      style={{
        backgroundColor: warning ? theme.colors.warning : theme.colors.accentSoft,
        paddingHorizontal: theme.space(4),
        paddingVertical: theme.space(2),
        flexDirection: "row",
        alignItems: "center",
        gap: theme.space(3),
      }}
    >
      <Text
        style={{
          flex: 1,
          color: warning ? theme.colors.warningFg : theme.colors.fg,
          fontSize: theme.type.small,
        }}
      >
        {children}
      </Text>
      {action}
    </View>
  );
}

export function LinkButton({
  label,
  onPress,
  testID,
}: {
  label: string;
  onPress: () => void;
  testID?: string;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      hitSlop={12}
      testID={testID}
      style={{ minHeight: theme.touch, justifyContent: "center" }}
    >
      <Text style={{ color: theme.colors.accent, fontSize: theme.type.body, fontWeight: "600" }}>
        {label}
      </Text>
    </Pressable>
  );
}
