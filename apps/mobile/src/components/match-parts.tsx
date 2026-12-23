// SPDX-License-Identifier: AGPL-3.0-only
// Parts of the match screen (P3.22): texts that follow the clock and redraw
// only themselves, the sheet from the bottom, and choosing sport and
// formation from lists.

import {
  isMatchToolKey,
  type MatchClock,
  type MatchEvent,
  type MatchFormatCopy,
  type MatchFormationCopy,
  type MatchFormatReference,
  type PlayerTime,
} from "@laganda/shared";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import {
  BackHandler,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  Text,
  type TextStyle,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslations } from "use-intl";

import type { Match, MatchFormatEntry, MatchPlayer } from "../api/matches.ts";
import type { AppTranslator } from "../i18n/types.ts";
import { useTheme } from "../theme.ts";
import {
  claim,
  clockText,
  formatName,
  type LogTool,
  msAt,
  periodMs,
  playerName,
  positionTexts,
} from "./match-logic.ts";
import { Banner, Body, Button, Heading, LinkButton, Muted, Row, Section } from "./ui.tsx";

// --- Time ---------------------------------------------------------------------------

const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
/** One timer for everything on the screen that follows the clock. */
function subscribeTick(listener: () => void): () => void {
  listeners.add(listener);
  timer ??= setInterval(() => {
    for (const l of listeners) l();
  }, 500);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0 || !timer) return;
    clearInterval(timer);
    timer = undefined;
  };
}
const never = () => () => undefined;

/** A text that depends on the present; the component renders again only when it changes. */
function useTicking(text: () => string, running: boolean): string {
  return useSyncExternalStore(running ? subscribeTick : never, text);
}

export function ClockText({
  clock,
  offset,
  style,
}: {
  clock: MatchClock;
  offset: number;
  style: TextStyle;
}) {
  const text = useTicking(
    () => clockText(periodMs(clock, Date.now() + offset)),
    clock.status === "running",
  );
  return (
    <Text style={style} testID="match-clock" accessibilityRole="timer">
      {text}
    </Text>
  );
}

/** A player's time: whole minutes, so that the pitch is still; sets in a sport with sets. */
export function PlayedText({
  player,
  clock,
  computedAt,
  offset,
  sets,
  style,
  testID,
}: {
  player: PlayerTime;
  clock: MatchClock;
  computedAt: number;
  offset: number;
  sets: boolean;
  style: TextStyle;
  testID?: string;
}) {
  const t = useTranslations("matches");
  const text = useTicking(
    () =>
      sets
        ? t("playedSets", { count: player.periods })
        : t("minutes", {
            minutes: Math.floor(msAt(player, clock, computedAt, Date.now() + offset) / 60_000),
          }),
    !sets && clock.status === "running" && player.positionId !== null,
  );
  return (
    <Text style={style} maxFontSizeMultiplier={1.3} testID={testID}>
      {text}
    </Text>
  );
}

// --- The sheet -----------------------------------------------------------------------

/**
 * A sheet from the bottom, within the thumb's reach. Drawn in the screen
 * itself (no window of its own), so the screenshot protection covers it.
 */
export function Sheet({
  title,
  onClose,
  children,
  testID,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  testID: string;
}) {
  const theme = useTheme();
  const t = useTranslations("matches");
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  useEffect(() => {
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      onClose();
      return true;
    });
    return () => back.remove();
  }, [onClose]);
  return (
    <KeyboardAvoidingView
      behavior="padding"
      style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
      accessibilityViewIsModal
      testID={testID}
    >
      <Pressable
        onPress={onClose}
        accessibilityRole="button"
        accessibilityLabel={t("cancel")}
        style={{ flex: 1, backgroundColor: "rgba(0,0,0,0.45)" }}
        testID={`${testID}-close`}
      />
      <View
        style={{
          maxHeight: height * 0.6,
          backgroundColor: theme.colors.surface,
          borderTopLeftRadius: 16,
          borderTopRightRadius: 16,
          paddingHorizontal: theme.space(4),
          paddingTop: theme.space(3),
          paddingBottom: theme.space(2) + insets.bottom,
        }}
      >
        <Heading level={2}>{title}</Heading>
        <ScrollView keyboardShouldPersistTaps="handled">{children}</ScrollView>
        <LinkButton label={t("cancel")} onPress={onClose} />
      </View>
    </KeyboardAvoidingView>
  );
}

/** Another phone runs the match: this one follows, or takes over. */
export function FollowsBanner({
  match,
  tools,
}: {
  match: Pick<Match, "record">;
  /** What the other phone keeps, taken over together. */
  tools: readonly LogTool[];
}) {
  const t = useTranslations("matches");
  const clockOnly = tools.length === 1 && tools[0] === "clock";
  return (
    <Banner
      testID="match-follows"
      action={
        <LinkButton
          label={t("takeOver")}
          onPress={() => match.record(tools.map((tool) => claim(tool, true)))}
          testID="match-take-over"
        />
      }
    >
      {t(clockOnly ? "otherClock" : "otherKeeper")}
    </Banner>
  );
}

// --- Choosing sport and formation ------------------------------------------------------

export interface Choice {
  format: MatchFormatCopy;
  formation: MatchFormationCopy;
}
export const referTo = (copy: { id: string | null; key: string | null }): MatchFormatReference =>
  copy.id ? { id: copy.id } : { key: copy.key ?? "" };

