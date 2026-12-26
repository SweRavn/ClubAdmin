// SPDX-License-Identifier: AGPL-3.0-only
// The score of a match (P3.22 part C): a row under the clock for the coach,
// and a screen of its own for whoever only keeps the score. It says which
// team scored, never who.

import {
  MATCH_SIDES,
  type MatchClock,
  matchClock,
  type MatchFormatCopy,
  type MatchScore,
  matchScore,
  type MatchSide,
  scoreNotice,
  scorePoints,
} from "@laganda/shared";
import { useMemo } from "react";
import { Pressable, ScrollView, View } from "react-native";
import { useTranslations } from "use-intl";

import type { Match, NewMatchEvent } from "../api/matches.ts";
import { useTheme } from "../theme.ts";
import { claim, formatName, rulesLink } from "./match-logic.ts";
import { MatchBar } from "./match-notes.tsx";
import { FollowsBanner } from "./match-parts.tsx";
import { ClockBar, Conflicts, UndoBar, useMatchActions } from "./match-run.tsx";
import { Text } from "./text.tsx";
import { Banner, Body, Button, LinkButton, Muted, Row, Section } from "./ui.tsx";

const NOBODY = new Map<string, never>();

export function useMatchScore(match: Match, clock: MatchClock): MatchScore {
  const { events } = match;
  return useMemo(() => matchScore(events, clock), [events, clock]);
}

