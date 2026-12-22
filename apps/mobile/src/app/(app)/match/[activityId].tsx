// SPDX-License-Identifier: AGPL-3.0-only
// A match's documentation (P3.22, ADR 0072), for the coaches: choose sport
// and formation, tap a position to choose who plays there, one button for
// the clock. Every tap is recorded on the phone and shown at once
// (api/matches.ts); the network is never mentioned except by a small mark
// for what is not sent. One phone runs the match; another follows it and
// can take over. The screen stays on while the match runs, and screenshots
// are blocked while protected players are shown.

import {
  type ClockStep,
  clockSteps,
  isMatchToolKey,
  type MatchClock,
  type MatchFormationCopy,
  type PlayingTime,
  playingTime,
} from "@laganda/shared";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { router, Stack } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Alert, Pressable, ScrollView, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslations } from "use-intl";

import {
  type Match,
  type MatchPlayer,
  type NewMatchEvent,
  useMarkRunning,
  useMatch,
  useMatchFormats,
} from "../../../api/matches.ts";
import { useActivity } from "../../../api/queries.ts";
import { useRealtime } from "../../../api/realtime.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import {
  bench,
  changeFormation,
  clockEvent,
  formatName,
  lineupEvent,
  lineupWith,
  playerName,
  positionTexts,
  prepare,
  stepText,
  swap,
} from "../../../components/match-logic.ts";
import {
  type Choice,
  ClockText,
  eventText,
  FormationList,
  PlayedText,
  referTo,
  SetupChooser,
  Sheet,
} from "../../../components/match-parts.tsx";
import { MatchPitch, PositionButton } from "../../../components/match-pitch.tsx";
import { PersonName } from "../../../components/person-name.tsx";
import { useProtectScreen } from "../../../components/protect-screen.ts";
import { useIdParam } from "../../../components/route-id.ts";
import {
  Banner,
  Body,
  Button,
  EmptyState,
  LinkButton,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import { useTheme } from "../../../theme.ts";
import NotFound from "../../+not-found.tsx";

/** How long "Ångra" stays. */
const UNDO_MS = 10_000;

export default function MatchScreen() {
  const activityId = useIdParam("activityId");
  if (!activityId) return <NotFound />;
  return <MatchDocumentation activityId={activityId} />;
}

function MatchDocumentation({ activityId }: { activityId: string }) {
  const t = useTranslations();
  const match = useMatch(activityId);
  const activity = useActivity(activityId);
  const formats = useMatchFormats(activity.data?.clubId);
  const [choosing, setChoosing] = useState(false);
  // What another phone records shows here while the screen is open.
  useRealtime();
  const { doc, chosen } = match;
  useProtectScreen(
    (doc?.players ?? []).some((p) => p.person === null || p.person.protected),
    `match-${activityId}`,
  );
  const title = <Stack.Screen options={{ title: activity.data?.title ?? t("matches.title") }} />;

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
  if (!doc.tools.includes("playing_time")) {
    return (
      <Screen testID="match-off">
        {title}
        <EmptyState title={t("matches.off")} />
      </Screen>
    );
  }
  if (!chosen || choosing) {
    return (
      <Screen testID="match-setup">
        {title}
        {formats.data ? (
          <SetupChooser
            formats={formats.data.items}
            previous={doc.previous}
            onChoose={({ format, formation }: Choice) => {
              match.setUp(
                {
                  groupId: doc.groupId,
                  format: referTo(format),
                  formation: referTo(formation),
                },
                format,
                formation,
              );
              setChoosing(false);
            }}
            {...(chosen ? { onCancel: () => setChoosing(false) } : {})}
          />
        ) : formats.isError ? (
          <ErrorView error={formats.error} onRetry={() => void formats.refetch()} />
        ) : (
          <Loading label={t("common.loading")} />
        )}
        <Muted>{t("matches.onlyCoaches")}</Muted>
      </Screen>
    );
  }
  return (
    <>
      {title}
      <Running match={match} activityId={activityId} onChangeSetup={() => setChoosing(true)} />
    </>
  );
}

/** What the sheet from the bottom shows. */
type Open =
  { kind: "position"; positionId: string } | { kind: "squad" } | { kind: "formation" } | null;
/** Who waits for the other half of a change of places. */
type Picked = { kind: "position"; positionId: string } | { kind: "bench"; personId: string } | null;

function Running({
  match,
  activityId,
  onChangeSetup,
}: {
  match: Match;
  activityId: string;
  onChangeSetup: () => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const window = useWindowDimensions();
  const { doc, chosen, events, offset, deviceId } = match;
  const players = useMemo(
    () => new Map((doc?.players ?? []).map((p) => [p.personId, p])),
    [doc?.players],
  );
  const format = chosen!.format;
  // Computed when something happened; the texts add what has passed since.
  const { state, computedAt } = useMemo(() => {
    const now = events.reduce((last, e) => Math.max(last, e.at), Date.now() + offset);
    const squad = [...players.values()].filter((p) => p.expected).map((p) => p.personId);
    return {
      computedAt: now,
      state: playingTime(events, { formation: chosen!.formation, squad }, now),
    };
  }, [events, offset, players, chosen]);
  const { clock, formation } = state;
  const sets = format.periodKind === "set";
  const finished = clock.status === "finished";
  const started = clock.status !== "not_started";
  const follows = [clock.keeper, state.keeper].some((k) => k !== null && k !== deviceId);

  const [open, setOpen] = useState<Open>(null);
  const [picked, setPicked] = useState<Picked>(null);
  const [changes, setChanges] = useState<ReadonlyMap<string, string | null> | null>(null);
  const [undo, setUndo] = useState<{ ids: string[]; tool: "clock" | "playing_time" } | null>(null);
  const close = useCallback(() => setOpen(null), []);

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

  /** Records what was done; the first to record keeps the match. */
  const act = (event: NewMatchEvent | null) => {
    if (!event) return;
    const claims: NewMatchEvent[] = [
      ...(clock.keeper === null ? [claim("clock", false)] : []),
      ...(state.keeper === null ? [claim("playing_time", false)] : []),
    ];
    const ids = match.record([...claims, event]);
    setUndo({ ids: ids.slice(-1), tool: event.tool });
  };
  const takeBack = () => {
    if (!undo) return;
    match.record(
      undo.ids.map((id): NewMatchEvent =>
        undo.tool === "clock"
          ? { tool: "clock", type: "voided", payload: {}, replacesEventId: id }
          : { tool: "playing_time", type: "voided", payload: {}, replacesEventId: id },
      ),
    );
    setUndo(null);
  };

  const lineup = changes ? lineupWith(state.lineup, changes) : state.lineup;
  const numbers = new Map([...players].map(([id, p]) => [id, p.jerseyNumber]));
  const onBench = bench(state, lineup, numbers);
  const place = (positionId: string, personId: string | null) => {
    if (changes) setChanges(prepare(state.lineup, changes, positionId, personId));
    else act(lineupEvent(prepare(state.lineup, new Map(), positionId, personId)));
    setPicked(null);
    setOpen(null);
  };
  const changePlaces = (a: string, b: string) => {
    if (changes) setChanges(swap(state.lineup, changes, a, b));
    else act(lineupEvent(swap(state.lineup, new Map(), a, b)));
    setPicked(null);
  };
  const pressPosition = (positionId: string) => {
    if (picked?.kind === "bench") place(positionId, picked.personId);
    else if (picked?.kind === "position") {
      if (picked.positionId === positionId) setPicked(null);
      else changePlaces(picked.positionId, positionId);
    } else setOpen({ kind: "position", positionId });
  };

  const detail = { color: theme.colors.fg, fontSize: theme.type.tiny } as const;
  const played = (personId: string, testID?: string) => {
    const player = state.players.get(personId);
    return player ? (
      <PlayedText
        player={player}
        clock={clock}
        computedAt={computedAt}
        offset={offset}
        sets={sets}
        style={detail}
        {...(testID ? { testID } : {})}
      />
    ) : null;
  };
  const wide = window.width > window.height;

  const pitch = (
    <View style={wide ? { flex: 1 } : undefined}>
      <MatchPitch
        pitch={format.pitch}
        formation={formation}
        testID="match-pitch"
        renderPosition={(position, width) => {
          const personId = lineup.get(position.id) ?? null;
          const player = personId ? players.get(personId) : undefined;
          const texts = positionTexts(t, formation, position);
          const name = personId ? playerName(t, player) : t("matches.emptyPosition");
          return (
            <PositionButton
              testID={`position-${position.id}`}
              width={width}
              label={
                personId && player?.jerseyNumber != null ? String(player.jerseyNumber) : texts.label
              }
              name={name}
              detail={personId ? played(personId, `played-${position.id}`) : null}
              accessibilityLabel={`${texts.name}, ${name}`}
              accessibilityHint={
                personId
                  ? `${t("matches.positionHint")}. ${t("matches.swapHint")}`
                  : t("matches.positionHint")
              }
              empty={personId === null}
              selected={picked?.kind === "position" && picked.positionId === position.id}
              changed={changes?.has(position.id) ?? false}
              disabled={follows}
              onPress={() => pressPosition(position.id)}
              {...(personId
                ? {
                    onLongPress: () => setPicked({ kind: "position", positionId: position.id }),
                  }
                : {})}
            />
          );
        }}
      />
    </View>
  );

  const benchList = (
    <Section title={t("matches.bench")} summary={String(onBench.length)} testID="match-bench">
      {onBench.length === 0 ? (
        <Row last>
          <Muted>{t("matches.benchEmpty")}</Muted>
        </Row>
      ) : (
        onBench.map((personId, index) => (
          <BenchRow
            key={personId}
            personId={personId}
            player={players.get(personId)}
            sentOff={state.players.get(personId)?.sentOff ?? false}
            selected={picked?.kind === "bench" && picked.personId === personId}
            disabled={follows}
            last={index === onBench.length - 1}
            onPress={() =>
              setPicked(
                picked?.kind === "bench" && picked.personId === personId
                  ? null
                  : { kind: "bench", personId },
              )
            }
          >
            {played(personId)}
          </BenchRow>
        ))
      )}
    </Section>
  );

  const actions = follows ? null : (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) }}>
      {changes ? (
        <>
          <Button
            label={t("matches.makeSeveral", { count: changes.size })}
            disabled={changes.size === 0}
            onPress={() => {
              act(lineupEvent(changes));
              setChanges(null);
              setPicked(null);
            }}
            testID="match-several-make"
          />
          <Button
            kind="secondary"
            label={t("matches.cancel")}
            onPress={() => {
              setChanges(null);
              setPicked(null);
            }}
            testID="match-several-cancel"
          />
        </>
      ) : (
        <>
          <Button
            kind="secondary"
            label={t("matches.several")}
            onPress={() => setChanges(new Map())}
            testID="match-several"
          />
          <Button
            kind="secondary"
            label={t("matches.squad")}
            onPress={() => setOpen({ kind: "squad" })}
            testID="match-squad"
          />
          <Button
            kind="secondary"
            label={t(started ? "matches.changeFormation" : "matches.changeSetup")}
            onPress={() => (started ? setOpen({ kind: "formation" }) : onChangeSetup())}
            testID="match-change-formation"
          />
        </>
      )}
    </View>
  );

  const pickedName =
    picked &&
    playerName(
      t,
      players.get(
        picked.kind === "bench" ? picked.personId : (lineup.get(picked.positionId) ?? ""),
      ),
    );

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.bg }} testID="match-screen">
      <ClockBar
        clock={clock}
        offset={offset}
        format={format}
        unsent={match.unsent}
        disabled={follows}
        onStep={(step) => {
          if (step !== "finish") {
            act(clockEvent(step, clock.period));
            return;
          }
          Alert.alert(t("matches.finishAsk"), t("matches.finishBody"), [
            { text: t("matches.cancel"), style: "cancel" },
            {
              text: t("matches.steps.finish"),
              onPress: () => act(clockEvent("finish", clock.period)),
            },
          ]);
        }}
      />
      {follows ? (
        <Banner
          testID="match-follows"
          action={
            <LinkButton
              label={t("matches.takeOver")}
              onPress={() => match.record([claim("clock", true), claim("playing_time", true)])}
              testID="match-take-over"
            />
          }
        >
          {t("matches.otherKeeper")}
        </Banner>
      ) : null}
      {match.refused > 0 ? (
        <Banner
          tone="warning"
          testID="match-refused"
          action={<LinkButton label={t("mobile.outboxDismiss")} onPress={match.dismissRefused} />}
        >
          {t("matches.refused", { count: match.refused })}
        </Banner>
      ) : null}
      {picked || changes ? (
        <Banner
          {...(picked
            ? {
                action: <LinkButton label={t("matches.cancel")} onPress={() => setPicked(null)} />,
              }
            : {})}
        >
          {picked ? t("matches.swapWith", { player: pickedName ?? "" }) : t("matches.severalHint")}
        </Banner>
      ) : null}
      <ScrollView
        contentContainerStyle={{
          padding: theme.layout.screen,
          paddingBottom: theme.layout.screen + insets.bottom + (undo ? 56 : 0),
          gap: theme.layout.sections,
        }}
      >
        <View style={{ flexDirection: wide ? "row" : "column", gap: theme.layout.sections }}>
          {pitch}
          <View style={[{ gap: theme.layout.sections }, wide ? { flex: 1 } : null]}>
            {actions}
            {benchList}
          </View>
        </View>
        <Conflicts match={match} state={state} players={players} disabled={follows} />
        <Muted>{`${formatName(t, format)}, ${formation.name}. ${t("matches.onlyCoaches")}`}</Muted>
      </ScrollView>
      {undo && !open ? (
        <View
          accessibilityLiveRegion="polite"
          style={{
            position: "absolute",
            left: theme.space(3),
            right: theme.space(3),
            bottom: theme.space(2) + insets.bottom,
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
          <Body>{t("matches.recorded")}</Body>
          <LinkButton label={t("matches.undo")} onPress={takeBack} testID="match-undo" />
        </View>
      ) : null}
      {open?.kind === "position" ? (
        <PositionSheet
          formation={formation}
          positionId={open.positionId}
          holder={lineup.get(open.positionId) ?? null}
          bench={onBench.filter((id) => !state.players.get(id)?.sentOff)}
          players={players}
          played={played}
          onClose={close}
          onPlace={(personId) => place(open.positionId, personId)}
          onSwap={() => {
            setPicked({ kind: "position", positionId: open.positionId });
            setOpen(null);
          }}
          {...(changes
            ? {}
            : {
                onSentOff: (personId: string) => {
                  act({
                    tool: "playing_time",
                    type: "person_off",
                    payload: { personId, sentOff: true },
                  });
                  setOpen(null);
                },
              })}
        />
      ) : null}
      {open?.kind === "squad" ? (
        <SquadSheet state={state} players={players} bench={onBench} onClose={close} onEvent={act} />
      ) : null}
      {open?.kind === "formation" ? (
        <FormationSheet
          activityId={activityId}
          format={format}
          onClose={close}
          onChoose={(next) => {
            act(changeFormation(state.lineup, formation, next));
            setOpen(null);
          }}
        />
      ) : null}
    </View>
  );
}

