// SPDX-License-Identifier: AGPL-3.0-only
// A match's timeline (P3.22 part B): what happened, by the match clock, with
// the notes where they were made. An event opens to change its time or take
// it away; that is a new event in the log, and the playing time is computed
// again at once. The phone that runs the match corrects it (or takes over).

import {
  clockLimits,
  MATCH_NOTE_RETENTION_DAYS,
  matchMinute,
  matchScore,
  matchTimeline,
  movedMoment,
  playedMs,
  type TimelineEntry,
} from "@laganda/shared";
import { Stack } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useFormatter, useTranslations } from "use-intl";

import { type ShownNote, useMatchNotes } from "../../../api/match-notes.ts";
import { type Match, type NewMatchEvent, useMatch } from "../../../api/matches.ts";
import { useActivity } from "../../../api/queries.ts";
import { useRealtime } from "../../../api/realtime.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { clockText, type LogTool, momentText } from "../../../components/match-logic.ts";
import { NoteRow, NoteSheet } from "../../../components/match-notes.tsx";
import { eventText, FollowsBanner, Sheet } from "../../../components/match-parts.tsx";
import { stopPlaying } from "../../../components/match-recorder.ts";
import { useMatchState, usePlayers } from "../../../components/match-state.ts";
import { useProtectScreen } from "../../../components/protect-screen.ts";
import { useIdParam } from "../../../components/route-id.ts";
import {
  Body,
  Button,
  EmptyState,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import { useTheme } from "../../../theme.ts";
import NotFound from "../../+not-found.tsx";

const MINUTE = 60_000;

export default function MatchLogScreen() {
  const activityId = useIdParam("activityId");
  if (!activityId) return <NotFound />;
  return <MatchLog activityId={activityId} />;
}

function MatchLog({ activityId }: { activityId: string }) {
  const t = useTranslations();
  const match = useMatch(activityId);
  const activity = useActivity(activityId);
  useRealtime();
  const { doc, chosen } = match;
  useProtectScreen(
    (doc?.players ?? []).some((p) => p.person === null || p.person.protected),
    `match-log-${activityId}`,
  );
  const title = <Stack.Screen options={{ title: activity.data?.title ?? "" }} />;
  if (!doc) {
    return (
      <>
        {title}
        {match.documentation.isError ? (
          <Screen>
            <ErrorView
              error={match.documentation.error}
              onRetry={() => void match.documentation.refetch()}
            />
          </Screen>
        ) : (
          <Loading label={t("common.loading")} />
        )}
      </>
    );
  }
  const logs = doc.tools.some((x) => x === "playing_time" || x === "score");
  if (!chosen || !logs) {
    return (
      <Screen testID="match-log-empty">
        {title}
        <EmptyState title={t(chosen ? "matches.off" : "matches.timeline.empty")} />
      </Screen>
    );
  }
  return (
    <>
      {title}
      <Timeline match={match} activityId={activityId} />
    </>
  );
}

type Line = { at: number; key: string } & (
  { kind: "event"; entry: TimelineEntry } | { kind: "note"; note: ShownNote }
);

function Timeline({ match, activityId }: { match: Match; activityId: string }) {
  const t = useTranslations();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const { chosen, doc, events, offset, deviceId } = match;
  const players = usePlayers(match);
  const { state } = useMatchState(match);
  const { clock, formation } = state;
  const { periodSeconds } = chosen!.format;
  const entries = matchTimeline(events, clock, periodSeconds);
  const notes = useMatchNotes(activityId, offset, doc?.tools.includes("notes") ?? false);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => stopPlaying, []);
  const keepers = {
    clock: clock.keeper,
    playing_time: state.keeper,
    score: matchScore(events, clock).keeper,
  };
  const follows = (tool: LogTool) => keepers[tool] !== null && keepers[tool] !== deviceId;
  const followed = (["clock", "playing_time", "score"] as const).filter(follows);

  const lines: Line[] = [
    ...entries.map((entry): Line => ({
      kind: "event",
      at: entry.event.at,
      key: entry.event.id,
      entry,
    })),
    ...notes.notes.map((note): Line => ({ kind: "note", at: note.at, key: note.id, note })),
  ].sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1));

  const noteMoment = (at: number) => {
    if (clock.finishedAt !== null && at > clock.finishedAt) return t("matches.timeline.after");
    const run = clock.runs.findLast((r) => r.from <= at);
    const minute = matchMinute(clock, periodSeconds, at);
    return momentText(t, {
      period: run?.period ?? 0,
      periodMs: run ? playedMs(clock, at, run.period) : 0,
      minute,
    });
  };
  const moment = (text: string) => (
    <Muted style={{ minWidth: 52, fontVariant: ["tabular-nums"] }}>{text}</Muted>
  );
  const openEntry = entries.find((e) => e.event.id === open && !follows(e.event.tool));
  const openNote = notes.notes.find((n) => n.id === open && n.mine);

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.bg }} testID="match-log-screen">
      {followed.length > 0 ? <FollowsBanner match={match} tools={followed} /> : null}
      <ScrollView
        contentContainerStyle={{
          padding: theme.layout.screen,
          paddingBottom: theme.layout.screen + insets.bottom,
          gap: theme.layout.sections,
        }}
      >
        <Muted>{t("matches.timeline.help")}</Muted>
        <Section title={t("matches.timeline.title")} testID="match-log">
          {lines.length === 0 ? (
            <Row last>
              <Muted>{t("matches.timeline.empty")}</Muted>
            </Row>
          ) : (
            lines.map((line, index) => {
              const last = index === lines.length - 1;
              if (line.kind === "note") {
                return (
                  <NoteRow
                    key={line.key}
                    notes={notes}
                    note={line.note}
                    when={moment(noteMoment(line.at))}
                    last={last}
                    onOpen={() => setOpen(line.key)}
                  />
                );
              }
              const { event } = line.entry;
              return (
                <Row
                  key={line.key}
                  last={last}
                  testID={`log-${event.type}`}
                  {...(follows(event.tool) ? {} : { onPress: () => setOpen(line.key) })}
                >
                  <View style={{ flexDirection: "row", gap: theme.space(3) }}>
                    {moment(momentText(t, line.entry))}
                    <View style={{ flex: 1 }}>
                      <Body>{eventText(t, event, players, formation)}</Body>
                      {event.replacesEventId ? (
                        <Muted>{t("matches.timeline.corrected")}</Muted>
                      ) : null}
                    </View>
                  </View>
                </Row>
              );
            })
          )}
        </Section>
        {doc?.tools.includes("notes") ? (
          <Muted>{t("matches.notes.kept", { days: MATCH_NOTE_RETENTION_DAYS })}</Muted>
        ) : null}
      </ScrollView>
      {openEntry ? (
        <CorrectionSheet
          key={openEntry.event.id}
          match={match}
          entry={openEntry}
          entries={entries}
          clock={clock}
          title={eventText(t, openEntry.event, players, formation)}
          onClose={() => setOpen(null)}
        />
      ) : null}
      {openNote ? (
        <NoteSheet key={openNote.id} notes={notes} note={openNote} onClose={() => setOpen(null)} />
      ) : null}
    </View>
  );
}

