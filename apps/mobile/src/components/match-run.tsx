// SPDX-License-Identifier: AGPL-3.0-only
// What every tool of the match shares on the screen (P3.22): the clock and
// its button, recording with undo, one phone that keeps each tool, and the
// events another phone recorded at the same time.

import {
  type ClockStep,
  clockSteps,
  type MatchClock,
  type MatchEvent,
  type MatchFormationCopy,
} from "@laganda/shared";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { useEffect, useState } from "react";
import { Alert, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslations } from "use-intl";

import {
  type Match,
  type MatchPlayer,
  type NewMatchEvent,
  useMarkRunning,
} from "../api/matches.ts";
import { useTheme } from "../theme.ts";
import { claim, clockEvent, type LogTool, stepText } from "./match-logic.ts";
import { ClockText, eventText } from "./match-parts.tsx";
import { Text } from "./text.tsx";
import { Body, Button, LinkButton, Muted, Row, Section } from "./ui.tsx";

/** How long "Ångra" stays. */
const UNDO_MS = 10_000;

/**
 * Recording with undo. The first to record keeps the tool: the clock with
 * the playing time, the score by itself. The screen stays on while the match
 * runs, and the start screen leads back to it.
 */
export function useMatchActions(
  match: Match,
  activityId: string,
  /** Who keeps each tool the screen shows; null: nobody yet. */
  keepers: Partial<Record<LogTool, string | null>>,
  clock: MatchClock,
) {
  const t = useTranslations("matches");
  const [undo, setUndo] = useState<{ id: string; tool: LogTool } | null>(null);
  const started = clock.status !== "not_started";
  const finished = clock.status === "finished";
  useEffect(() => {
    if (!undo) return undefined;
    const timer = setTimeout(() => setUndo(null), UNDO_MS);
    return () => clearTimeout(timer);
  }, [undo]);
  useEffect(() => {
    if (!started || finished) return undefined;
    const tag = `match-${activityId}`;
    void activateKeepAwakeAsync(tag).catch(() => undefined);
    return () => void deactivateKeepAwake(tag).catch(() => undefined);
  }, [started, finished, activityId]);
  useMarkRunning(activityId, clock.startedAt, started && !finished);

  const follows = (tool: LogTool) => {
    const keeper = keepers[tool] ?? null;
    return keeper !== null && keeper !== match.deviceId;
  };
  const act = (event: NewMatchEvent | null) => {
    if (!event) return;
    const together: LogTool[] = event.tool === "score" ? ["score"] : ["clock", "playing_time"];
    const claims = together.filter((tool) => keepers[tool] === null).map((x) => claim(x, false));
    const id = match.record([...claims, event]).at(-1);
    if (id) setUndo({ id, tool: event.tool });
  };
  return {
    act,
    follows,
    /** The clock and the line-up, when another phone keeps them. */
    followed: (["clock", "playing_time"] as const).filter(follows),
    onStep: (step: ClockStep) => {
      if (step !== "finish") {
        act(clockEvent(step, clock.period));
        return;
      }
      Alert.alert(t("finishAsk"), t("finishBody"), [
        { text: t("cancel"), style: "cancel" },
        { text: t("steps.finish"), onPress: () => act(clockEvent("finish", clock.period)) },
      ]);
    },
    undo: undo !== null,
    takeBack: () => {
      if (!undo) return;
      match.record([{ tool: undo.tool, type: "voided", payload: {}, replacesEventId: undo.id }]);
      setUndo(null);
    },
  };
}

/** Above the bar with the notes, for ten seconds after each event. */
export function UndoBar({ onUndo }: { onUndo: () => void }) {
  const t = useTranslations("matches");
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        position: "absolute",
        left: theme.space(3),
        right: theme.space(3),
        bottom: theme.space(6) + theme.touch + insets.bottom,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-between",
        paddingHorizontal: theme.space(4),
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface,
      }}
    >
      <Body>{t("recorded")}</Body>
      <LinkButton label={t("undo")} onPress={onUndo} testID="match-undo" />
    </View>
  );
}

