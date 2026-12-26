// SPDX-License-Identifier: AGPL-3.0-only
// An activity (P1.4): when and where first (a map link opens the system's
// map), then the answers, then together what those who lead it do with it
// (P3.34 part C), and after that notes, car pool and leaders. Answers (P1.5): how many
// are coming and my family's answers with the buttons (through the offline
// outbox); leaders open the attendance screen. Offline, before the details
// were ever loaded, the schedule's cached entry is shown. Car pools (P2.5): the cars there and home when the
// group travels on its own. Those who manage it change, cancel and restore
// it (P2.7g; online only).

import { activityKindName, describeRecurrence, enumKey } from "@laganda/i18n";
import { NOTICE_HORIZON_DAYS, personLabel } from "@laganda/shared";
import { useQueryClient } from "@tanstack/react-query";
import { router, Stack } from "expo-router";
import { useState } from "react";
import { Linking, View } from "react-native";
import { useFormatter, useLocale, useTranslations } from "use-intl";

import { documentsMatch } from "../../../api/matches.ts";
import {
  type SchedulePage,
  useActivity,
  useActivityDuties,
  useCancelActivity,
  useCancellation,
  useCarpool,
  useMyGroups,
  useMyPermissions,
  useResponseList,
  useResponseSummary,
} from "../../../api/queries.ts";
import { CallUpToggles, RevokedCallUps } from "../../../components/call-up.tsx";
import { CarpoolSection } from "../../../components/carpool.tsx";
import { DataAge } from "../../../components/data-age.tsx";
import { DutyShifts } from "../../../components/duties.tsx";
import { ErrorView } from "../../../components/error-view.tsx";
import { FormError, formErrorsOf, useOnline } from "../../../components/form.tsx";
import { HelpButton } from "../../../components/help.tsx";
import { NoticeDocuments } from "../../../components/notice-documents.tsx";
import { PersonName } from "../../../components/person-name.tsx";
import { useDetailLines } from "../../../components/profile-details.tsx";
import { useProtectScreen } from "../../../components/protect-screen.ts";
import { ActivityProgramme } from "../../../components/repertoire.tsx";
import { ResponseButtons, ResponseNote, useAnswer } from "../../../components/response-buttons.tsx";
import { RoleBadge } from "../../../components/role-badge.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import { TextInput } from "../../../components/text.tsx";
import { ActivityPlan } from "../../../components/training-plan.tsx";
import {
  Body,
  Button,
  Heading,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import { WriteToLeaders } from "../../../components/write-to-leaders.tsx";
import { useSession } from "../../../state/session.tsx";
import { useTheme } from "../../../theme.ts";
import NotFound from "../../+not-found.tsx";

export default function ActivityScreen() {
  const activityId = useIdParam("activityId");
  if (!activityId) return <NotFound />;
  return <Activity activityId={activityId} />;
}

/** The schedule's cached entry for this activity, if any. */
function useCachedEntry(activityId: string) {
  const client = useQueryClient();
  const { personId, viewingAs } = useSession();
  const page = client.getQueryData<SchedulePage>(["schedule", personId, viewingAs ?? "self"]);
  return page?.items.find((i) => i.activityId === activityId) ?? null;
}

function Activity({ activityId }: { activityId: string }) {
  const t = useTranslations();
  const theme = useTheme();
  const format = useFormatter();
  const locale = useLocale();
  const activity = useActivity(activityId);
  const detailLines = useDetailLines();
  const phoneOnline = useOnline();
  const answers = useResponseSummary(activityId);
  const myGroups = useMyGroups();
  const cached = useCachedEntry(activityId);
  // Also without a transport mode: the first offer starts the car pool (P2.7b).
  const carpool = useCarpool(
    activityId,
    activity.data !== undefined && activity.data.transportMode !== "shared",
  );
  const duties = useActivityDuties(activityId);
  useProtectScreen(
    (activity.data?.leaders ?? []).some((p) => p.protected),
    `activity-${activityId}`,
  );

  const a = activity.data;
  // Leaders of one of its groups (or those who manage it) take attendance.
  const its = a?.groups ?? cached?.groups ?? [];
  const leads =
    a?.canManage === true ||
    (myGroups.data?.groups ?? []).some(
      (g) =>
        its.some((x) => x.id === g.group.id) &&
        g.functions.some((f) => f !== "member" && f !== "physio"),
    );
  // Before the early returns below: an activity opened without a cached entry
  // (just created, or from a notification) renders those first.
  const permissions = useMyPermissions(
    (a?.kind ?? cached?.kind) === "match" && leads ? (a?.clubId ?? cached?.club.id ?? "") : "",
  );
  const programmeLink = a?.programmeId
    ? `/programmes/${a.clubId}/${a.programmeId}?day=${new Intl.DateTimeFormat("sv-SE", {
        timeZone: a.timeZone,
      }).format(new Date(a.startsAt))}`
    : null;
  if (!a && !cached) {
    if (activity.isError)
      return (
        <Screen>
          <ErrorView error={activity.error} onRetry={() => void activity.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }

  const zone = a?.timeZone ?? cached!.club.timeZone;
  const title = a?.title ?? cached!.title;
  const kind = a?.kind ?? cached!.kind;
  const status = a?.status ?? cached!.status;
  const reason = a?.cancelledReason ?? cached?.cancelledReason ?? null;
  const startsAt = new Date(a?.startsAt ?? cached!.startsAt);
  const endsAt = new Date(a?.endsAt ?? cached!.endsAt);
  const meetAt = a?.meetAt ?? cached?.meetAt ?? null;
  const place = a ? (a.location?.name ?? a.locationText) : cached!.place;
  const groups = a?.groups ?? cached!.groups;
  const cancelled = status === "cancelled";
  const rulesOf = a?.tools?.includes("rules") ? a.groups[0]?.id : undefined;
  const documents = documentsMatch(permissions.data, {
    kind,
    status,
    groups,
    tools: a?.tools,
  });
  const plan = a?.canPlan ? <ActivityPlan activity={a} /> : null;
  const when =
    (a?.allDay ?? cached?.allDay)
      ? format.dateTime(startsAt, { dateStyle: "full", timeZone: zone })
      : `${format.dateTime(startsAt, { dateStyle: "full", timeStyle: "short", timeZone: zone })}–${format.dateTime(endsAt, { timeStyle: "short", timeZone: zone })}`;
  const details = detailLines(a?.fields ?? []);
  const address = a?.location
    ? [a.location.street, [a.location.postalCode, a.location.city].filter(Boolean).join(" ")]
        .filter(Boolean)
        .join(", ")
    : null;

  return (
    <Screen
      refreshing={activity.isRefetching}
      onRefresh={() => void activity.refetch()}
      testID="activity-screen"
    >
      <Stack.Screen options={{ title, headerRight: () => <HelpButton page="answer-activity" /> }} />
      {a ? <DataAge updatedAt={activity.dataUpdatedAt} /> : null}
      <Body
        style={{
          fontSize: theme.type.title,
          fontWeight: "700",
          textDecorationLine: cancelled ? "line-through" : "none",
        }}
      >
        {title}
      </Body>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(1) }}>
        <RoleBadge label={activityKindName(t, a ?? cached!)} />
        {cancelled ? <RoleBadge tone="accent" label={t("activities.cancelled")} /> : null}
      </View>
      {cancelled ? (
        <Body>
          {reason
            ? t("activities.cancelledBecause", { reason })
            : t("activities.cancelledNoReason")}
        </Body>
      ) : null}
      {/* First of all (P3.34 A2), without headings that would push the place down. */}
      <Section testID="activity-when">
        <Row last={!place}>
          <Muted>{t("activities.when")}</Muted>
          <Body style={{ fontWeight: "600" }}>{when}</Body>
          {meetAt || a?.meetPlace ? (
            <Muted>
              {`${t("activities.meet")}: ${[
                meetAt
                  ? format.dateTime(new Date(meetAt), { timeStyle: "short", timeZone: zone })
                  : null,
                a?.meetPlace,
              ]
                .filter(Boolean)
                .join(", ")}`}
            </Muted>
          ) : null}
          {a?.recurrence ? (
            <Muted testID="activity-recurrence">
              {describeRecurrence(
                (key, values) => t(key as never, values as never),
                locale,
                a.recurrence,
                (date) =>
                  format.dateTime(new Date(`${date}T12:00:00Z`), {
                    dateStyle: "long",
                    timeZone: "UTC",
                  }),
              )}
            </Muted>
          ) : null}
        </Row>
        {place ? (
          <Row last testID="activity-place">
            <Muted>{t("activities.where")}</Muted>
            <Body style={{ fontWeight: "600" }}>{place}</Body>
            {address ? <Muted>{address}</Muted> : null}
            {a?.location?.directions ? <Body>{a.location.directions}</Body> : null}
            {a?.location?.mapUrl ? (
              <Button
                kind="secondary"
                label={t("activities.map")}
                onPress={() => void Linking.openURL(a.location!.mapUrl!)}
                testID="activity-map"
              />
            ) : null}
          </Row>
        ) : null}
      </Section>
      {/* My or my wards' call-up taken back (P2.10), also from the cached schedule offline. */}
      <RevokedCallUps revocations={a?.revocations ?? cached?.revocations ?? []} timeZone={zone} />

      {answers.data && answers.data.responseMode !== "none" ? (
        <Section title={t("responses.title")}>
          <Row last={answers.data.mine.length === 0}>
            {a?.inviteesOnly ? <Muted>{t("invitees.onlyInvited")}</Muted> : null}
            <Body>
              {t("responses.counts", {
                attending: answers.data.counts.attending,
                notAttending: answers.data.counts.notAttending,
                notAnswered: answers.data.counts.notAnswered,
                roster: answers.data.counts.roster,
              })}
            </Body>
            {answers.data.counts.leaders && answers.data.counts.leaders.roster > 0 ? (
              // Leaders answer too, counted apart (P2.7b).
              <Muted>{t("responses.leaderCounts", answers.data.counts.leaders)}</Muted>
            ) : null}
            {/* The answers per part of the group (P3.23). */}
            {(answers.data.parts ?? []).map((part) => (
              <Muted key={part.id} testID={`response-part-${part.id}`}>
                {`${part.name}: ${t("profiles.parts.answers", {
                  attending: part.attending,
                  notAttending: part.notAttending,
                  notAnswered: part.notAnswered,
                })}`}
              </Muted>
            ))}
            {answers.data.open && answers.data.deadlinePassed ? (
              <Muted>{t("responses.deadlinePassed")}</Muted>
            ) : null}
          </Row>
          {answers.data.mine.map((r, index) => (
            <Row key={r.person.id} last={index === answers.data.mine.length - 1}>
              <PersonName avatar="xs" person={r.person} />
              {r.canRespond && !cancelled ? (
                <View>
                  <ResponseButtons
                    activityId={activityId}
                    personId={r.person.id}
                    status={r.status}
                    deadlinePassed={answers.data.deadlinePassed}
                  />
                  <ResponseNote
                    activityId={activityId}
                    personId={r.person.id}
                    status={r.status}
                    note={r.note}
                  />
                </View>
              ) : r.status ? (
                <RoleBadge label={t(enumKey("responseStatus", r.status))} />
              ) : null}
            </Row>
          ))}
        </Section>
      ) : null}
      {leads || documents ? (
        <View style={{ gap: theme.space(3) }} testID="activity-tools">
          <Heading level={2}>{t("mobile.easier.manageActivity")}</Heading>
          {leads ? (
            <Button
              label={t("mobile.takeAttendance")}
              onPress={() => router.push(`/attendance/${activityId}`)}
              testID="take-attendance"
            />
          ) : null}
          {documents ? (
            <Button
              kind="secondary"
              label={t("matches.open")}
              onPress={() => router.push(`/match/${activityId}`)}
              testID="open-match"
            />
          ) : null}
          {a?.canManage ? <ManageActivity activityId={activityId} cancelled={cancelled} /> : null}
          {plan}
          {leads && !cancelled ? <LeaderAnswers activityId={activityId} /> : null}
          {a?.canManage && !cancelled ? <CallUpToggles activityId={activityId} /> : null}
        </View>
      ) : (
        plan
      )}
      {rulesOf ? (
        <Button
          kind="secondary"
          label={t("profiles.toolNames.rules")}
          onPress={() => router.push(`/match-rules/${rulesOf}`)}
          testID="open-rules"
        />
      ) : null}

      <ActivityProgramme
        activityId={activityId}
        clubId={a?.clubId}
        offered={(a?.tools ?? []).includes("repertoire")}
        canManage={a?.canManage === true && !cancelled}
      />

      {a?.opponent || a?.competition ? (
        <Section title={t("activities.opponent")}>
          <Row last>
            {a.opponent ? (
              <Body>
                {a.opponent}
                {a.homeAway ? ` (${t(enumKey("homeAway", a.homeAway))})` : ""}
              </Body>
            ) : null}
            {a.competition ? <Muted>{a.competition}</Muted> : null}
          </Row>
        </Section>
      ) : null}

      {details.length > 0 ? (
        <Section title={t("profiles.group.activityDetails")} testID="activity-details">
          {details.map((d, index) => (
            <Row key={d.key} last={index === details.length - 1}>
              <Muted>{d.label}</Muted>
              <Body>{d.text}</Body>
            </Row>
          ))}
        </Section>
      ) : null}

      {a?.notes || a?.leaderNotes ? (
        <Section title={t("activities.notes")}>
          {a.notes ? (
            <Row last={!a.leaderNotes}>
              <Body>{a.notes}</Body>
            </Row>
          ) : null}
          {a.leaderNotes ? (
            <Row last>
              <Muted>{t("activities.leaderNotes")}</Muted>
              <Body>{a.leaderNotes}</Body>
            </Row>
          ) : null}
        </Section>
      ) : null}

      {carpool.data ? (
        <CarpoolSection
          activityId={activityId}
          carpool={carpool.data}
          timeZone={zone}
          open={!cancelled && startsAt.getTime() > Date.now()}
          startsAt={startsAt.toISOString()}
          returnTrip={{
            place: a?.location?.name ?? a?.locationText ?? null,
            at: a?.endsAt ?? null,
          }}
        />
      ) : a?.transportMode === "shared" ? (
        <Section title={t("carpool.title")}>
          <Row last>
            <Body>{t("carpool.shared")}</Body>
          </Row>
        </Section>
      ) : null}

      {/* A cup's or a camp's activity (P2.9): its programme, on this day. */}
      {programmeLink ? (
        <Section title={t("programmes.title")}>
          <Row
            last
            onPress={() => router.push(programmeLink)}
            accessibilityLabel={t("programmes.openProgramme")}
            testID="activity-programme"
          >
            <Body style={{ fontWeight: "600" }}>{t("programmes.openProgramme")}</Body>
          </Row>
        </Section>
      ) : null}

      {/* Volunteer duties (P2.6): the activity's shifts and signing up. */}
      {duties.data ? <DutyShifts title={t("duties.title")} shifts={duties.data.items} /> : null}

      <NoticeDocuments kind="activities" noticeId={activityId} />

      <Section
        title={t("activities.leaders")}
        collapsible
        storageKey="activity.leaders"
        {...(a ? { summary: String(a.leaders.length) } : {})}
        testID="activity-leaders"
      >
        {a ? (
          a.leaders.length === 0 ? (
            <Row last>
              <Muted>{t("activities.noLeaders")}</Muted>
            </Row>
          ) : (
            a.leaders.map((person, index) => (
              <Row key={person.id} last={index === a.leaders.length - 1}>
                <PersonName
                  avatar="xs"
                  person={person}
                  href={`/people/${person.id}?clubId=${a.clubId}`}
                />
              </Row>
            ))
          )
        ) : (
          <Row last>
            <Muted>{phoneOnline ? t("mobile.serverUnreachableLoad") : t("mobile.offline")}</Muted>
          </Row>
        )}
      </Section>
      {a
        ? groups.map((g) => (
            <WriteToLeaders
              key={g.id}
              clubId={a.clubId}
              groupId={g.id}
              groupName={groups.length > 1 ? g.name : undefined}
            />
          ))
        : null}
      <Muted>{groups.map((g) => g.name).join(", ")}</Muted>
    </Screen>
  );
}

/**
 * The leaders' list (P1.6b): each participant with their answer, which
 * leaders may set, also with a swipe (P3.1); the counts next to the title.
 */
function LeaderAnswers({ activityId }: { activityId: string }) {
  const t = useTranslations();
  const list = useResponseList(activityId, true);
  const answer = useAnswer();
  const [answered, setAnswered] = useState<Record<string, "attending" | "not_attending">>({});
  const items = list.data?.items ?? [];
  if (items.length === 0) return null;
  const statusOf = (r: (typeof items)[number]) => answered[r.person.id] ?? r.status;
  const set = (personId: string, status: "attending" | "not_attending") => {
    setAnswered({ ...answered, [personId]: status });
    answer(activityId, personId, status);
  };
  return (
    <Section
      title={t("responses.leadersList")}
      collapsible
      initiallyCollapsed
      summary={t("responses.summary", {
        coming: items.filter((r) => statusOf(r) === "attending").length,
        notComing: items.filter((r) => statusOf(r) === "not_attending").length,
        open: items.filter((r) => !statusOf(r)).length,
      })}
      testID="leader-answers"
    >
      {items.map((r, index) => (
        <Row
          key={r.person.id}
          last={index === items.length - 1}
          actionsTitle={personLabel(r.person)}
          actions={[
            {
              key: "attending",
              label: t("responses.coming"),
              onAction: () => set(r.person.id, "attending"),
            },
            {
              key: "not_attending",
              label: t("responses.notComing"),
              onAction: () => set(r.person.id, "not_attending"),
            },
          ]}
          testID={`leader-answer-${r.person.id}`}
        >
          <PersonName avatar="xs" person={r.person} />
          {r.note ? <Muted>{r.note}</Muted> : null}
          <ResponseButtons
            activityId={activityId}
            personId={r.person.id}
            status={statusOf(r)}
            deadlinePassed={false}
            onAnswer={(status) => setAnswered({ ...answered, [r.person.id]: status })}
          />
        </Row>
      ))}
    </Section>
  );
}

/** Change, cancel with a reason, restore (P2.7g): needs a connection. */
function ManageActivity({ activityId, cancelled }: { activityId: string; cancelled: boolean }) {
  const t = useTranslations();
  const theme = useTheme();
  const online = useOnline();
  const change = useCancelActivity(activityId);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  // How many are told, before it is done; a server without the answer: nothing is said.
  const { data: told } = useCancellation(activityId, cancelling && !cancelled && online);
  return (
    <View style={{ gap: theme.space(2) }} testID="manage-activity">
      {online ? null : <Muted>{t("mobile.needsConnection")}</Muted>}
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) }}>
        {cancelled ? null : (
          <Button
            kind="secondary"
            label={t("activities.edit")}
            disabled={!online}
            onPress={() => router.push(`/activities/edit/${activityId}`)}
            testID="activity-edit"
          />
        )}
        {cancelled ? (
          <Button
            kind="secondary"
            label={t("activities.restore")}
            disabled={!online}
            busy={change.isPending}
            onPress={() => change.mutate({ cancel: false })}
            testID="activity-restore"
          />
        ) : cancelling ? null : (
          <Button
            kind="danger"
            label={t("activities.cancel")}
            disabled={!online}
            onPress={() => setCancelling(true)}
            testID="activity-cancel"
          />
        )}
      </View>
      {cancelling && !cancelled ? (
        <View style={{ gap: theme.space(2) }}>
          {told ? (
            <Body testID="activity-cancel-told">
              {told.untold === "started"
                ? t("activities.cancelStarted")
                : told.untold === "far_ahead"
                  ? t("activities.cancelFarAhead", { days: NOTICE_HORIZON_DAYS })
                  : t("activities.cancelTold", { count: told.recipients })}
            </Body>
          ) : null}
          <TextInput
            value={reason}
            onChangeText={setReason}
            placeholder={t("activities.cancelReason")}
            accessibilityLabel={t("activities.cancelReason")}
            placeholderTextColor={theme.colors.muted}
            maxLength={300}
            testID="activity-cancel-reason"
            style={{
              borderWidth: 1,
              borderColor: theme.colors.border,
              borderRadius: 8,
              padding: theme.space(3),
              color: theme.colors.fg,
            }}
          />
          <Button
            kind="danger"
            label={t("activities.cancel")}
            disabled={!online}
            busy={change.isPending}
            onPress={() =>
              change.mutate({ cancel: true, reason }, { onSuccess: () => setCancelling(false) })
            }
            testID="activity-cancel-confirm"
          />
          <Button
            kind="secondary"
            label={t("activities.cancelKeep")}
            onPress={() => setCancelling(false)}
            testID="activity-cancel-keep"
          />
        </View>
      ) : null}
      <FormError errors={formErrorsOf(change.error)} />
    </View>
  );
}