/** Another time, by steps that need no keyboard, or the event taken away. */
function CorrectionSheet({
  match,
  entry,
  entries,
  clock,
  title,
  onClose,
}: {
  match: Match;
  entry: TimelineEntry;
  entries: readonly TimelineEntry[];
  clock: Parameters<typeof movedMoment>[1];
  title: string;
  onClose: () => void;
}) {
  const t = useTranslations("matches.timeline");
  const format = useFormatter();
  const theme = useTheme();
  const { event } = entry;
  const [at, setAt] = useState(event.at);
  const now = Date.now() + match.offset;
  const isClock = event.tool === "clock";
  // Before the match there is no match time to change.
  const movable = isClock || entry.period > 0;
  const limits = clockLimits(entries, event.id);
  const correct = (change: NewMatchEvent) => {
    match.record([change]);
    onClose();
  };
  const step = (ms: number) => setAt((old) => movedMoment(entries, clock, entry, old, ms, now));
  const length = (ms: number) =>
    ms < MINUTE ? t("seconds", { count: ms / 1000 }) : t("minuteCount", { count: ms / MINUTE });
  return (
    <Sheet title={title} onClose={onClose} testID="match-correct">
      <View style={{ gap: theme.space(3), paddingVertical: theme.space(2) }}>
        {movable ? (
          <>
            <Muted>{t(isClock ? "clockTime" : "at")}</Muted>
            <Body
              style={{
                fontSize: theme.type.clock,
                fontWeight: "700",
                fontVariant: ["tabular-nums"],
              }}
              testID="correct-time"
            >
              {isClock
                ? format.dateTime(new Date(at), {
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                  })
                : clockText(playedMs(clock, at, entry.period))}
            </Body>
            {[5 * MINUTE, MINUTE, 10_000].map((ms) => (
              <View key={ms} style={{ flexDirection: "row", gap: theme.space(2) }}>
                {[-ms, ms].map((delta) => (
                  <View key={delta} style={{ flex: 1 }}>
                    <Button
                      kind="secondary"
                      label={t(delta < 0 ? "earlier" : "later", { time: length(ms) })}
                      disabled={
                        isClock &&
                        (delta < 0
                          ? limits.after !== null && at <= limits.after
                          : at >= (limits.before ?? now))
                      }
                      onPress={() => step(delta)}
                      testID={`correct-${delta < 0 ? "earlier" : "later"}-${ms / 1000}`}
                    />
                  </View>
                ))}
              </View>
            ))}
            <Button
              label={t("save")}
              disabled={at === event.at}
              onPress={() =>
                correct({ ...bodyOf(event), at, replacesEventId: event.id } as NewMatchEvent)
              }
              testID="correct-save"
            />
          </>
        ) : null}
        <Button
          kind="danger"
          label={t("remove")}
          onPress={() =>
            Alert.alert(t("removeAsk"), t("removeBody"), [
              { text: t("keep"), style: "cancel" },
              {
                text: t("remove"),
                style: "destructive",
                onPress: () =>
                  correct({
                    tool: event.tool,
                    type: "voided",
                    payload: {},
                    replacesEventId: event.id,
                  }),
              },
            ])
          }
          testID="correct-remove"
        />
      </View>
    </Sheet>
  );
}

const bodyOf = ({ tool, type, payload }: TimelineEntry["event"]) => ({ tool, type, payload });
