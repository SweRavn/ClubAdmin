// SPDX-License-Identifier: AGPL-3.0-only
// "Coming" / "Not coming" for one person (P1.5). The answer goes through the
// outbox (sent at once when online, later when not) and shows at once in
// the cached schedule; after the deadline only "Not coming" is offered.
// Leaders answer for participants with the same control (P1.6b, `onAnswer`
// updates their list). Compact (P3.1): a smaller control whose touch target
// stays 44 pt through its hit slop; `useAnswer` answers from a swipe.
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useTranslations } from "use-intl";

import { useOutbox } from "../api/outbox.ts";
import { type SchedulePage, useBookCarpoolSeat } from "../api/queries.ts";
import { useSession } from "../state/session.tsx";
import { useTheme } from "../theme.ts";
import { Text, TextInput } from "./text.tsx";
import { Button } from "./ui.tsx";

type Status = "attending" | "not_attending";

/** Sets the answer in the cached schedule (optimistic; the refetch after sending confirms it). */
function useOptimisticAnswer() {
  const client = useQueryClient();
  const { personId, viewingAs } = useSession();
  return (activityId: string, who: string, status: Status) =>
    client.setQueryData<SchedulePage>(["schedule", personId, viewingAs ?? "self"], (page) =>
      page
        ? {
            ...page,
            items: page.items.map((item) =>
              item.activityId === activityId
                ? {
                    ...item,
                    responses: (item.responses ?? []).map((r) =>
                      r.personId === who ? { ...r, status } : r,
                    ),
                  }
                : item,
            ),
          }
        : page,
    );
}

/** Answers for a person (the outbox and the cached schedule), e.g. from a swipe (P3.1). */
export function useAnswer() {
  const send = useOutbox();
  const optimistic = useOptimisticAnswer();
  return (activityId: string, personId: string, status: Status) => {
    optimistic(activityId, personId, status);
    send({ kind: "response", activityId, personId, status });
  };
}

export function ResponseButtons({
  activityId,
  personId,
  status,
  deadlinePassed,
  label,
  onAnswer,
  rides = [],
}: {
  activityId: string;
  personId: string;
  status: Status | null;
  deadlinePassed: boolean;
  label?: string;
  onAnswer?: (status: Status) => void;
  /**
   * The cars there with a free seat (P2.7c): "Kommer" opens the choice of
   * "Tar mig dit själv" or a car (the answer and the seat in one tap).
   */
  rides?: readonly { offerId: string; label: string }[];
}) {
  const t = useTranslations();
  const theme = useTheme();
  const send = useAnswer();
  const book = useBookCarpoolSeat(activityId);
  const [choosing, setChoosing] = useState(false);
  const compact = theme.density === "compact";
  const answer = (next: Status) => {
    if (next === status) return;
    onAnswer?.(next);
    send(activityId, personId, next);
  };
  const withRides = rides.length > 0 && status !== "attending";
  const button = (value: Status, text: string) => {
    const selected = status === value;
    return (
      <Pressable
        key={value}
        onPress={() =>
          value === "attending" && withRides ? setChoosing(!choosing) : answer(value)
        }
        accessibilityRole="button"
        accessibilityState={{ selected }}
        accessibilityLabel={label ? `${label}: ${text}` : text}
        testID={`answer-${value}-${activityId}-${personId}`}
        hitSlop={compact ? { top: 6, bottom: 6 } : undefined}
        style={{
          minHeight: compact ? theme.touch - 12 : theme.touch,
          justifyContent: "center",
          paddingHorizontal: theme.space(3),
          borderRadius: compact ? 16 : 8,
          borderWidth: 1,
          borderColor: selected ? theme.colors.accent : theme.colors.border,
          backgroundColor: selected ? theme.colors.accent : "transparent",
        }}
      >
        <Text
          style={{
            color: selected ? theme.colors.accentFg : theme.colors.fg,
            fontSize: compact ? theme.type.small : theme.type.body,
            fontWeight: "600",
          }}
        >
          {text}
        </Text>
      </Pressable>
    );
  };
  return (
    <View
      style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: theme.space(2) }}
    >
      {label ? (
        <Text style={{ color: theme.colors.fg, fontSize: theme.type.small }}>{label}</Text>
      ) : null}
      {deadlinePassed ? null : button("attending", t("responses.coming"))}
      {button("not_attending", t("responses.notComing"))}
      {choosing && withRides ? (
        <View
          style={{ width: "100%", gap: theme.space(1) }}
          testID={`answer-menu-${activityId}-${personId}`}
        >
          <Button
            kind="secondary"
            label={t("responses.ownWay")}
            onPress={() => {
              setChoosing(false);
              answer("attending");
            }}
            testID={`answer-self-${activityId}-${personId}`}
          />
          <Text style={{ color: theme.colors.muted }}>{t("responses.rideWith")}</Text>
          {rides.map((ride) => (
            <Button
              key={ride.offerId}
              kind="secondary"
              label={ride.label}
              busy={book.isPending}
              onPress={() => {
                setChoosing(false);
                answer("attending");
                book.mutate({
                  offerId: ride.offerId,
                  passengerPersonId: personId,
                  // The way home in the same car too, when it has a seat (P2.7d).
                  alsoReturn: true,
                  confirmAlone: false,
                });
              }}
              testID={`answer-ride-${ride.offerId}-${personId}`}
            />
          ))}
        </View>
      ) : null}
    </View>
  );
}

/**
 * The optional note to the leaders (P2.7b, ADR 0055): saved on its own,
 * through the outbox like the answer, once there is an answer; the answer
 * itself never waits for it.
 */
export function ResponseNote({
  activityId,
  personId,
  status,
  note,
}: {
  activityId: string;
  personId: string;
  status: Status | null;
  note: string | null | undefined;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const send = useOutbox();
  const [text, setText] = useState(note ?? "");
  const [saved, setSaved] = useState(false);
  if (!status) return null;
  return (
    <View style={{ gap: theme.space(2), marginTop: theme.space(2) }}>
      <TextInput
        value={text}
        onChangeText={(value) => {
          setText(value);
          setSaved(false);
        }}
        accessibilityLabel={t("responses.noteLabel")}
        placeholder={t("responses.noteLabel")}
        maxLength={200}
        multiline
        testID={`answer-note-${activityId}-${personId}`}
        style={{
          borderWidth: 1,
          borderColor: theme.colors.border,
          borderRadius: 8,
          padding: theme.space(3),
          color: theme.colors.fg,
        }}
      />
      <Pressable
        onPress={() => {
          send({ kind: "response", activityId, personId, status, note: text.trim() || null });
          setSaved(true);
        }}
        accessibilityRole="button"
        testID={`answer-note-save-${activityId}-${personId}`}
        style={{
          minHeight: theme.touch,
          justifyContent: "center",
          alignSelf: "flex-start",
          paddingHorizontal: theme.space(3),
          borderRadius: 8,
          borderWidth: 1,
          borderColor: theme.colors.border,
        }}
      >
        <Text style={{ color: theme.colors.fg, fontWeight: "600" }}>
          {saved ? t("responses.noteSaved") : t("responses.saveNote")}
        </Text>
      </Pressable>
    </View>
  );
}