/** Both teams' score with a button each, or one per kind of basket. */
export function ScoreBar({
  score,
  format,
  clock,
  opponent,
  disabled,
  large = false,
  onEvent,
  onTakeOver,
}: {
  score: MatchScore;
  format: MatchFormatCopy;
  clock: MatchClock;
  opponent: string | null;
  /** Another phone keeps the score. */
  disabled: boolean;
  large?: boolean;
  onEvent: (event: NewMatchEvent) => void;
  onTakeOver: () => void;
}) {
  const t = useTranslations("matches.score");
  const theme = useTheme();
  const sets = format.periodKind === "set";
  // In sets, the points of the set being played; the sets beside them.
  const shown = sets ? score.periods.find((p) => p.period === clock.period) : score.total;
  const notice = scoreNotice(format, score, clock);
  const names = { own: t("own"), opponent: opponent ?? t("opponent") };
  // Above the pitch, everything on one line where it fits: the pitch needs the height.
  const oneLine = !large && scorePoints(format).length === 1;
  const side = (which: MatchSide) => (
    <View
      key={which}
      style={{
        flex: 1,
        flexDirection: oneLine ? "row" : "column",
        alignItems: "center",
        gap: theme.space(oneLine ? 2 : 1),
      }}
    >
      <Text
        numberOfLines={oneLine ? 1 : 2}
        style={{
          color: theme.colors.muted,
          fontSize: theme.type.small,
          ...(oneLine ? { flex: 1 } : { textAlign: "center" }),
        }}
      >
        {names[which]}
      </Text>
      <View
        accessible
        accessibilityLiveRegion="polite"
        accessibilityLabel={`${names[which]}, ${shown?.[which] ?? 0}`}
      >
        <Text
          testID={`score-${which}`}
          style={{
            color: theme.colors.fg,
            fontSize: large ? theme.type.clock * 1.6 : theme.type.h2,
            fontWeight: "700",
            fontVariant: ["tabular-nums"],
          }}
        >
          {String(shown?.[which] ?? 0)}
        </Text>
      </View>
      {disabled ? null : (
        <View style={{ flexDirection: "row", gap: theme.space(1) }}>
          {scorePoints(format).map((points) => (
            <Pressable
              key={points}
              onPress={() =>
                onEvent({ tool: "score", type: "scored", payload: { side: which, points } })
              }
              accessibilityRole="button"
              accessibilityLabel={t("add", { team: names[which], points })}
              testID={`score-${which}-${points}`}
              style={({ pressed }) => ({
                minWidth: large ? 72 : 48,
                minHeight: large ? 72 : 48,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: theme.colors.accent,
                alignItems: "center",
                justifyContent: "center",
                opacity: pressed ? 0.6 : 1,
              })}
            >
              <Text
                style={{
                  color: theme.colors.accent,
                  fontSize: large ? theme.type.h2 : theme.type.body,
                  fontWeight: "700",
                }}
              >
                {`+${points}`}
              </Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
  return (
    <View
      testID="match-score"
      style={{
        backgroundColor: theme.colors.surface,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
        paddingHorizontal: theme.layout.screen,
        paddingVertical: theme.space(large ? 4 : 1),
        gap: theme.space(1),
      }}
    >
      <View style={{ flexDirection: "row", gap: theme.space(3) }}>{MATCH_SIDES.map(side)}</View>
      {sets ? (
        <Muted style={{ textAlign: "center" }} testID="score-sets">
          {t("sets", { own: score.sets.own, opponent: score.sets.opponent })}
        </Muted>
      ) : null}
      {notice ? (
        <View accessible accessibilityLiveRegion="polite" testID="score-notice">
          <Body style={{ textAlign: "center", fontWeight: "600" }}>
            {notice.kind === "sides"
              ? t("changeSides")
              : t(notice.kind === "set_won" ? "setWon" : "matchWon", { side: notice.side })}
          </Body>
        </View>
      ) : null}
      {disabled ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: theme.space(2) }}>
          <Muted style={{ flex: 1 }}>{t("otherKeeper")}</Muted>
          <LinkButton label={t("takeOver")} onPress={onTakeOver} testID="score-take-over" />
        </View>
      ) : null}
    </View>
  );
}

/** For whoever keeps the score and not the line-up: the clock and the score. */
export function ScoreScreen({
  match,
  activityId,
  opponent,
  onChangeSetup,
}: {
  match: Match;
  activityId: string;
  opponent: string | null;
  onChangeSetup: () => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const { events, offset, chosen } = match;
  const { format, formation } = chosen!;
  const clock = useMemo(() => matchClock(events), [events]);
  const score = useMatchScore(match, clock);
  const { act, onStep, takeBack, undo, follows, followed } = useMatchActions(
    match,
    activityId,
    { clock: clock.keeper, score: score.keeper },
    clock,
  );
  const kind = format.periodKind === "set" ? "set" : format.periodCount === 2 ? "half" : "period";
  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.bg }} testID="match-score-screen">
      <ClockBar
        clock={clock}
        offset={offset}
        format={format}
        unsent={match.unsent}
        disabled={follows("clock")}
        onStep={onStep}
      />
      {followed.length > 0 ? <FollowsBanner match={match} tools={followed} /> : null}
      {match.refused > 0 ? (
        <Banner
          tone="warning"
          testID="match-refused"
          action={<LinkButton label={t("mobile.outboxDismiss")} onPress={match.dismissRefused} />}
        >
          {t("matches.refused", { count: match.refused })}
        </Banner>
      ) : null}
      <ScrollView
        contentContainerStyle={{ padding: theme.layout.screen, gap: theme.layout.sections }}
      >
        <ScoreBar
          large
          score={score}
          format={format}
          clock={clock}
          opponent={opponent}
          disabled={follows("score")}
          onEvent={act}
          onTakeOver={() => match.record([claim("score", true)])}
        />
        {score.periods.length > 1 ? (
          <Section title={t("matches.score.periods")} testID="score-periods">
            {score.periods.map((p, index) => (
              <Row key={p.period} last={index === score.periods.length - 1}>
                <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                  <Body>{t("matches.period", { kind, period: p.period })}</Body>
                  <Body>{t("matches.score.result", { own: p.own, opponent: p.opponent })}</Body>
                </View>
              </Row>
            ))}
          </Section>
        ) : null}
        <Conflicts
          match={match}
          conflicts={[...clock.conflicts, ...score.conflicts]}
          players={NOBODY}
          formation={formation}
          follows={follows}
        />
        {clock.status === "not_started" ? (
          <Button
            kind="secondary"
            label={t("matches.score.changeSport")}
            onPress={onChangeSetup}
            testID="match-change-formation"
          />
        ) : null}
        <Muted>{formatName(t, format)}</Muted>
      </ScrollView>
      <MatchBar
        activityId={activityId}
        offset={offset}
        notes={match.doc?.tools.includes("notes")}
        rules={rulesLink(match)}
      />
      {undo ? <UndoBar onUndo={takeBack} /> : null}
    </View>
  );
}