/** The clock and its button, always in view; the less likely step beside it. */
export function ClockBar({
  clock,
  offset,
  format,
  unsent,
  disabled,
  onStep,
}: {
  clock: MatchClock;
  offset: number;
  format: NonNullable<Match["chosen"]>["format"];
  unsent: number;
  disabled: boolean;
  onStep: (step: ClockStep) => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const [main, other] = clockSteps(clock, format);
  const kind = format.periodKind === "set" ? "set" : format.periodCount === 2 ? "half" : "period";
  return (
    <View
      style={{
        backgroundColor: theme.colors.surface,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
        paddingHorizontal: theme.layout.screen,
        paddingVertical: theme.space(2),
        gap: theme.space(2),
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: theme.space(3) }}>
        <ClockText
          clock={clock}
          offset={offset}
          style={{
            color: theme.colors.fg,
            fontSize: theme.type.clock,
            fontWeight: "700",
            fontVariant: ["tabular-nums"],
            minWidth: 88,
          }}
        />
        <View style={{ flex: 1 }}>
          {clock.period > 0 ? (
            <Body style={{ fontWeight: "600" }}>
              {t("matches.period", { kind, period: clock.period })}
            </Body>
          ) : null}
          <Muted testID={`match-status-${clock.status}`}>
            {t(`matches.status.${clock.status}`)}
          </Muted>
        </View>
        {unsent > 0 ? (
          <Muted testID="match-unsent">{t("matches.unsent", { count: unsent })}</Muted>
        ) : null}
      </View>
      {main ? (
        <View style={{ flexDirection: "row", gap: theme.space(2) }}>
          <Pressable
            onPress={() => onStep(main)}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityState={{ disabled }}
            testID="match-clock-main"
            style={({ pressed }) => ({
              flex: 2,
              minHeight: 52,
              borderRadius: 8,
              alignItems: "center",
              justifyContent: "center",
              paddingHorizontal: theme.space(3),
              backgroundColor: theme.colors.accent,
              opacity: disabled ? 0.5 : pressed ? 0.7 : 1,
            })}
          >
            <Text
              style={{
                color: theme.colors.accentFg,
                fontSize: theme.type.h2,
                fontWeight: "700",
                textAlign: "center",
              }}
            >
              {stepText(t, main, clock, format)}
            </Text>
          </Pressable>
          {other ? (
            <View style={{ flex: 1, justifyContent: "center" }}>
              <Button
                kind="secondary"
                label={stepText(t, other, clock, format)}
                disabled={disabled}
                onPress={() => onStep(other)}
                testID="match-clock-other"
              />
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** Recorded by a phone that did not keep the tool then: the keeper decides. */
export function Conflicts({
  match,
  conflicts,
  players,
  formation,
  follows,
}: {
  match: Match;
  conflicts: readonly MatchEvent[];
  players: ReadonlyMap<string, MatchPlayer>;
  formation: MatchFormationCopy;
  follows: (tool: LogTool) => boolean;
}) {
  const t = useTranslations();
  const theme = useTheme();
  if (conflicts.length === 0) return null;
  const settle = (event: MatchEvent, type: "accepted" | "dismissed") =>
    match.record([{ tool: event.tool, type, payload: { eventId: event.id } }]);
  return (
    <Section title={t("matches.conflicts")} testID="match-conflicts">
      <Row>
        <Muted>{t("matches.conflictsBody")}</Muted>
      </Row>
      {conflicts.map((event, index) => (
        <Row key={event.id} last={index === conflicts.length - 1}>
          <Body>{eventText(t, event, players, formation)}</Body>
          {follows(event.tool) ? null : (
            <View style={{ flexDirection: "row", gap: theme.space(4) }}>
              <LinkButton
                label={t("matches.accept")}
                onPress={() => settle(event, "accepted")}
                testID={`conflict-accept-${event.id}`}
              />
              <LinkButton
                label={t("matches.dismiss")}
                onPress={() => settle(event, "dismissed")}
                testID={`conflict-dismiss-${event.id}`}
              />
            </View>
          )}
        </Row>
      ))}
    </Section>
  );
}