const claim = (tool: "clock" | "playing_time", takeover: boolean): NewMatchEvent =>
  tool === "clock"
    ? { tool, type: "keeper_claimed", payload: { takeover } }
    : { tool, type: "keeper_claimed", payload: { takeover } };

/** The clock and its button, always in view; the less likely step beside it. */
function ClockBar({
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

function PlayerLine({ player }: { player: MatchPlayer | undefined }) {
  const t = useTranslations();
  const number = player?.jerseyNumber;
  return (
    <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8 }}>
      {number != null ? <Muted style={{ minWidth: 24 }}>{String(number)}</Muted> : null}
      {player?.person ? (
        <PersonName avatar="xs" person={player.person} />
      ) : (
        <Body>{playerName(t, player)}</Body>
      )}
    </View>
  );
}

function BenchRow({
  personId,
  player,
  sentOff,
  selected,
  disabled,
  last,
  onPress,
  children,
}: {
  personId: string;
  player: MatchPlayer | undefined;
  sentOff: boolean;
  selected: boolean;
  disabled: boolean;
  last: boolean;
  onPress: () => void;
  children: React.ReactNode;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const line = (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: theme.space(2),
        borderLeftWidth: selected ? 4 : 0,
        borderLeftColor: theme.colors.accent,
        paddingLeft: selected ? theme.space(2) : 0,
      }}
    >
      <PlayerLine player={player} />
      {sentOff ? <Muted>{t("matches.sentOffMark")}</Muted> : null}
      {children}
    </View>
  );
  return (
    <Row last={last} testID={`bench-${personId}`} {...(sentOff || disabled ? {} : { onPress })}>
      {line}
    </Row>
  );
}

