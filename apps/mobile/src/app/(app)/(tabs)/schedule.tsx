// SPDX-License-Identifier: AGPL-3.0-only
// My schedule (P1.4), the app's start screen: the coming four weeks of my
// groups' and my wards' activities, across clubs, by day. Chips narrow it to
// one person. Pull to refresh; offline it shows the persisted cache (with
// its age) and leaves out what has already ended. Cancelled activities stay,
// marked, with the reason. Answers per person go through the offline outbox
// (P1.5). Planning is on the web. Compact (P3.1): the kind goes on the
// second line and the answer is a small control; a row with one person to
// answer for answers with a swipe or a long-press.

import { activityKindName } from "@laganda/i18n";
import { personLabel } from "@laganda/shared";
import { router, Stack } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { useFormatter, useTranslations } from "use-intl";

import { useRunningMatch } from "../../../api/matches.ts";
import {
  type ScheduleEntry,
  useCarpoolSummaries,
  useMyCarpoolSettings,
  useSchedule,
} from "../../../api/queries.ts";
import { CarpoolQuickButton } from "../../../components/carpool.tsx";
import { DataAge } from "../../../components/data-age.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { HelpLink } from "../../../components/help.tsx";
import { OutboxBanner } from "../../../components/outbox-banner.tsx";
import { ResponseButtons, useAnswer } from "../../../components/response-buttons.tsx";
import { carsFor, RideChoices, useRideText } from "../../../components/ride-choices.tsx";
import { RoleBadge } from "../../../components/role-badge.tsx";
import { scheduleDays } from "../../../components/schedule-days.ts";
import { Text } from "../../../components/text.tsx";
import {
  Banner,
  Body,
  EmptyState,
  LinkButton,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import { BUILD_VARIANT } from "../../../config.ts";
import { usePrefetch } from "../../../state/prefetch.ts";
import { useTheme } from "../../../theme.ts";

/**
 * Logs when the start screen first shows data, and whether it came from the
 * persisted cache, for the cold-start measurement (scripts/measure-cold-start.sh
 * reads "home ready" from logcat). Not in production builds; no personal data.
 */
function useColdStartMarker(dataUpdatedAt: number | undefined) {
  const logged = useRef(false);
  const mountedAt = useRef(Date.now());
  useEffect(() => {
    if (dataUpdatedAt === undefined || logged.current) return;
    if (BUILD_VARIANT !== "development" && BUILD_VARIANT !== "preview") return;
    logged.current = true;
    const source = dataUpdatedAt < mountedAt.current ? "cache" : "network";
    console.info(`Laganda: home ready (${source})`);
  }, [dataUpdatedAt]);
}

export default function ScheduleScreen() {
  const t = useTranslations();
  const theme = useTheme();
  const format = useFormatter();
  const schedule = useSchedule();
  // The coming week's activities and events, fetched before they are opened (ADR 0040).
  usePrefetch(schedule.data?.items);
  const [person, setPerson] = useState<string | null>(null);
  useColdStartMarker(schedule.data === undefined ? undefined : schedule.dataUpdatedAt);
  const people = schedule.data?.people ?? [];
  const days = useMemo(
    () => scheduleDays(schedule.data?.items ?? [], person, Date.now()),
    [schedule.data, person],
  );
  const rideText = useRideText();
  const answer = useAnswer();
  // The way back to a match that is being documented (P3.22).
  const runningMatch = useRunningMatch();
  const compact = theme.density === "compact";
  // The car pools of the coming activities (P2.7c): one request per club.
  const carpools = useCarpoolSummaries(
    (schedule.data?.items ?? [])
      .filter((e) => e.status === "scheduled" && Date.parse(e.startsAt) > Date.now())
      .slice(0, 60)
      .map((e) => ({ activityId: e.activityId, clubId: e.club.id })),
  );
  // "Skapa samåkning" for those who keep car-pool defaults (P2.7f, P2.7g).
  const carpoolDefaults = useMyCarpoolSettings().data?.settings;

  const header = (
    <View style={{ flexDirection: "row", gap: theme.space(2) }}>
      <LinkButton
        label={t("events.title")}
        onPress={() => router.push("/events")}
        testID="open-events"
      />
      <LinkButton
        label={t("mobile.settings")}
        onPress={() => router.push("/settings")}
        testID="open-settings"
      />
    </View>
  );

  if (!schedule.data) {
    if (schedule.isError)
      return (
        <Screen testID="schedule-screen">
          <Stack.Screen options={{ headerRight: () => header }} />
          <ErrorView error={schedule.error} onRetry={() => void schedule.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }

  const time = (entry: ScheduleEntry, value: string) =>
    format.dateTime(new Date(value), { timeStyle: "short", timeZone: entry.club.timeZone });
  const several = people.length > 1;

  return (
    <Screen
      refreshing={schedule.isRefetching}
      onRefresh={() => void schedule.refetch()}
      testID="schedule-screen"
    >
      <Stack.Screen options={{ headerRight: () => header }} />
      <DataAge updatedAt={schedule.dataUpdatedAt} />
      <OutboxBanner />
      {runningMatch ? (
        <Banner
          testID="running-match"
          action={
            <LinkButton
              label={t("matches.openRunning")}
              onPress={() => router.push(`/match/${runningMatch}`)}
              testID="open-running-match"
            />
          }
        >
          {t("matches.running")}
        </Banner>
      ) : null}
      {several ? (
        <View
          style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) }}
          accessibilityRole="tablist"
        >
          {[null, ...people].map((p) => {
            const id = p?.id ?? null;
            const selected = person === id;
            return (
              <Pressable
                key={id ?? "everyone"}
                onPress={() => setPerson(id)}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                testID={`schedule-person-${id ?? "everyone"}`}
                style={{
                  minHeight: theme.touch,
                  justifyContent: "center",
                  borderWidth: 1,
                  borderColor: selected ? theme.colors.accent : theme.colors.border,
                  backgroundColor: selected ? theme.colors.accentSoft : "transparent",
                  borderRadius: 999,
                  paddingHorizontal: theme.space(3),
                }}
              >
                <Text style={{ color: theme.colors.fg }}>
                  {p ? personLabel(p) : t("schedule.everyone")}
                </Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}

      {days.length === 0 ? (
        <EmptyState title={t("schedule.empty")} />
      ) : (
        days.map((day) => (
          <Section
            key={day.date}
            title={format.dateTime(new Date(`${day.date}T12:00:00Z`), {
              dateStyle: "full",
              timeZone: "UTC",
            })}
          >
            {day.items.map((entry, index) => {
              const cancelled = entry.status === "cancelled";
              const deadlinePassed = entry.respondBy
                ? Date.parse(entry.respondBy) < Date.now()
                : false;
              const answerable = cancelled
                ? []
                : (entry.responses ?? []).filter(
                    (r) => r.canRespond && (person === null || r.personId === person),
                  );
              const only = answerable.length === 1 ? answerable[0] : undefined;
              const kind = activityKindName(t, entry);
              const badges =
                !compact || cancelled || (several && person === null && entry.people.length > 0);
              return (
                <Row
                  key={entry.activityId}
                  onPress={() => router.push(`/activities/${entry.activityId}`)}
                  accessibilityLabel={entry.title}
                  last={index === day.items.length - 1}
                  testID={`schedule-item-${entry.activityId}`}
                  // One person to answer for: "Kommer" with a swipe right, "Kommer inte" left (P3.1).
                  {...(only && !deadlinePassed
                    ? {
                        actionsTitle: entry.title,
                        actions: [
                          {
                            key: "attending",
                            label: t("responses.coming"),
                            onAction: () => answer(entry.activityId, only.personId, "attending"),
                          },
                          {
                            key: "not_attending",
                            label: t("responses.notComing"),
                            onAction: () =>
                              answer(entry.activityId, only.personId, "not_attending"),
                          },
                        ],
                      }
                    : {})}
                >
                  <Body
                    style={{
                      fontWeight: "600",
                      textDecorationLine: cancelled ? "line-through" : "none",
                    }}
                  >
                    {entry.allDay
                      ? `${t("activities.allDay")} · ${entry.title}`
                      : `${time(entry, entry.startsAt)}–${time(entry, entry.endsAt)} · ${entry.title}`}
                  </Body>
                  <Muted>
                    {[
                      compact ? kind : null,
                      entry.place,
                      entry.groups.map((g) => g.name).join(", "),
                      entry.club.name,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </Muted>
                  {badges ? (
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(1) }}>
                      {compact ? null : <RoleBadge label={kind} />}
                      {cancelled ? (
                        <RoleBadge tone="accent" label={t("activities.cancelled")} />
                      ) : null}
                      {several && person === null
                        ? entry.people.map((p) => <RoleBadge key={p.id} label={personLabel(p)} />)
                        : null}
                    </View>
                  ) : null}
                  {cancelled && entry.cancelledReason ? <Body>{entry.cancelledReason}</Body> : null}
                  {/* A call-up taken back (P2.10): the reason, until it has ended. */}
                  {(entry.revocations ?? [])
                    .filter((r) => person === null || r.personId === person)
                    .map((r) => {
                      const who = entry.people.find((p) => p.id === r.personId);
                      return (
                        <View key={r.personId} testID="schedule-revoked">
                          <RoleBadge
                            tone="accent"
                            label={
                              several && who
                                ? `${t("invitees.revokedNotice")} · ${personLabel(who)}`
                                : t("invitees.revokedNotice")
                            }
                          />
                          <Body>“{r.reason}”</Body>
                        </View>
                      );
                    })}
                  {!cancelled
                    ? (entry.responses ?? [])
                        .filter((r) => r.canRespond && (person === null || r.personId === person))
                        .map((r) => {
                          const who = entry.people.find((p) => p.id === r.personId);
                          const carpool = carpools.get(entry.activityId);
                          return (
                            <View key={r.personId} style={{ gap: theme.space(1) }}>
                              <ResponseButtons
                                key={r.personId}
                                activityId={entry.activityId}
                                personId={r.personId}
                                status={r.status}
                                deadlinePassed={deadlinePassed}
                                {...(several && who ? { label: personLabel(who) } : {})}
                                rides={
                                  carpool && r.status !== "attending"
                                    ? carsFor(carpool, r.personId, "out").map((o) => ({
                                        offerId: o.id,
                                        label: rideText(carpool, o, entry.club.timeZone),
                                      }))
                                    : []
                                }
                              />
                              {r.status !== "not_attending" ? (
                                <RideChoices
                                  activityId={entry.activityId}
                                  personId={r.personId}
                                  carpool={carpool}
                                  timeZone={entry.club.timeZone}
                                  attending={r.status === "attending"}
                                />
                              ) : null}
                            </View>
                          );
                        })
                    : null}
                  {!cancelled ? (
                    <CarpoolQuickButton
                      activityId={entry.activityId}
                      summary={carpools.get(entry.activityId)}
                      settings={carpoolDefaults}
                      returnPlace={entry.place}
                    />
                  ) : null}
                  {!cancelled &&
                  entry.responseMode === "requested" &&
                  (entry.responses ?? []).some((r) => r.canRespond && r.status === null) ? (
                    <RoleBadge tone="accent" label={t("responses.answerNeeded")} />
                  ) : null}
                </Row>
              );
            })}
          </Section>
        ))
      )}
      {/* Not in the header, which is full. */}
      <HelpLink page="answer-activity" />
    </Screen>
  );
}
