// SPDX-License-Identifier: AGPL-3.0-only
// Who serves (P3.24 part B): a line under the score with the server, who
// comes next and the warning before the team has to rotate, and the sheet
// where the serving order is given before a set or put right during it.
// Everything else follows from the score.

import {
  type MatchFormatCopy,
  type MatchSide,
  orderPeriod,
  type PlayingTime,
  rotatesPeople,
} from "@laganda/shared";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useTranslations } from "use-intl";

import type { MatchPlayer, NewMatchEvent } from "../api/matches.ts";
import { useTheme } from "../theme.ts";
import { Choice } from "./form.tsx";
import {
  playerName,
  positionTexts,
  servesFirst,
  stepEarlier,
  suggestedOrder,
} from "./match-logic.ts";
import { Sheet } from "./match-parts.tsx";
import { Text } from "./text.tsx";
import { Body, Button, LinkButton, Muted, Row, Section } from "./ui.tsx";

interface Shown {
  state: PlayingTime;
  format: MatchFormatCopy;
  players: ReadonlyMap<string, MatchPlayer>;
}

/** A turn as text: the person, or six a side whoever has the position. */
function useTurnText({ state, format, players }: Shown): (turn: string) => string {
  const t = useTranslations();
  return (turn) => {
    if (rotatesPeople(format)) return playerName(t, players.get(turn));
    const personId = state.lineup.get(turn);
    if (personId) return playerName(t, players.get(personId));
    const position = state.formation.positions.find((p) => p.id === turn);
    return position ? positionTexts(t, state.formation, position).name : t("matches.emptyPosition");
  };
}

export function RotationBar({
  disabled,
  onOpen,
  ...shown
}: Shown & {
  /** Another phone keeps the line-up, or the match is over. */
  disabled: boolean;
  onOpen: () => void;
}) {
  const t = useTranslations("matches.rotation");
  const theme = useTheme();
  const text = useTurnText(shown);
  const { now } = shown.state.rotation;
  return (
    <View
      testID="match-rotation"
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: theme.space(2),
        backgroundColor: theme.colors.surface,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
        paddingHorizontal: theme.layout.screen,
      }}
    >
      <View style={{ flex: 1 }} accessible accessibilityLiveRegion="polite">
        {now === null ? (
          <Muted>{t("notSet")}</Muted>
        ) : now.serving === "own" ? (
          <>
            <Body style={{ fontWeight: "600" }} testID="rotation-server">
              {t("serves", { player: text(now.server) })}
            </Body>
            <Muted testID="rotation-next">
              {t(now.lastServe ? "lastServe" : "then", { player: text(now.next) })}
            </Muted>
          </>
        ) : (
          <Body testID="rotation-server">{t("servesNext", { player: text(now.next) })}</Body>
        )}
      </View>
      {disabled ? null : (
        <LinkButton label={t(now ? "order" : "setOrder")} onPress={onOpen} testID="rotation-open" />
      )}
    </View>
  );
}

/** A small button at the end of a turn. */
function TurnButton({
  mark,
  label,
  onPress,
  testID,
}: {
  mark: string;
  label: string;
  onPress: () => void;
  testID: string;
}) {
  const theme = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      testID={testID}
      style={({ pressed }) => ({
        width: 48,
        minHeight: 48,
        alignItems: "center",
        justifyContent: "center",
        opacity: pressed ? 0.6 : 1,
      })}
    >
      <Text style={{ color: theme.colors.accent, fontSize: theme.type.h2, fontWeight: "700" }}>
        {mark}
      </Text>
    </Pressable>
  );
}

export function RotationSheet({
  onClose,
  onEvent,
  ...shown
}: Shown & { onClose: () => void; onEvent: (event: NewMatchEvent) => void }) {
  const t = useTranslations("matches.rotation");
  const theme = useTheme();
  const text = useTurnText(shown);
  const { state, format } = shown;
  const { now, previous } = state.rotation;
  const people = rotatesPeople(format);
  const squad = [...state.players].filter(([, p]) => !p.sentOff).map(([id]) => id);
  const [order, setOrder] = useState(() => suggestedOrder(state, format, squad));
  // The teams take turns to begin a set.
  const [serves, setServes] = useState<MatchSide>(
    now?.serving ?? (previous?.serves === "own" ? "opponent" : "own"),
  );
  const period = now?.period ?? orderPeriod(state.clock);
  const others = people ? squad.filter((id) => !order.includes(id)) : [];
  // Those right after the server rest until it is their turn; when the
  // opponents begin, the first one does too.
  const resting = people ? Math.max(0, order.length - state.formation.positions.length) : 0;
  const rests = (index: number) =>
    serves === "own" ? index >= 1 && index <= resting : index < resting;
  return (
    <Sheet
      title={t(format.periodKind === "set" ? "title" : "titlePeriod", { period })}
      onClose={onClose}
      testID="rotation-sheet"
    >
      <Choice
        label={t("whoServes")}
        name="rotation-serves"
        value={serves}
        options={[
          { value: "own", label: t("own") },
          { value: "opponent", label: t("opponent") },
        ]}
        onChange={setServes}
      />
      <Section title={t("order")} testID="rotation-order">
        <Muted>{t("hint")}</Muted>
        {order.map((turn, index) => {
          const player = text(turn);
          const says =
            index === 0
              ? t(serves === "own" ? "first" : "firstWhenWon")
              : rests(index)
                ? t("rests")
                : null;
          return (
            <View
              key={turn}
              style={{ flexDirection: "row", alignItems: "center", gap: theme.space(1) }}
            >
              <View style={{ flex: 1 }}>
                <Row
                  last={index === order.length - 1}
                  onPress={() => setOrder(servesFirst(order, index))}
                  accessibilityLabel={`${index + 1}. ${t("toFirst", { player })}${says ? `. ${says}` : ""}`}
                  testID={`turn-${index + 1}`}
                >
                  <Body>{`${index + 1}. ${player}`}</Body>
                  {says ? <Muted>{says}</Muted> : null}
                </Row>
              </View>
              {people && index > 0 ? (
                <TurnButton
                  mark="↑"
                  label={t("earlier", { player })}
                  onPress={() => setOrder(stepEarlier(order, index))}
                  testID={`turn-earlier-${index + 1}`}
                />
              ) : null}
              {people && order.length > 1 ? (
                <TurnButton
                  mark="×"
                  label={t("leaveOut", { player })}
                  onPress={() => setOrder(order.filter((id) => id !== turn))}
                  testID={`turn-out-${index + 1}`}
                />
              ) : null}
            </View>
          );
        })}
      </Section>
      {others.length > 0 ? (
        <Section title={t("notIn")} testID="rotation-others">
          {others.map((id, index) => (
            <Row
              key={id}
              last={index === others.length - 1}
              onPress={() => setOrder([...order, id])}
              accessibilityLabel={t("add", { player: text(id) })}
              testID={`turn-add-${id}`}
            >
              <Body>{text(id)}</Body>
            </Row>
          ))}
        </Section>
      ) : null}
      <Button
        label={t("save")}
        disabled={order.length === 0}
        onPress={() => {
          onEvent({
            tool: "playing_time",
            type: "serving_order_set",
            payload: {
              period,
              serves,
              personIds: people ? order : [],
              positionIds: people ? [] : order,
            },
          });
          onClose();
        }}
        testID="rotation-save"
      />
    </Sheet>
  );
}