function PositionSheet({
  formation,
  positionId,
  holder,
  bench: available,
  players,
  played,
  onClose,
  onPlace,
  onSwap,
  onSentOff,
}: {
  formation: MatchFormationCopy;
  positionId: string;
  holder: string | null;
  bench: readonly string[];
  players: ReadonlyMap<string, MatchPlayer>;
  played: (personId: string) => React.ReactNode;
  onClose: () => void;
  onPlace: (personId: string | null) => void;
  onSwap: () => void;
  onSentOff?: (personId: string) => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const position = formation.positions.find((p) => p.id === positionId);
  if (!position) return null;
  return (
    <Sheet
      title={t("matches.placeAt", { position: positionTexts(t, formation, position).name })}
      onClose={onClose}
      testID="match-position-sheet"
    >
      {available.length === 0 ? <Muted>{t("matches.benchEmpty")}</Muted> : null}
      {available.map((personId, index) => (
        <Row
          key={personId}
          last={index === available.length - 1}
          onPress={() => onPlace(personId)}
          testID={`place-${personId}`}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: theme.space(2) }}>
            <PlayerLine player={players.get(personId)} />
            {played(personId)}
          </View>
        </Row>
      ))}
      {holder ? (
        <View style={{ flexDirection: "row", flexWrap: "wrap", columnGap: theme.space(4) }}>
          <LinkButton label={t("matches.swap")} onPress={onSwap} testID="match-swap" />
          <LinkButton
            label={t("matches.takeOff")}
            onPress={() => onPlace(null)}
            testID="match-take-off"
          />
          {onSentOff ? (
            <LinkButton
              label={t("matches.sentOff")}
              onPress={() => onSentOff(holder)}
              testID="match-sent-off"
            />
          ) : null}
        </View>
      ) : null}
    </Sheet>
  );
}

