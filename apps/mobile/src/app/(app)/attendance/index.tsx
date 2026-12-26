// SPDX-License-Identifier: AGPL-3.0-only
// "Närvaro" (P2.7g): the sessions of the groups I lead (or one group, from
// its page) where somebody still lacks a mark, until they are locked, newest
// first and with how many are left (P3.34); a tap opens the attendance
// screen. Without coverage it shows what was last fetched, with what has
// opened since from the schedule; marks waiting on the phone count as made.

import { router, Stack, useLocalSearchParams } from "expo-router";
import { useFormatter, useTranslations } from "use-intl";

import { useUnsentAttendance } from "../../../api/attendance-outbox.ts";
import {
  useCachedSheets,
  useMyGroups,
  useSchedule,
  useSessionsWaitingForAttendance,
} from "../../../api/queries.ts";
import { clockOffset, serverNow } from "../../../api/server-clock.ts";
import { isLeaderFunction, waitingSessions } from "../../../components/attendance-logic.ts";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { Body, EmptyState, Loading, Muted, Row, Screen, Section } from "../../../components/ui.tsx";

export default function AttendanceListScreen() {
  const t = useTranslations();
  const format = useFormatter();
  const { groupId } = useLocalSearchParams<{ groupId?: string }>();
  const myGroups = useMyGroups();
  const led = (myGroups.data?.groups ?? []).filter(
    (g) => g.functions.some(isLeaderFunction) && (!groupId || g.group.id === groupId),
  );
  const names = new Map(led.map((g) => [g.group.id, g.group.name]));
  const { results, sessions } = useSessionsWaitingForAttendance(led.map((g) => g.group.id));
  const coming = (useSchedule().data?.items ?? []).flatMap((e) => {
    const group = e.groups.find((g) => names.has(g.id));
    return group ? [{ ...e, groupId: group.id, timeZone: e.club.timeZone }] : [];
  });
  const ids = [...new Set([...sessions, ...coming].map((s) => s.activityId))];
  const sheets = useCachedSheets(ids);
  const unsent = new Map<string, Set<string>>();
  for (const { activityId, marks } of useUnsentAttendance())
    unsent.set(
      activityId,
      new Set([...(unsent.get(activityId) ?? []), ...marks.map((m) => m.personId)]),
    );
  const waiting = waitingSessions(
    {
      listed: sessions,
      coming,
      listReadAt: new Map(
        led.map((g, i) => [g.group.id, (results[i]?.dataUpdatedAt ?? 0) + clockOffset()]),
      ),
      sheets: new Map(
        sheets.flatMap(({ data, dataUpdatedAt }) =>
          data
            ? [
                [
                  data.activityId,
                  {
                    unmarked: [...data.participants, ...data.leaders]
                      .filter((m) => m.status === null)
                      .map((m) => m.person.id),
                    readAt: dataUpdatedAt,
                  },
                ] as const,
              ]
            : [],
        ),
      ),
      waiting: unsent,
    },
    serverNow(),
  );
  const loading = myGroups.isPending || results.some((r) => r.isPending && !r.data);
  const failed = results.find((r) => r.isError && !r.data);
  const refresh = () => {
    void myGroups.refetch();
    for (const r of results) void r.refetch();
  };
  const updatedAt = Math.min(...results.map((r) => r.dataUpdatedAt || Infinity));

  return (
    <Screen
      refreshing={results.some((r) => r.isRefetching)}
      onRefresh={refresh}
      testID="attendance-list-screen"
    >
      <Stack.Screen options={{ title: t("attendance.title") }} />
      {Number.isFinite(updatedAt) ? <DataAge updatedAt={updatedAt} /> : null}
      <Muted>{t("mobile.attendanceWaitingIntro")}</Muted>
      {waiting.length === 0 ? (
        loading ? (
          <Loading label={t("common.loading")} />
        ) : failed ? (
          <ErrorView error={failed.error} onRetry={refresh} />
        ) : (
          <EmptyState title={t("mobile.attendanceNoneWaiting")} />
        )
      ) : (
        <Section title={t("mobile.attendanceWaiting")}>
          {waiting.map((s, index) => (
            <Row
              key={s.activityId}
              onPress={() => router.push(`/attendance/${s.activityId}`)}
              last={index === waiting.length - 1}
              testID={`waiting-${s.activityId}`}
            >
              <Body style={{ fontWeight: "600" }}>{s.title}</Body>
              <Muted>
                {`${format.dateTime(new Date(s.startsAt), {
                  weekday: "short",
                  day: "numeric",
                  month: "short",
                  hour: "2-digit",
                  minute: "2-digit",
                  timeZone: s.timeZone,
                })} · ${names.get(s.groupId) ?? ""}`}
              </Muted>
              {s.left !== null ? (
                <Muted testID={`left-${s.activityId}`}>
                  {t("attendanceMarks.left", { count: s.left })}
                </Muted>
              ) : null}
            </Row>
          ))}
        </Section>
      )}
    </Screen>
  );
}
