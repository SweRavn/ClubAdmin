// SPDX-License-Identifier: AGPL-3.0-only
// A match's documentation (P3.22, ADR 0072), for the coaches: choose sport
// and formation, tap a position to choose who plays there, one button for
// the clock. Every tap is recorded on the phone and shown at once
// (api/matches.ts); the network is never mentioned except by a small mark
// for what is not sent. One phone runs the match; another follows it and
// can take over. Whoever only keeps the score gets the clock and the score
// (components/match-score.tsx). The screen stays on while the match runs, and screenshots
// are blocked while protected players are shown.

import { formationName } from "@laganda/i18n";
import {
  inWay,
  localDate,
  type MatchFormationCopy,
  type PlayingTime,
  rotatesPeople,
} from "@laganda/shared";
import { router, Stack } from "expo-router";
import { useCallback, useState } from "react";
import { ScrollView, useWindowDimensions, View } from "react-native";
import { useTranslations } from "use-intl";

import {
  type Match,
  type MatchPlayer,
  type NewMatchEvent,
  useMatch,
  useMatchFormats,
} from "../../../api/matches.ts";
import { useActivity } from "../../../api/queries.ts";
import { useRealtime } from "../../../api/realtime.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import {
  bench,
  changeFormation,
  claim,
  formatName,
  lineupEvent,
  lineupWith,
  playerName,
  positionTexts,
  prepare,
  rulesLink,
  swap,
} from "../../../components/match-logic.ts";
import { MatchBar, MatchNotesOnly } from "../../../components/match-notes.tsx";
import {
  type Choice,
  FollowsBanner,
  FormationList,
  PlayedText,
  referTo,
  SetupChooser,
  Sheet,
} from "../../../components/match-parts.tsx";
import { MatchPitch, PositionButton } from "../../../components/match-pitch.tsx";
import { RotationBar, RotationSheet } from "../../../components/match-rotation.tsx";
import { ClockBar, Conflicts, UndoBar, useMatchActions } from "../../../components/match-run.tsx";
import { ScoreBar, ScoreScreen, useMatchScore } from "../../../components/match-score.tsx";
import { useMatchState, usePlayers } from "../../../components/match-state.ts";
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
  const plays = doc.tools.includes("playing_time");
  const opponent = activity.data?.opponent ?? null;
  if (!plays && !doc.tools.includes("score")) {
    return doc.tools.includes("notes") ? (
      <>
        {title}
        <MatchNotesOnly activityId={activityId} />
      </>
    ) : (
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
            team={doc.teamFormats}
            date={localDate(
              new Date(activity.data?.startsAt ?? Date.now()),
              activity.data?.timeZone ?? "UTC",
            )}
            sportOnly={!plays}
            onChoose={({ format, formation, way }: Choice) => {
              match.setUp(
                {
                  groupId: doc.groupId,
                  format: referTo(format),
                  formation: referTo(formation),
                  ...(way ? { way } : {}),
                },
                inWay(format, way) ?? format,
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
        {plays ? <Muted>{t("matches.onlyCoaches")}</Muted> : null}
      </Screen>
    );
  }
  return (
    <>
      {title}
      {plays ? (
        <Running
          match={match}
          activityId={activityId}
          opponent={opponent}
          onChangeSetup={() => setChoosing(true)}
        />
      ) : (
        <ScoreScreen
          match={match}
          activityId={activityId}
          opponent={opponent}
          onChangeSetup={() => setChoosing(true)}
        />
      )}
    </>
  );
}

/** What the sheet from the bottom shows. */
type Open =
  | { kind: "position"; positionId: string }
  | { kind: "squad" }
  | { kind: "formation" }
  | { kind: "rotation" }
  | null;
/** Who waits for the other half of a change of places. */
type Picked = { kind: "position"; positionId: string } | { kind: "bench"; personId: string } | null;

function Running({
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
  const window = useWindowDimensions();
  const { chosen, offset } = match;
  const players = usePlayers(match);
  const format = chosen!.format;
  const { state, computedAt } = useMatchState(match);
  const { clock, formation } = state;
  const sets = format.periodKind === "set";
  const started = clock.status !== "not_started";
  const withScore = match.doc?.tools.includes("score") ?? false;
  const score = useMatchScore(match, clock);
  const { act, onStep, takeBack, undo, follows, followed } = useMatchActions(
    match,
    activityId,
    {
      clock: clock.keeper,
      playing_time: state.keeper,
      ...(withScore ? { score: score.keeper } : {}),
    },
    clock,
  );
  // Who only keeps the clock or the score does not stop the coach.
  const locked = follows("playing_time");

  // Who serves follows from the score: without it there is nothing to follow.
  const rotates = format.rotation !== undefined && withScore;
  const serving = rotates && state.rotation.now?.serving === "own" ? state.rotation.now : null;
  const servesAt = (positionId: string) =>
    serving !== null &&
    (rotatesPeople(format)
      ? state.lineup.get(positionId) === serving.server
      : positionId === serving.server);

  const [open, setOpen] = useState<Open>(null);
  const [picked, setPicked] = useState<Picked>(null);
  const [changes, setChanges] = useState<ReadonlyMap<string, string | null> | null>(null);
  const close = useCallback(() => setOpen(null), []);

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
    setOpen(null);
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
              mark={servesAt(position.id) ? t("matches.rotation.servingMark") : null}
              disabled={locked}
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
            disabled={locked}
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

  const actions = locked ? null : (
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
            label={
              started
                ? t("matches.formationNow", { formation: formationName(t, formation) })
                : t("matches.changeSetup")
            }
            onPress={() => (started ? setOpen({ kind: "formation" }) : onChangeSetup())}
            testID="match-change-formation"
          />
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
        disabled={follows("clock")}
        onStep={onStep}
      />
      {withScore ? (
        <ScoreBar
          score={score}
          format={format}
          clock={clock}
          opponent={opponent}
          disabled={follows("score")}
          onEvent={act}
          onTakeOver={() => match.record([claim("score", true)])}
        />
      ) : null}
      {rotates ? (
        <RotationBar
          state={state}
          format={format}
          players={players}
          disabled={locked || clock.status === "finished"}
          onOpen={() => setOpen({ kind: "rotation" })}
        />
      ) : null}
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
          paddingBottom: theme.layout.screen + (undo ? 56 : 0),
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
        <Conflicts
          match={match}
          conflicts={[
            ...clock.conflicts,
            ...state.conflicts,
            ...(withScore ? score.conflicts : []),
          ]}
          players={players}
          formation={formation}
          follows={follows}
        />
        <Muted>{`${formatName(t, format)}, ${formationName(t, formation)}. ${t("matches.onlyCoaches")}`}</Muted>
      </ScrollView>
      <MatchBar
        activityId={activityId}
        offset={offset}
        notes={match.doc?.tools.includes("notes")}
        rules={rulesLink(match)}
      />
      {undo && !open ? <UndoBar onUndo={takeBack} /> : null}
      {open?.kind === "position" ? (
        <PositionSheet
          formation={formation}
          positionId={open.positionId}
          lineup={lineup}
          bench={onBench.filter((id) => !state.players.get(id)?.sentOff)}
          players={players}
          played={played}
          onClose={close}
          onPlace={(personId) => place(open.positionId, personId)}
          onSwap={(other) => changePlaces(open.positionId, other)}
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
      {open?.kind === "rotation" ? (
        <RotationSheet
          state={state}
          format={format}
          players={players}
          onClose={close}
          onEvent={act}
        />
      ) : null}
      {open?.kind === "formation" ? (
        <FormationSheet
          activityId={activityId}
          format={format}
          current={formation}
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

function PlayerLine({ player }: { player: MatchPlayer | undefined }) {
  const t = useTranslations();
  const number = player?.jerseyNumber;
  return (
    <View style={{ flex: 1, flexDirection: "row", alignItems: "center", gap: 8 }}>
      {number != null ? (
        <Muted style={{ minWidth: 24, fontVariant: ["tabular-nums"] }}>{String(number)}</Muted>
      ) : null}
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
  lineup,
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
  lineup: ReadonlyMap<string, string | null>;
  bench: readonly string[];
  players: ReadonlyMap<string, MatchPlayer>;
  played: (personId: string) => React.ReactNode;
  onClose: () => void;
  onPlace: (personId: string | null) => void;
  /** Changes places with whoever has the other position, or leaves it empty. */
  onSwap: (otherPositionId: string) => void;
  onSentOff?: (personId: string) => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const position = formation.positions.find((p) => p.id === positionId);
  if (!position) return null;
  const holder = lineup.get(positionId) ?? null;
  // From one's own goal outwards, as a screen reader reads the pitch.
  const onPitch = formation.positions
    .filter((p) => p.id !== positionId && lineup.get(p.id))
    .sort((a, b) => b.y - a.y || a.x - b.x);
  return (
    <Sheet
      title={t("matches.placeAt", { position: positionTexts(t, formation, position).name })}
      onClose={onClose}
      testID="match-position-sheet"
    >
      {holder ? (
        <Row
          last
          onPress={() => onPlace(null)}
          accessibilityLabel={`${t("matches.emptyPosition")}, ${t("matches.takeOff")}`}
          testID="match-take-off"
        >
          <Body style={{ fontWeight: "600" }}>{t("matches.emptyPosition")}</Body>
          <Muted>{t("matches.takeOff")}</Muted>
        </Row>
      ) : null}
      <Section title={t("matches.bench")}>
        {available.length === 0 ? (
          <Row last>
            <Muted>{t("matches.benchEmpty")}</Muted>
          </Row>
        ) : (
          available.map((personId, index) => (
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
          ))
        )}
      </Section>
      {onPitch.length > 0 ? (
        <Section title={t("matches.changePlaceWith")}>
          {onPitch.map((other, index) => {
            const personId = lineup.get(other.id)!;
            return (
              <Row
                key={personId}
                last={index === onPitch.length - 1}
                onPress={() => onSwap(other.id)}
                testID={`swap-${personId}`}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: theme.space(2) }}>
                  <PlayerLine player={players.get(personId)} />
                  <Muted>{positionTexts(t, formation, other).name}</Muted>
                  {played(personId)}
                </View>
              </Row>
            );
          })}
        </Section>
      ) : null}
      {holder && onSentOff ? (
        <LinkButton
          label={t("matches.sentOff")}
          onPress={() => onSentOff(holder)}
          testID="match-sent-off"
        />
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
  current,
  onClose,
  onChoose,
}: {
  activityId: string;
  format: NonNullable<Match["chosen"]>["format"];
  current: MatchFormationCopy;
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
        <FormationList
          format={entry}
          title={t("chooseFormation")}
          current={current}
          onChoose={onChoose}
        />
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
