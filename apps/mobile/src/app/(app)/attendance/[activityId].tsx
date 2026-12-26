// SPDX-License-Identifier: AGPL-3.0-only
// Taking attendance in the hall (P1.5): the roster and the leaders with
// large present / absent / excused buttons, prefilled from the answers. The
// marks go through the offline outbox: saved on the phone, sent in order
// when online (the newer mark wins on the server). The sheet itself comes
// from the persisted cache when there is no coverage. Guests (P2.7g): a
// member of my other groups in the club, found as one types, marked like
// the others. Screenshots are blocked while protected people are shown.
// Compact (P3.1): one line per person with short labels, the sections'
// counts next to their titles, a swipe right for "Här" and left for "Borta".

import { enumKey } from "@laganda/i18n";
import { personLabel, type PersonSummary } from "@laganda/shared";
import { useQueryClient } from "@tanstack/react-query";
import { Stack } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { useTranslations } from "use-intl";

import { useOutbox, usePendingWrites } from "../../../api/outbox.ts";
import {
  type Attendance,
  useActivity,
  useAttendance,
  useGroupsMembers,
  useMyGroups,
} from "../../../api/queries.ts";
import { isLeaderFunction } from "../../../components/attendance-logic.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { useOnline } from "../../../components/form.tsx";
import { OutboxBanner } from "../../../components/outbox-banner.tsx";
import { PersonName } from "../../../components/person-name.tsx";
import { useProtectScreen } from "../../../components/protect-screen.ts";
import { useIdParam } from "../../../components/route-id.ts";
import { Text, TextInput } from "../../../components/text.tsx";
import { Body, Button, Loading, Muted, Row, Screen, Section } from "../../../components/ui.tsx";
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
  const send = useOutbox();
  const online = useOnline();
  const waiting = usePendingWrites().filter(
    (w) => w.kind === "attendance" && w.activityId === activityId,
  ).length;
  const [marks, setMarks] = useState<Record<string, Status>>({});
  const [reason, setReason] = useState("");
  /** Guests added on this phone (shown until the sheet lists them). */
  const [guests, setGuests] = useState<PersonSummary[]>([]);
  const data = sheet.data;
  useProtectScreen(data?.hasProtected === true, `attendance-${activityId}`);

  // The sheet's marks (or the answers' suggestions) until the leader changes them.
  useEffect(() => {
    if (!data) return;
    setMarks((current) => {
      const next = { ...current };
      for (const m of [...data.participants, ...data.leaders]) {
        const initial = m.status ?? m.suggested;
        if (!(m.person.id in next) && initial) next[m.person.id] = initial;
      }
      return next;
    });
  }, [data]);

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
  const newGuests: Mark[] = guests
    .filter((p) => !onSheet.has(p.id))
    .map((person) => ({
      // A shared PersonSummary may lack the picture; the API's type has it or null.
      person: { ...person, picture: person.picture ?? null },
      role: "participant",
      status: null,
      suggested: null,
      guest: true,
      recordedAt: null,
      correctedReason: null,
    }));
  const everyone = [...data.participants, ...data.leaders, ...newGuests];
  const save = () => {
    const list = everyone.flatMap((m) => {
      const status = marks[m.person.id];
      return status ? [{ personId: m.person.id, status, role: m.role }] : [];
    });
    if (list.length === 0) return;
    send({
      kind: "attendance",
      activityId,
      marks: list,
      ...(data.canCorrect && reason.trim() ? { correctedReason: reason.trim() } : {}),
    });
    // The cached sheet shows the marks at once (also after a restart offline).
    client.setQueryData<Attendance>(
      ["attendance", activityId, personId, viewingAs ?? "self"],
      (old) =>
        old
          ? {
              ...old,
              participants: old.participants.map((m) => ({
                ...m,
                status: marks[m.person.id] ?? m.status,
              })),
              leaders: old.leaders.map((m) => ({ ...m, status: marks[m.person.id] ?? m.status })),
            }
          : old,
    );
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
  const mark = (personId: string, status: Status) =>
    setMarks((current) => ({ ...current, [personId]: status }));
  const summary = (list: readonly Mark[]) => {
    const count = (status: Status) => list.filter((m) => marks[m.person.id] === status).length;
    return t("attendance.markSummary", {
      present: count("present"),
      absent: count("absent"),
      open: list.filter((m) => !marks[m.person.id]).length,
    });
  };
  const row = (m: Mark, index: number, list: readonly Mark[]) => (
    <Row
      key={m.person.id}
      last={index === list.length - 1}
      testID={`attendance-${m.person.id}`}
      {...(editable
        ? {
            actionsTitle: personLabel(m.person),
            actions: [
              {
                key: "present",
                label: t("attendanceShort.present"),
                onAction: () => mark(m.person.id, "present"),
              },
              {
                key: "absent",
                label: t("attendanceShort.absent"),
                onAction: () => mark(m.person.id, "absent"),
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
        </View>
        <View style={{ flexDirection: "row", gap: theme.space(compact ? 1 : 2), flexWrap: "wrap" }}>
          {STATUSES.map((status) => {
            const selected = marks[m.person.id] === status;
            return (
              <Pressable
                key={status}
                disabled={!editable}
                onPress={() => mark(m.person.id, status)}
                accessibilityRole="radio"
                accessibilityState={{ selected, disabled: !editable }}
                accessibilityLabel={t(enumKey("attendanceStatus", status))}
                testID={`mark-${status}-${m.person.id}`}
                hitSlop={compact ? { top: 6, bottom: 6 } : undefined}
                style={{
                  minHeight: compact ? theme.touch - 12 : 48,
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

  return (
    <Screen
      refreshing={sheet.isRefetching}
      onRefresh={() => void sheet.refetch()}
      testID="attendance-screen"
    >
      <Stack.Screen options={{ title: t("attendance.title") }} />
      <OutboxBanner />
      {!online ? <Muted>{t("mobile.attendanceOffline")}</Muted> : null}
      {data.hasProtected ? <Muted>{t("attendance.protectedNotice")}</Muted> : null}
      {!data.open ? <Body>{t("attendance.notOpen")}</Body> : null}
      {data.locked ? <Body>{t("attendance.locked")}</Body> : null}
      {data.hints.map((h) => (
        <Muted key={h.code}>{t(enumKey("grantHints.lok", h.code))}</Muted>
      ))}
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
          onAdd={(person) => {
            setGuests((old) => [...old, person]);
            setMarks((old) => ({ ...old, [person.id]: "present" }));
          }}
        />
      ) : null}
      {data.canCorrect ? (
        <TextInput
          value={reason}
          onChangeText={setReason}
          placeholder={t("attendance.correctionReason")}
          maxLength={300}
          testID="correction-reason"
          style={{
            borderWidth: 1,
            borderColor: theme.colors.border,
            borderRadius: 8,
            padding: theme.space(3),
            color: theme.colors.fg,
          }}
        />
      ) : null}
      {editable ? (
        <Button
          label={data.canCorrect ? t("attendance.correct") : t("attendance.save")}
          onPress={save}
          disabled={data.canCorrect && reason.trim() === ""}
          testID="attendance-save"
        />
      ) : null}
      {waiting > 0 ? <Muted>{t("mobile.outboxWaiting", { count: waiting })}</Muted> : null}
    </Screen>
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
