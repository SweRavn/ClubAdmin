// SPDX-License-Identifier: AGPL-3.0-only
// Parts of the match screen (P3.22): texts that follow the clock and redraw
// only themselves, the sheet from the bottom, and choosing sport and
// formation from lists.

import { enumKey, formatFacts, formationName, type MessageKey, wayText } from "@laganda/i18n";
import {
  isMatchToolKey,
  type MatchClock,
  type MatchEvent,
  type MatchFormatCopy,
  type MatchFormationCopy,
  type MatchFormatReference,
  offeredOn,
  type PlayerTime,
  successorOf,
} from "@laganda/shared";
import { type ReactNode, useEffect, useState, useSyncExternalStore } from "react";
import {
  BackHandler,
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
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
import { Text } from "./text.tsx";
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
  /** For a form with ways to play it. */
  way: string | null;
}
export const referTo = (copy: { id: string | null; key: string | null }): MatchFormatReference =>
  copy.id ? { id: copy.id } : { key: copy.key ?? "" };

/** The translator as the functions shared with the web take it. */
export function useFormTexts() {
  const t = useTranslations();
  return (key: MessageKey, values?: Record<string, string | number>) =>
    t(key as never, values as never);
}

const isRef = (copy: { id: string | null; key: string | null }, ref: MatchFormatReference) =>
  "id" in ref ? copy.id === ref.id : copy.key === ref.key;

/** The formats to choose from: the team's own first, then the sports, then each series. */
export function groupFormats<T extends { format: MatchFormatCopy }>(
  formats: readonly T[],
  team: readonly MatchFormatReference[],
): { key: string; items: T[] }[] {
  const mine = team.flatMap((ref) => formats.find((f) => isRef(f.format, ref)) ?? []);
  const rest = formats.filter((f) => !mine.includes(f));
  const series = [...new Set(rest.flatMap((f) => f.format.series ?? []))];
  return [
    { key: "team", items: mine },
    { key: "sports", items: rest.filter((f) => !f.format.series) },
    ...series.map((key) => ({ key, items: rest.filter((f) => f.format.series === key) })),
  ].filter((g) => g.items.length > 0);
}

/**
 * The form, then the way to play it and the formation where there are
 * several of them, each from a list; what the team played last time first.
 */
