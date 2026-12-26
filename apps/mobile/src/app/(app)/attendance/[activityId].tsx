// SPDX-License-Identifier: AGPL-3.0-only
// Taking attendance in the hall (P1.5): the roster and the leaders with
// large present / absent / excused buttons. Each tap is on the phone at once
// and is sent a few seconds later, or when the leader leaves (P3.34 part A,
// attendance-outbox.ts); the bar at the bottom, always in view, says which.
// An answer is shown and never becomes a mark by itself: one button marks
// everyone who answered yes and has no mark. Corrections after the lock are
// collected here and sent with their reason. The sheet itself comes from
// the persisted cache when there is no coverage. Guests (P2.7g): a member of
// my other groups in the club, found as one types, marked like the others.
// Screenshots are blocked while protected people are shown. Compact (P3.1):
// one line per person with short labels, the sections' counts next to their
// titles, a swipe right for "Här" and left for "Borta". Under the list, where
// the club tells parents, "Klar" (attendance-done.tsx).

import { enumKey } from "@laganda/i18n";
import { personLabel, type PersonSummary } from "@laganda/shared";
import { useQueryClient } from "@tanstack/react-query";
import { Stack, useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTranslations } from "use-intl";

import { useAttendanceMarks } from "../../../api/attendance-outbox.ts";
import {
  dismissOutboxFailures,
  type OutboxFailure,
  useOutbox,
  useOutboxFailures,
} from "../../../api/outbox.ts";
import {
  type Attendance,
  useActivity,
  useAttendance,
  useGroupsMembers,
  useMyGroups,
} from "../../../api/queries.ts";
import { serverNow } from "../../../api/server-clock.ts";
import { AttendanceDonePart } from "../../../components/attendance-done.tsx";
import { isLeaderFunction, sheetAccess } from "../../../components/attendance-logic.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { useOnline } from "../../../components/form.tsx";
import { HelpButton } from "../../../components/help.tsx";
import { PersonName } from "../../../components/person-name.tsx";
import { useProtectScreen } from "../../../components/protect-screen.ts";
import { useIdParam } from "../../../components/route-id.ts";
import { Text, TextInput } from "../../../components/text.tsx";
import {
  Banner,
  Body,
  Button,
  LinkButton,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import { useSession } from "../../../state/session.tsx";
import { useTheme } from "../../../theme.ts";
import NotFound from "../../+not-found.tsx";

const STATUSES = ["present", "absent", "excused"] as const;
type Status = (typeof STATUSES)[number];
type Mark = Attendance["participants"][number];

export default function AttendanceScreen() {
  const activityId = useIdParam("activityId");
  if (!activityId) return <NotFound />;
  return <Sheet activityId={activityId} />;
}

function Sheet({ activityId }: { activityId: string }) {
  const t = useTranslations();
  const theme = useTheme();
  const client = useQueryClient();
  const { personId, viewingAs } = useSession();
  const sheet = useAttendance(activityId);
  const sendCorrection = useOutbox();
  const { unsent, stale, add, flush, dismissStale } = useAttendanceMarks(activityId);
  const refused = useOutboxFailures().data.filter(refusedFor(activityId));
  /** Corrections after the lock, until they are sent with their reason. */
  const [corrections, setCorrections] = useState<Record<string, Status>>({});
  const [reason, setReason] = useState("");
  /** Guests added on this phone (shown until the sheet lists them). */
  const [guests, setGuests] = useState<PersonSummary[]>([]);
  const { data: stored } = sheet;
  // By the clock, not as it was when the sheet was fetched (P3.34).
  const data = stored && { ...stored, ...sheetAccess(stored, serverNow()) };
  const opensAt = data && !data.open ? data.opensAt : null;
  const [ticks, setTicks] = useState(0);
  // It opens while one looks at it; marks the server would not have before are sent.
  useEffect(() => {
    if (opensAt === null) return;
    // setTimeout takes no more than 24 days.
    const ms = Math.min(Math.max(opensAt - serverNow(), 0) + 1000, 86_400_000);
    const timer = setTimeout(() => {
      setTicks((n) => n + 1);
      if (serverNow() >= opensAt) flush();
    }, ms);
    return () => clearTimeout(timer);
  }, [opensAt, flush, ticks]);
  useProtectScreen(data?.hasProtected === true, `attendance-${activityId}`);
  // Leaving the screen, in any way: what waits is sent at once.
  useFocusEffect(useCallback(() => flush, [flush]));

  if (!data) {
    if (sheet.isError)
      return (
        <Screen>
          <ErrorView error={sheet.error} onRetry={() => void sheet.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }

  const editable = data.canRecord || data.canCorrect;
  const onSheet = new Set([...data.participants, ...data.leaders].map((m) => m.person.id));
  const newGuests: Mark[] = guests.filter((p) => !onSheet.has(p.id)).map(guestMark);
  const everyone = [...data.participants, ...data.leaders, ...newGuests];
  /** What this phone knows: what is not sent yet goes before the sheet. */
  const statusOf = (m: Mark): Status | null =>
    corrections[m.person.id] ?? unsent[m.person.id] ?? m.status;
  const mark = (m: Mark, status: Status) => {
    if (statusOf(m) === status) return;
    if (data.canCorrect) setCorrections((old) => ({ ...old, [m.person.id]: status }));
    else add([{ personId: m.person.id, status, role: m.role }]);
  };
  const saidYes = everyone.filter((m) => m.suggested === "present");
  const toMark = saidYes.filter((m) => statusOf(m) === null);
  const addGuest = (person: PersonSummary) => {
    setGuests((old) => [...old, person]);
    if (data.canCorrect) setCorrections((old) => ({ ...old, [person.id]: "present" }));
    else add([{ personId: person.id, status: "present", role: "participant" }]);
    // On the cached sheet too: also there after a restart without coverage.
    client.setQueryData<Attendance>(
      ["attendance", activityId, personId, viewingAs ?? "self"],
      (old) => (old ? { ...old, participants: [...old.participants, guestMark(person)] } : old),
    );
  };
  const correct = () => {
    const marks = everyone.flatMap((m) => {
      const status = corrections[m.person.id];
      return status ? [{ personId: m.person.id, status, role: m.role }] : [];
    });
    sendCorrection({ kind: "attendance", activityId, marks, correctedReason: reason.trim() });
    setCorrections({});
    setReason("");
  };

  // By part of the group where it is divided (P3.23); those in none last.
  const parts = data.parts ?? [];
  const divided = [
    ...parts.map((p) => ({ ...p, marks: data.participants.filter((m) => m.partId === p.id) })),
    {
      id: "none",
      name: parts.length > 0 ? t("profiles.parts.others") : null,
      marks: data.participants.filter((m) => !parts.some((p) => p.id === m.partId)),
    },
  ].filter((p) => p.marks.length > 0);

  const compact = theme.density === "compact";
  const summary = (list: readonly Mark[]) => {
    const count = (status: Status) => list.filter((m) => statusOf(m) === status).length;
    return t("attendance.markSummary", {
      present: count("present"),
      absent: count("absent"),
      open: list.filter((m) => statusOf(m) === null).length,
    });
  };
  const row = (m: Mark, index: number, list: readonly Mark[]) => {
    const current = statusOf(m);
    const name = personLabel(m.person);
    const state = current
      ? t(enumKey("attendanceStatus", current))
      : t("attendanceMarks.notMarked");
    // The answer stays when a mark is made: a row that shrank would move the next tap.
    const note =
      stale.includes(m.person.id) && !unsent[m.person.id]
        ? t("attendanceMarks.newer")
        : m.suggested
          ? t("attendanceMarks.answered", {
              answer: t(
                m.suggested === "present"
                  ? "responseStatus.attending"
                  : "responseStatus.not_attending",
              ),
            })
          : null;
    return (
      <Row
        key={m.person.id}
        last={index === list.length - 1}
        accessibilityLabel={[name, state, note].filter(Boolean).join(", ")}
        testID={`attendance-${m.person.id}`}
        {...(editable
          ? {
              actionsTitle: name,
              actions: [
                {
                  key: "present",
                  label: t("attendanceShort.present"),
                  onAction: () => mark(m, "present"),
                },
                {
                  key: "absent",
                  label: t("attendanceShort.absent"),
                  onAction: () => mark(m, "absent"),
                },
              ],
            }
          : {})}
      >
        <View
          style={{
            flexDirection: compact ? "row" : "column",
            flexWrap: "wrap",
            alignItems: compact ? "center" : "stretch",
            gap: theme.space(2),
          }}
        >
          <View style={compact ? { flexGrow: 1, flexShrink: 1, minWidth: 120 } : undefined}>
            <PersonName avatar="xs" person={m.person} />
            {note ? <Muted testID={`attendance-note-${m.person.id}`}>{note}</Muted> : null}
          </View>
          <View
            style={{ flexDirection: "row", gap: theme.space(compact ? 1 : 2), flexWrap: "wrap" }}
          >
            {STATUSES.map((status) => {
              const selected = current === status;
              return (
                <Pressable
                  key={status}
                  disabled={!editable}
                  onPress={() => mark(m, status)}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected, selected, disabled: !editable }}
                  accessibilityLabel={`${name}: ${t(enumKey("attendanceStatus", status))}`}
                  testID={`mark-${status}-${m.person.id}`}
                  style={{
                    minHeight: compact ? theme.touch : 48,
                    minWidth: compact ? 56 : 96,
                    paddingHorizontal: compact ? theme.space(2) : 0,
                    alignItems: "center",
                    justifyContent: "center",
                    borderRadius: compact ? 16 : 8,
                    borderWidth: 1,
                    borderColor: selected ? theme.colors.accent : theme.colors.border,
                    backgroundColor: selected ? theme.colors.accent : "transparent",
                    opacity: editable ? 1 : 0.6,
                  }}
                >
                  <Text
                    style={{
                      color: selected ? theme.colors.accentFg : theme.colors.fg,
                      fontSize: compact ? theme.type.small : theme.type.body,
                      fontWeight: "600",
                    }}
                  >
                    {compact
                      ? t(`attendanceShort.${status}`)
                      : t(enumKey("attendanceStatus", status))}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </Row>
    );
  };

  return (
    <View style={{ flex: 1 }}>
      <Screen
        refreshing={sheet.isRefetching}
        onRefresh={() => void sheet.refetch()}
        testID="attendance-screen"
      >
        <Stack.Screen
          options={{
            title: t("attendance.title"),
            headerRight: () => <HelpButton page="take-attendance" />,
          }}
        />
        {data.hasProtected ? <Muted>{t("attendance.protectedNotice")}</Muted> : null}
        {!data.open ? <Body>{t("attendance.notOpen")}</Body> : null}
        {data.locked ? <Body>{t("attendance.locked")}</Body> : null}
        {data.hints.map((h) => (
          <Muted key={h.code}>{t(enumKey("grantHints.lok", h.code))}</Muted>
        ))}
        {data.canRecord && saidYes.length > 0 ? (
          <Button
            kind="secondary"
            label={
              toMark.length > 0 ? t("attendanceMarks.allYes") : t("attendanceMarks.allYesDone")
            }
            disabled={toMark.length === 0}
            onPress={() =>
              add(toMark.map((m) => ({ personId: m.person.id, status: "present", role: m.role })))
            }
            testID="mark-all-yes"
          />
        ) : null}
        <Section
          title={t("attendance.participants")}
          collapsible
          summary={summary(data.participants)}
          testID="attendance-participants"
        >
          {divided.map((part) => (
            <View key={part.id} testID={`attendance-part-${part.id}`}>
              {part.name ? (
                <Body style={{ fontWeight: "600", paddingTop: theme.space(3) }}>
                  {`${part.name} · ${summary(part.marks)}`}
                </Body>
              ) : null}
              {part.marks.map(row)}
            </View>
          ))}
        </Section>
        <Section
          title={t("attendance.leaders")}
          collapsible
          storageKey="attendance.leaders"
          summary={summary(data.leaders)}
          testID="attendance-leaders"
        >
          {data.leaders.map(row)}
        </Section>
        {newGuests.length > 0 ? (
          <Section title={t("attendance.guests")} summary={summary(newGuests)} collapsible>
            {newGuests.map(row)}
          </Section>
        ) : null}
        {editable ? (
          <GuestPicker
            activityId={activityId}
            exclude={new Set([...onSheet, ...guests.map((g) => g.id)])}
            onAdd={addGuest}
          />
        ) : null}
        {data.canCorrect ? (
          <TextInput
            value={reason}
            onChangeText={setReason}
            placeholder={t("attendance.correctionReason")}
            accessibilityLabel={t("attendance.correctionReason")}
            placeholderTextColor={theme.colors.muted}
            maxLength={300}
            testID="correction-reason"
            style={{
              minHeight: theme.touch,
              borderWidth: 1,
              borderColor: theme.colors.border,
              borderRadius: 8,
              padding: theme.space(3),
              color: theme.colors.fg,
            }}
          />
        ) : null}
        {data.canCorrect ? (
          <Button
            label={t("attendance.correct")}
            onPress={correct}
            disabled={reason.trim() === "" || Object.keys(corrections).length === 0}
            testID="attendance-correct"
          />
        ) : null}
        {data.canRecord ? (
          <AttendanceDonePart
            activityId={activityId}
            sheet={data}
            unmarked={everyone.filter((m) => statusOf(m) === null).length}
            unsent={Object.keys(unsent).length > 0}
            refused={refused.length > 0}
          />
        ) : null}
      </Screen>
      <StateBar
        activityId={activityId}
        waiting={Object.keys(unsent).length > 0}
        recorded={everyone.some((m) => m.status !== null)}
        editable={editable}
        early={!data.open}
        stale={stale.length}
        refused={refused}
        onStaleSeen={dismissStale}
      />
    </View>
  );
}

const refusedFor = (activityId: string) => (f: OutboxFailure) =>
  f.kind === "attendance" && f.activityId === activityId;

/** A guest as a row before the sheet has them. */
const guestMark = (person: PersonSummary): Mark => ({
  // A shared PersonSummary may lack the picture; the API's type has it or null.
  person: { ...person, picture: person.picture ?? null },
  role: "participant",
  status: null,
  suggested: null,
  guest: true,
  recordedAt: null,
  correctedReason: null,
});

/**
 * Always in view, under the list so that nothing moves while one marks:
 * whether the marks are on the phone or sent, and what the server refused
 * or already had a newer mark for.
 */
function StateBar({
  activityId,
  waiting,
  recorded,
  editable,
  early,
  stale,
  refused,
  onStaleSeen,
}: {
  activityId: string;
  waiting: boolean;
  recorded: boolean;
  editable: boolean;
  /** Not open: marks made by a wrong clock, or before the activity was moved. */
  early: boolean;
  stale: number;
  refused: readonly OutboxFailure[];
  onStaleSeen: () => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const client = useQueryClient();
  const online = useOnline();
  const reasons = [...new Set(refused.map((f) => f.code))].map((code) => {
    const key = enumKey("joinErrors", code);
    return key === "common.other" ? t("joinErrors.failed") : t(key);
  });
  const [state, text] = waiting
    ? [
        "phone",
        early
          ? t("attendanceMarks.early")
          : online
            ? t("attendanceMarks.onPhone")
            : t("mobile.attendanceOffline"),
      ]
    : recorded
      ? ["sent", t("attendanceMarks.sent")]
      : ["none", online ? t("attendanceMarks.hint") : t("mobile.attendanceOffline")];
  return (
    <View
      style={{
        backgroundColor: theme.colors.surface,
        borderTopWidth: 1,
        borderTopColor: theme.colors.border,
        paddingBottom: insets.bottom,
      }}
    >
      {refused.length > 0 ? (
        <Banner
          tone="warning"
          testID="attendance-refused"
          action={
            <LinkButton
              label={t("mobile.outboxDismiss")}
              onPress={() => dismissOutboxFailures(client, refusedFor(activityId))}
              testID="attendance-refused-dismiss"
            />
          }
        >
          {t("attendanceMarks.refused", { reason: reasons.join(" ") })}
        </Banner>
      ) : null}
      {stale > 0 ? (
        <Banner
          testID="attendance-stale"
          action={
            <LinkButton
              label={t("mobile.outboxDismiss")}
              onPress={onStaleSeen}
              testID="attendance-stale-dismiss"
            />
          }
        >
          {t("attendance.stale", { count: stale })}
        </Banner>
      ) : null}
      {editable || waiting ? (
        <View
          accessible
          accessibilityLiveRegion="polite"
          style={{
            minHeight: theme.touch,
            justifyContent: "center",
            paddingHorizontal: theme.layout.screen,
          }}
          testID={`attendance-state-${state}`}
        >
          <Body>{text}</Body>
        </View>
      ) : null}
    </View>
  );
}

/**
 * "Lägg till gäst": members of my other groups in the club (and of the
 * activity's own groups when only some were called up), found as one types.
 */
function GuestPicker({
  activityId,
  exclude,
  onAdd,
}: {
  activityId: string;
  exclude: ReadonlySet<string>;
  onAdd: (person: PersonSummary) => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const activity = useActivity(activityId);
  const myGroups = useMyGroups();
  const a = activity.data;
  const groupIds =
    open && a
      ? (myGroups.data?.groups ?? [])
          .filter(
            (g) =>
              g.club.id === a.clubId &&
              g.functions.some(isLeaderFunction) &&
              (a.inviteesOnly || !a.groups.some((x) => x.id === g.group.id)),
          )
          .map((g) => g.group.id)
      : [];
  const rosters = useGroupsMembers(groupIds);
  if (!open) {
    return (
      <Button
        kind="secondary"
        label={t("mobile.addGuest")}
        onPress={() => setOpen(true)}
        testID="add-guest"
      />
    );
  }
  const people = new Map<string, PersonSummary>();
  for (const r of rosters) {
    for (const m of r.data ?? []) if (!exclude.has(m.person.id)) people.set(m.person.id, m.person);
  }
  const q = query.trim().toLowerCase();
  const matches = [...people.values()]
    .filter((p) => q.length > 0 && personLabel(p).toLowerCase().includes(q))
    .slice(0, 20);
  return (
    <Section title={t("mobile.addGuest")}>
      <View style={{ paddingVertical: theme.space(2), gap: theme.space(2) }}>
        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder={t("mobile.guestSearch")}
          accessibilityLabel={t("mobile.guestSearch")}
          placeholderTextColor={theme.colors.muted}
          autoFocus
          testID="guest-search"
          style={{
            borderWidth: 1,
            borderColor: theme.colors.border,
            borderRadius: 8,
            padding: theme.space(3),
            color: theme.colors.fg,
          }}
        />
        {rosters.some((r) => r.isPending) ? <Muted>{t("common.loading")}</Muted> : null}
        {q.length > 0 && matches.length === 0 && !rosters.some((r) => r.isPending) ? (
          <Muted>{t("mobile.guestNone")}</Muted>
        ) : null}
      </View>
      {matches.map((p, index) => (
        <Row
          key={p.id}
          onPress={() => {
            onAdd(p);
            setQuery("");
          }}
          last={index === matches.length - 1}
          testID={`guest-${p.id}`}
        >
          <PersonName avatar="xs" person={p} />
        </Row>
      ))}
    </Section>
  );
}
