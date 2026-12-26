// SPDX-License-Identifier: AGPL-3.0-only
// "Klar" under the attendance list (P3.34, as on the web, ADR 0035): what it
// does is said before it is pressed. Shown only when the server says that
// the club tells parents. Never pressed by itself, and never queued.

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, Alert, View } from "react-native";
import { useTranslations } from "use-intl";

import { finishAttendance, MarksNotSentError } from "../api/attendance-done.ts";
import type { Attendance } from "../api/queries.ts";
import { useSession } from "../state/session.tsx";
import { useTheme } from "../theme.ts";
import { FormError, formErrorsOf, useOnline } from "./form.tsx";
import { PersonName } from "./person-name.tsx";
import { Body, Button, Muted } from "./ui.tsx";

export function AttendanceDonePart({
  activityId,
  sheet,
  unmarked,
  unsent,
  refused,
}: {
  activityId: string;
  sheet: Attendance;
  /** How many have no mark, those on the phone counted. */
  unmarked: number;
  /** Marks the server does not have yet: its counts are not of them. */
  unsent: boolean;
  /** The server refused marks, and the leader has not dismissed it. */
  refused: boolean;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const client = useQueryClient();
  const online = useOnline();
  const { api } = useSession();
  const [busy, setBusy] = useState(false);
  const [told, setTold] = useState<{ told: number; arrived: number } | null>(null);
  const [error, setError] = useState<unknown>(null);
  // Two taps come before the button is drawn as busy.
  const pressed = useRef(false);
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);

  const absence = sheet.absenceNotices;
  if (!absence) return null;
  if (!absence.open) {
    return <Muted testID="attendance-done-closed">{t("attendance.absence.closed")}</Muted>;
  }

  const saying = (result: { told: number; arrived: number }) =>
    [
      result.told > 0
        ? t("attendance.absence.told", { count: result.told })
        : t("attendance.absence.toldNobody"),
      result.arrived > 0 ? t("attendance.absence.toldArrived", { count: result.arrived }) : null,
    ]
      .filter(Boolean)
      .join(" ");
  const press = () => {
    if (pressed.current) return;
    pressed.current = true;
    setBusy(true);
    setError(null);
    setTold(null);
    finishAttendance(client, api, activityId)
      .then((result) => {
        const counts = { told: result.told, arrived: result.arrived };
        setTold(counts);
        AccessibilityInfo.announceForAccessibility(saying(counts));
      })
      .catch((failure: unknown) => {
        setError(failure);
        // The leader has left the screen and believes that it is done.
        if (!shown.current)
          Alert.alert(
            t("mobile.easier.done.failed"),
            failure instanceof MarksNotSentError
              ? t(`mobile.easier.done.${failure.reason === "waiting" ? "notSent" : "refused"}`)
              : t("joinErrors.failed"),
          );
      })
      .finally(() => {
        pressed.current = false;
        setBusy(false);
      });
  };

  const everyone = [...sheet.participants, ...sheet.leaders];
  const notReached = everyone.filter((m) => absence.notReached.includes(m.person.id));
  const news = unsent || absence.toTell + absence.toCorrect > 0;
  return (
    <View
      style={{
        gap: theme.space(2),
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: 8,
        padding: theme.space(3),
        backgroundColor: theme.colors.surface,
      }}
      testID="attendance-done-part"
    >
      {told && !news ? (
        <Body testID="attendance-done-told">{saying(told)}</Body>
      ) : (
        <Body testID="attendance-done-tells">
          {unsent
            ? t("mobile.easier.done.sendsFirst")
            : [
                absence.toTell > 0
                  ? t("attendance.absence.tells", { count: absence.toTell })
                  : t("attendance.absence.tellsNobody"),
                absence.toCorrect > 0
                  ? t("attendance.absence.corrects", { count: absence.toCorrect })
                  : null,
                absence.told > 0
                  ? t("attendance.absence.alreadyTold", { count: absence.told })
                  : null,
              ]
                .filter(Boolean)
                .join(" ")}
        </Body>
      )}
      {unmarked > 0 ? (
        <Muted testID="attendance-done-unmarked">
          {t("attendance.absence.unmarked", { count: unmarked })}
        </Muted>
      ) : null}
      {notReached.length > 0 ? (
        <View style={{ gap: theme.space(1) }} testID="attendance-not-reached">
          <Muted>{t("attendance.absence.notReached")}</Muted>
          {notReached.map((m) => (
            <PersonName key={m.person.id} person={m.person} />
          ))}
        </View>
      ) : null}
      {online ? null : (
        <Muted testID="attendance-done-offline">{t("mobile.needsConnection")}</Muted>
      )}
      {refused ? (
        <Muted testID="attendance-done-refused">{t("mobile.easier.done.refused")}</Muted>
      ) : null}
      {busy && unsent ? <Muted>{t("mobile.easier.done.sending")}</Muted> : null}
      {error instanceof MarksNotSentError ? (
        error.reason === "waiting" ? (
          <Body style={{ color: theme.colors.danger }} testID="attendance-done-not-sent">
            {t("mobile.easier.done.notSent")}
          </Body>
        ) : null
      ) : (
        <FormError errors={formErrorsOf(error)} />
      )}
      <Button
        label={t("attendance.absence.done")}
        busy={busy}
        disabled={!online || refused || busy}
        onPress={press}
        testID="attendance-done"
      />
    </View>
  );
}