export function SetupChooser({
  formats,
  previous,
  team = [],
  date,
  sportOnly = false,
  onChoose,
  onCancel,
}: {
  formats: readonly MatchFormatEntry[];
  previous: {
    format: MatchFormatReference;
    formation: MatchFormatReference;
    way?: string | undefined;
  } | null;
  /** The forms the team plays, in its order. */
  team?: readonly MatchFormatReference[] | undefined;
  /** The match's day: a form that is replaced by then is not offered. */
  date: string;
  /** For who does not place players: the team's last formation, or the first. */
  sportOnly?: boolean;
  onChoose: (choice: Choice) => void;
  onCancel?: () => void;
}) {
  const t = useTranslations();
  const texts = useFormTexts();
  const [format, setFormat] = useState<MatchFormatEntry | null>(null);
  const [way, setWay] = useState<string | null>(null);
  const offered = formats.filter((f) => f.formations.length > 0 && offeredOn(f.format, date));
  // What was played last leads only while it is one of the team's forms.
  const lastFormat =
    previous &&
    offered.find(
      (f) =>
        isRef(f.format, previous.format) &&
        (team.length === 0 || team.some((ref) => isRef(f.format, ref))),
    );
  const lastFormation =
    previous && lastFormat?.formations.find((f) => isRef(f, previous.formation));
  const lastWay = lastFormat?.format.ways?.find((w) => w.key === previous?.way);
  const usualFormation = (f: MatchFormatEntry) =>
    (f === lastFormat && lastFormation) || f.formations[0];
  /** Chooses at once what there is no choice in. */
  const next = (f: MatchFormatEntry, chosenWay: string | null) => {
    const ways = f.format.ways ?? [];
    const only = chosenWay ?? (ways.length === 1 ? (ways[0]?.key ?? null) : null);
    const formation = sportOnly || f.formations.length === 1 ? usualFormation(f) : undefined;
    if ((ways.length === 0 || only) && formation) {
      onChoose({ format: f.format, formation, way: only });
    } else {
      setFormat(f);
      setWay(only);
    }
  };
  if (format) {
    const back = (
      <LinkButton
        label={t("matches.back")}
        onPress={() => {
          setFormat(null);
          setWay(null);
        }}
      />
    );
    const ways = format.format.ways ?? [];
    if (ways.length > 0 && !way) {
      const first = format === lastFormat ? lastWay : undefined;
      const sorted = first ? [first, ...ways.filter((w) => w !== first)] : ways;
      return (
        <>
          <Section title={t("matches.ways.choose")} testID="match-ways">
            {sorted.map((w, index) => (
              <Row
                key={w.key}
                last={index === sorted.length - 1}
                onPress={() => next(format, w.key)}
                testID={`match-way-${w.key}`}
              >
                <Body style={{ fontWeight: "600" }}>{wayText(texts, w)}</Body>
              </Row>
            ))}
          </Section>
          {back}
        </>
      );
    }
    return (
      <FormationList
        format={format}
        title={t("matches.chooseFormation")}
        onChoose={(formation) => onChoose({ format: format.format, formation, way })}
        footer={back}
      />
    );
  }
  const title = (key: string) =>
    key === "team"
      ? t("matchRules.teamForms")
      : key === "sports"
        ? t("matches.chooseSport")
        : t(enumKey("matches.series", key));
  const replaced = team.flatMap((ref) => {
    const old = formats.find((f) => isRef(f.format, ref));
    return old && !offeredOn(old.format, date) ? [old.format] : [];
  });
  return (
    <>
      {replaced.map((old) => (
        <ReplacedNotice key={old.key ?? old.id} format={old} formats={formats} date={date} />
      ))}
      {lastFormat && lastFormation && (lastWay || !lastFormat.format.ways) ? (
        <Button
          label={`${t("matches.sameAsLast")}: ${[
            formatName(t, lastFormat.format),
            ...(lastWay ? [wayText(texts, lastWay)] : []),
            ...(sportOnly || lastFormat.formations.length === 1
              ? []
              : [formationName(t, lastFormation)]),
          ].join(", ")}`}
          onPress={() =>
            onChoose({
              format: lastFormat.format,
              formation: lastFormation,
              way: lastWay?.key ?? null,
            })
          }
          testID="match-same-as-last"
        />
      ) : null}
      {groupFormats(offered, team).map((group) => (
        <Section
          key={group.key}
          title={title(group.key)}
          testID={group.key === "sports" ? "match-sports" : `match-forms-${group.key}`}
        >
          {group.items.map((f, index) => (
            <Row
              key={f.format.id ?? f.format.key}
              last={index === group.items.length - 1}
              onPress={() => next(f, null)}
              accessibilityLabel={formatName(t, f.format)}
              testID={`match-sport-${f.format.key ?? f.format.id}`}
            >
              <Body style={{ fontWeight: "600" }}>{formatName(t, f.format)}</Body>
              <Muted>{formatFacts(texts, f.format)}</Muted>
            </Row>
          ))}
        </Section>
      ))}
      {onCancel ? <LinkButton label={t("matches.cancel")} onPress={onCancel} /> : null}
    </>
  );
}

/** A form the team plays that is no longer offered, and what comes instead. */
export function ReplacedNotice({
  format,
  formats,
  date,
}: {
  format: MatchFormatCopy;
  formats: readonly { format: MatchFormatCopy }[];
  date: string;
}) {
  const t = useTranslations();
  const next = successorOf(formats, format, date);
  const form = formatName(t, format);
  return (
    <Banner testID="match-form-replaced">
      {next
        ? t("matchRules.replaced", { form, next: formatName(t, next.format) })
        : t("matchRules.ended", { form })}
    </Banner>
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
  const t = useTranslations();
  return (
    <>
      <Section title={title} testID="match-formations">
        {format.formations.map((f, index) => (
          <Row
            key={f.id ?? f.key}
            last={index === format.formations.length - 1}
            onPress={() => onChoose({ id: f.id, key: f.key, name: f.name, positions: f.positions })}
            accessibilityLabel={formationName(t, f)}
            testID={`match-formation-${f.key ?? f.id}`}
          >
            <Body style={{ fontWeight: "600" }}>{formationName(t, f)}</Body>
            {f.key ? null : (
              <Muted>{t(f.groupId ? "matches.ownFormation" : "matches.clubFormation")}</Muted>
            )}
            {current && current.id === f.id && current.key === f.key ? (
              <Muted>{t("matches.inUse")}</Muted>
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
      return t("matches.events.formation_changed", {
        formation: formationName(t, event.payload.formation),
      });
    case "squad_removed":
      return t("matches.events.squad_removed", { player: name(event.payload.personId) });
    case "scored":
      return t("matches.events.scored", event.payload);
    case "serving_order_set":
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