/** Who is with the team today: others from the team (or called up) in, those on the bench out. */
function SquadSheet({
  state,
  players,
  bench: onBench,
  onClose,
  onEvent,
}: {
  state: PlayingTime;
  players: ReadonlyMap<string, MatchPlayer>;
  bench: readonly string[];
  onClose: () => void;
  onEvent: (event: NewMatchEvent) => void;
}) {
  const t = useTranslations();
  const others = [...players.values()].filter((p) => !state.players.has(p.personId));
  const unplayed = onBench.filter((id) => (state.players.get(id)?.ms ?? 0) === 0);
  return (
    <Sheet title={t("matches.squad")} onClose={onClose} testID="match-squad-sheet">
      <Section title={t("matches.addPlayers")}>
        {others.length === 0 ? (
          <Row last>
            <Muted>{t("matches.addPlayersNone")}</Muted>
          </Row>
        ) : (
          others.map((p, index) => (
            <Row
              key={p.personId}
              last={index === others.length - 1}
              onPress={() =>
                onEvent({
                  tool: "playing_time",
                  type: "squad_added",
                  payload: { personIds: [p.personId] },
                })
              }
              testID={`squad-add-${p.personId}`}
            >
              <PlayerLine player={p} />
            </Row>
          ))
        )}
      </Section>
      {unplayed.length > 0 ? (
        <Section title={t("matches.removePlayer")}>
          {unplayed.map((personId, index) => (
            <Row
              key={personId}
              last={index === unplayed.length - 1}
              onPress={() =>
                onEvent({ tool: "playing_time", type: "squad_removed", payload: { personId } })
              }
              testID={`squad-remove-${personId}`}
            >
              <PlayerLine player={players.get(personId)} />
            </Row>
          ))}
        </Section>
      ) : null}
    </Sheet>
  );
}