export function useFormatFacts() {
  const t = useTranslations("matches");
  return (f: MatchFormatCopy) =>
    f.periodSeconds === null
      ? t("setFacts", { players: f.playersOnPitch, count: f.periodCount })
      : t("formatFacts", {
          players: f.playersOnPitch,
          count: f.periodCount,
          length: t("minutes", { minutes: Math.round(f.periodSeconds / 60) }),
        });
}

/** Sport, then formation, each from a list; what the team played last time first. */
export function SetupChooser({
  formats,
  previous,
  sportOnly = false,
  onChoose,
  onCancel,
}: {
  formats: readonly MatchFormatEntry[];
  previous: { format: MatchFormatReference; formation: MatchFormatReference } | null;
  /** For who does not place players: the team's last formation, or the first. */
  sportOnly?: boolean;
  onChoose: (choice: Choice) => void;
  onCancel?: () => void;
}) {
  const t = useTranslations();
  const facts = useFormatFacts();
  const [format, setFormat] = useState<MatchFormatEntry | null>(null);
  const is = (copy: { id: string | null; key: string | null }, ref: MatchFormatReference) =>
    "id" in ref ? copy.id === ref.id : copy.key === ref.key;
  const lastFormat = previous && formats.find((f) => is(f.format, previous.format));
  const lastFormation = previous && lastFormat?.formations.find((f) => is(f, previous.formation));
  if (format) {
    return (
      <FormationList
        format={format}
        title={t("matches.chooseFormation")}
        onChoose={(formation) => onChoose({ format: format.format, formation })}
        footer={<LinkButton label={t("matches.back")} onPress={() => setFormat(null)} />}
      />
    );
  }
  return (
    <>
      {lastFormat && lastFormation ? (
        <Button
          label={`${t("matches.sameAsLast")}: ${[formatName(t, lastFormat.format), ...(sportOnly ? [] : [lastFormation.name])].join(", ")}`}
          onPress={() => onChoose({ format: lastFormat.format, formation: lastFormation })}
          testID="match-same-as-last"
        />
      ) : null}
      <Section title={t("matches.chooseSport")} testID="match-sports">
        {formats
          .filter((f) => f.formations.length > 0)
          .map((f, index, list) => (
            <Row
              key={f.format.id ?? f.format.key}
              last={index === list.length - 1}
              onPress={() => {
                const usual = (f === lastFormat && lastFormation) || f.formations[0];
                if (sportOnly && usual) onChoose({ format: f.format, formation: usual });
                else setFormat(f);
              }}
              accessibilityLabel={formatName(t, f.format)}
              testID={`match-sport-${f.format.key ?? f.format.id}`}
            >
              <Body style={{ fontWeight: "600" }}>{formatName(t, f.format)}</Body>
              <Muted>{facts(f.format)}</Muted>
            </Row>
          ))}
      </Section>
      {onCancel ? <LinkButton label={t("matches.cancel")} onPress={onCancel} /> : null}
    </>
  );
}

export function FormationList({
  format,
  title,
  current,
  onChoose,
  footer,
}: {
  format: MatchFormatEntry;
  title: string;
  /** The one the match has now. */
  current?: Pick<MatchFormationCopy, "id" | "key">;
  onChoose: (formation: MatchFormationCopy) => void;
  footer?: ReactNode;
}) {
  const t = useTranslations("matches");
  return (
    <>
      <Section title={title} testID="match-formations">
        {format.formations.map((f, index) => (
          <Row
            key={f.id ?? f.key}
            last={index === format.formations.length - 1}
            onPress={() => onChoose({ id: f.id, key: f.key, name: f.name, positions: f.positions })}
            accessibilityLabel={f.name}
            testID={`match-formation-${f.key ?? f.id}`}
          >
            <Body style={{ fontWeight: "600" }}>{f.name}</Body>
            {f.key ? null : <Muted>{t(f.groupId ? "ownFormation" : "clubFormation")}</Muted>}
            {current && current.id === f.id && current.key === f.key ? (
              <Muted>{t("inUse")}</Muted>
            ) : null}
          </Row>
        ))}
      </Section>
      {footer}
    </>
  );
}

// --- What happened -----------------------------------------------------------------------

/** An event in words, for conflicts and the timeline. */
export function eventText(
  t: AppTranslator,
  event: MatchEvent,
  players: ReadonlyMap<string, MatchPlayer>,
  formation: MatchFormationCopy,
): string {
  if (!isMatchToolKey(event.tool)) return "";
  const name = (id: string) => playerName(t, players.get(id));
  switch (event.type) {
    case "period_started":
      return t("matches.events.period_started", { period: event.payload.period });
    case "lineup_changed":
      return event.payload.changes
        .map((c) => {
          const at = formation.positions.find((p) => p.id === c.positionId);
          const position = at ? positionTexts(t, formation, at).name : c.positionId;
          return c.personId
            ? t("matches.events.playerIn", { player: name(c.personId), position })
            : t("matches.events.emptied", { position });
        })
        .join(", ");
    case "person_off":
      return t(event.payload.sentOff ? "matches.events.sent_off" : "matches.events.person_off", {
        player: name(event.payload.personId),
      });
    case "formation_changed":
      return t("matches.events.formation_changed", { formation: event.payload.formation.name });
    case "squad_removed":
      return t("matches.events.squad_removed", { player: name(event.payload.personId) });
    case "scored":
      return t("matches.events.scored", event.payload);
    case "clock_stopped":
    case "clock_resumed":
    case "period_ended":
    case "match_finished":
    case "squad_added":
    case "voided":
      return t(`matches.events.${event.type}`);
    default:
      return "";
  }
}
