// SPDX-License-Identifier: AGPL-3.0-only
// Layout primitives: screen, section, row, button, empty state. Text comes
// from the message catalogues; touch targets are at least 44 pt and text
// scales with the system font size. Spacing and type come from the theme's
// density (P3.1, ADR 0059); sections can fold away.

import { type ReactNode, useRef, useState } from "react";
import {
  type AccessibilityActionEvent,
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  type TextStyle,
  View,
  type ViewStyle,
} from "react-native";
import ReanimatedSwipeable, {
  type SwipeableMethods,
  SwipeDirection,
} from "react-native-gesture-handler/ReanimatedSwipeable";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslations } from "use-intl";

import { appSettings } from "../cache/settings.ts";
import { useTheme } from "../theme.ts";
import { Text } from "./text.tsx";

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

/** The product's name where it stands beside the mark (docs/graphic-profile.md). */
export function ProductName() {
  const t = useTranslations();
  const theme = useTheme();
  return (
    <Text
      accessibilityRole="header"
      style={{ color: theme.colors.fg, fontSize: theme.type.h1, fontWeight: "800" }}
    >
      {t("common.appName")}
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
  selectable,
}: {
  children: ReactNode;
  style?: TextStyle;
  testID?: string;
  /** A long press selects the text to copy (an account number, a reference). */
  selectable?: boolean;
}) {
  const theme = useTheme();
  return (
    <Text
      style={[{ color: theme.colors.fg, fontSize: theme.type.body }, style]}
      testID={testID}
      selectable={selectable}
    >
      {children}
    </Text>
  );
}

/**
 * A group of rows, with a title unless its rows say themselves what they
 * are. `collapsible` folds it away with a tap on the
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
  title?: string;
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
  ) : title ? (
    <Heading level={2}>{title}</Heading>
  ) : null;
  return (
    <View style={{ gap: theme.space(2) }} testID={testID}>
      {header}
      {collapsed ? null : (
        <View
          testID={testID ? `${testID}-body` : undefined}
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

/** A row's main action (P3.1, ADR 0059): swiped, long-pressed or chosen by a screen reader. */
export interface RowAction {
  key: string;
  label: string;
  onAction: () => void;
}

export function Row({
  children,
  onPress,
  accessibilityLabel,
  last,
  testID,
  actions,
  actionsTitle,
}: {
  children: ReactNode;
  onPress?: () => void;
  accessibilityLabel?: string;
  last?: boolean;
  testID?: string;
  /**
   * At most two: swipe right runs the first, left the second; a long-press
   * opens a menu with them; screen readers offer them as actions.
   */
  actions?: readonly RowAction[];
  /** The long-press menu's title (e.g. the person's or activity's name). */
  actionsTitle?: string;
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
  if (actions && actions.length > 0) {
    return (
      <ActionRow
        style={style}
        actions={actions}
        title={actionsTitle ?? accessibilityLabel ?? ""}
        {...(onPress ? { onPress } : {})}
        {...(accessibilityLabel ? { accessibilityLabel } : {})}
        {...(testID ? { testID } : {})}
      >
        {children}
      </ActionRow>
    );
  }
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

/** Opens a menu with a row's actions (Android shows up to three buttons; tapping outside cancels). */
export function openActionMenu(title: string, actions: readonly RowAction[], cancel: string) {
  Alert.alert(
    title,
    undefined,
    [
      ...actions.map((a) => ({ text: a.label, onPress: a.onAction })),
      ...(Platform.OS === "ios" ? [{ text: cancel, style: "cancel" as const }] : []),
    ],
    { cancelable: true },
  );
}

function ActionRow({
  children,
  style,
  actions,
  title,
  onPress,
  accessibilityLabel,
  testID,
}: {
  children: ReactNode;
  style: ViewStyle;
  actions: readonly RowAction[];
  title: string;
  onPress?: () => void;
  accessibilityLabel?: string;
  testID?: string;
}) {
  const theme = useTheme();
  const t = useTranslations();
  const swipeable = useRef<SwipeableMethods>(null);
  const [first, second] = actions;
  const panel = (action: RowAction, side: "left" | "right") => (
    <View
      style={{
        justifyContent: "center",
        alignItems: side === "left" ? "flex-start" : "flex-end",
        paddingHorizontal: theme.space(4),
        minWidth: 120,
        backgroundColor: side === "left" ? theme.colors.accent : theme.colors.muted,
      }}
    >
      <Text
        style={{
          color: side === "left" ? theme.colors.accentFg : theme.colors.surface,
          fontSize: theme.type.body,
          fontWeight: "700",
        }}
      >
        {action.label}
      </Text>
    </View>
  );
  return (
    <ReanimatedSwipeable
      ref={swipeable}
      friction={2}
      leftThreshold={60}
      rightThreshold={60}
      {...(first ? { renderLeftActions: () => panel(first, "left") } : {})}
      {...(second ? { renderRightActions: () => panel(second, "right") } : {})}
      onSwipeableOpen={(direction) => {
        const action = direction === SwipeDirection.RIGHT ? first : second;
        action?.onAction();
        swipeable.current?.close();
      }}
      {...(testID ? { testID: `${testID}-swipe` } : {})}
    >
      <Pressable
        {...(onPress ? { onPress } : {})}
        onLongPress={() => openActionMenu(title, actions, t("mobile.cancelAction"))}
        accessibilityRole={onPress ? "button" : undefined}
        {...(accessibilityLabel ? { accessibilityLabel } : {})}
        accessibilityHint={
          first && second
            ? t("mobile.swipeHint", { right: first.label, left: second.label })
            : undefined
        }
        accessibilityActions={actions.map((a) => ({ name: a.key, label: a.label }))}
        onAccessibilityAction={(event: AccessibilityActionEvent) =>
          actions.find((a) => a.key === event.nativeEvent.actionName)?.onAction()
        }
        style={({ pressed }) => [
          style,
          // Covers the action behind it while swiping.
          { backgroundColor: theme.colors.surface },
          pressed && onPress ? { opacity: 0.6 } : null,
        ]}
        testID={testID}
      >
        {children}
      </Pressable>
    </ReanimatedSwipeable>
  );
}

export function Button({
  label,
  onPress,
  kind = "primary",
  disabled,
  busy,
  testID,
  accessibilityLabel,
}: {
  label: string;
  onPress: () => void;
  kind?: "primary" | "secondary" | "danger";
  disabled?: boolean;
  busy?: boolean;
  testID?: string;
  /** What a sign as the label means. */
  accessibilityLabel?: string;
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
      accessibilityLabel={accessibilityLabel ?? label}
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
  /** `viewingAs` has the product's colours whatever the club chose (ADR 0092). */
  tone?: "info" | "warning" | "viewingAs";
  action?: ReactNode;
  testID?: string;
}) {
  const theme = useTheme();
  const [background, foreground] = {
    info: [theme.colors.accentSoft, theme.colors.fg],
    warning: [theme.colors.warning, theme.colors.warningFg],
    viewingAs: [theme.colors.viewingAs, theme.colors.fg],
  }[tone] as [string, string];
  return (
    <View
      accessibilityRole="alert"
      testID={testID}
      style={{
        backgroundColor: background,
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
          color: foreground,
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
  color,
}: {
  label: string;
  onPress: () => void;
  testID?: string;
  /** Where the club's colour is not used (banners that keep theirs). */
  color?: string;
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
      <Text
        style={{
          color: color ?? theme.colors.accent,
          fontSize: theme.type.body,
          fontWeight: "600",
        }}
      >
        {label}
      </Text>
    </Pressable>
  );
}