/** The format's formations, during the match; everyone keeps their place where they can. */
function FormationSheet({
  activityId,
  format,
  onClose,
  onChoose,
}: {
  activityId: string;
  format: NonNullable<Match["chosen"]>["format"];
  onClose: () => void;
  onChoose: (formation: MatchFormationCopy) => void;
}) {
  const t = useTranslations("matches");
  const activity = useActivity(activityId);
  const formats = useMatchFormats(activity.data?.clubId);
  const entry = formats.data?.items.find(
    (f) => f.format.id === format.id && f.format.key === format.key,
  );
  return (
    <Sheet title={t("changeFormation")} onClose={onClose} testID="match-formation-sheet">
      {entry ? (
        <FormationList format={entry} title={t("chooseFormation")} onChoose={onChoose} />
      ) : null}
      <LinkButton
        label={t("newFormation")}
        onPress={() => {
          onClose();
          router.push(`/match-formation/${activityId}`);
        }}
        testID="match-new-formation"
      />
    </Sheet>
  );
}

/** What a phone that did not run the match recorded, for the keeper to settle. */
function Conflicts({
  match,
  state,
  players,
  disabled,
}: {
  match: Match;
  state: PlayingTime;
  players: ReadonlyMap<string, MatchPlayer>;
  disabled: boolean;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const conflicts = [...state.clock.conflicts, ...state.conflicts].filter((e) =>
    isMatchToolKey(e.tool),
  );
  if (conflicts.length === 0) return null;
  const settle = (event: (typeof conflicts)[number], type: "accepted" | "dismissed") => {
    const payload = { eventId: event.id };
    match.record([
      event.tool === "clock"
        ? { tool: "clock", type, payload }
        : { tool: "playing_time", type, payload },
    ]);
  };
  return (
    <Section title={t("matches.conflicts")} testID="match-conflicts">
      <Row>
        <Muted>{t("matches.conflictsBody")}</Muted>
      </Row>
      {conflicts.map((event, index) => (
        <Row key={event.id} last={index === conflicts.length - 1}>
          <Body>{eventText(t, event, players, state.formation)}</Body>
          {disabled ? null : (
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
