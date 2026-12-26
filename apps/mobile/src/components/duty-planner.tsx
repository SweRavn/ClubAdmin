// SPDX-License-Identifier: AGPL-3.0-only
// Planning duty shifts in the app (P3.2 part C, P2.6): a group's shifts (its
// owners and leaders) or the club's own (club duty planners), two weeks back
// to six weeks ahead. Create a shift, change its time or the number needed,
// delete it, put people on it and take them off, and mark a past shift's
// people done or missed. Times are the club's (its time zone). The duty
// types and the club's settings stay on the web.
import { enumKey } from "@laganda/i18n";
import { localDate, localTime, personLabel, zonedTime } from "@laganda/shared";
import { useState } from "react";
import { View } from "react-native";
import { useFormatter, useTranslations } from "use-intl";

import {
  type DutyChange,
  type DutyScope,
  type DutyShift,
  useDutyChange,
  useDutyShifts,
  useDutyTypes,
} from "../api/group-admin.ts";
import { useClub, useGroupMembers } from "../api/queries.ts";
import { useTheme } from "../theme.ts";
import { DataAge } from "./data-age.tsx";
import { GroupBuyouts } from "./duty-buyouts.tsx";
import { ErrorView } from "./error-view.tsx";
import { Choice, DateTimeField, FormError, formErrorsOf, TextField, useOnline } from "./form.tsx";
import { PersonName } from "./person-name.tsx";
import { PersonSearch } from "./person-search.tsx";
import { useProtectScreen } from "./protect-screen.ts";
import { ActionError } from "./step-up.tsx";
import { Banner, Body, Button, EmptyState, Loading, Muted, Row, Screen, Section } from "./ui.tsx";

interface Times {
  date: string;
  start: string;
  end: string;
  needed: string;
  title: string;
}

/** The request's times from local values (an end before the start is the next day). */
export function shiftTimes(
  v: Pick<Times, "date" | "start" | "end">,
  timeZone: string,
): { startsAt: string; endsAt: string } | null {
  const time = /^\d{2}:\d{2}$/;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v.date) || !time.test(v.start) || !time.test(v.end)) return null;
  const start = zonedTime(v.date, v.start, timeZone);
  const end = zonedTime(v.date, v.end, timeZone);
  if (!start || !end) return null;
  const endsAt = end <= start ? new Date(end.getTime() + 86_400_000) : end;
  return { startsAt: start.toISOString(), endsAt: endsAt.toISOString() };
}

export function DutyPlanner({ scope, testID }: { scope: DutyScope; testID: string }) {
  const t = useTranslations();
  const online = useOnline();
  const shifts = useDutyShifts(scope);
  const club = useClub(scope.clubId);
  const change = useDutyChange(scope);
  const [last, setLast] = useState<DutyChange | null>(null);
  const timeZone = club.data?.timeZone ?? "Europe/Stockholm";
  const items = shifts.data?.items ?? [];
  useProtectScreen(
    items.some((s) => s.assignments.some((a) => a.person?.protected === true)),
    `duties-${scope.groupId ?? scope.clubId}`,
  );
  const run = (next: DutyChange, done?: () => void) => {
    setLast(next);
    change.mutate(next, { onSuccess: () => done?.() });
  };
  if (shifts.isError)
    return (
      <Screen>
        <ErrorView error={shifts.error} onRetry={() => void shifts.refetch()} />
      </Screen>
    );
  if (!shifts.data) return <Loading label={t("common.loading")} />;
  const now = Date.now();
  const toMark = items.filter(
    (s) => Date.parse(s.startsAt) <= now && s.assignments.some((a) => a.status === "planned"),
  );
  const coming = items
    .filter((s) => Date.parse(s.endsAt) > now)
    .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
  const ctx = { run, last, pending: change.isPending, online, scope, timeZone };
  return (
    <Screen
      refreshing={shifts.isRefetching}
      onRefresh={() => void shifts.refetch()}
      testID={testID}
    >
      <DataAge updatedAt={shifts.dataUpdatedAt} />
      {!online ? <Muted>{t("mobile.admin.offline")}</Muted> : null}
      {change.isSuccess ? <Banner>{t("duties.saved")}</Banner> : null}
      <ActionError error={change.error} retry={() => last && run(last)}>
        <FormError errors={formErrorsOf(change.error)} />
      </ActionError>
      <NewShift ctx={ctx} />
      {toMark.length > 0 ? (
        <Section title={t("duties.toMark")} testID="duties-to-mark">
          {toMark.map((s, index) => (
            <MarkRow key={s.id} shift={s} ctx={ctx} last={index === toMark.length - 1} />
          ))}
        </Section>
      ) : null}
      <Section title={t("duties.coming")}>
        {coming.length === 0 ? (
          <EmptyState title={t("duties.noShifts")} />
        ) : (
          coming.map((s, index) => (
            <ShiftRow key={s.id} shift={s} ctx={ctx} last={index === coming.length - 1} />
          ))
        )}
      </Section>
      {scope.groupId ? <GroupBuyouts clubId={scope.clubId} groupId={scope.groupId} /> : null}
    </Screen>
  );
}

interface Ctx {
  /** `done`: once it is saved. */
  run: (change: DutyChange, done?: () => void) => void;
  last: DutyChange | null;
  pending: boolean;
  online: boolean;
  scope: DutyScope;
  timeZone: string;
}

function useWhen() {
  const format = useFormatter();
  return (s: DutyShift) =>
    `${format.dateTime(new Date(s.startsAt), {
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: s.timeZone,
    })}–${format.dateTime(new Date(s.endsAt), {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: s.timeZone,
    })}`;
}

function NewShift({ ctx }: { ctx: Ctx }) {
  const t = useTranslations();
  const theme = useTheme();
  const types = useDutyTypes(ctx.scope.clubId);
  const [open, setOpen] = useState(false);
  const active = (types.data?.items ?? []).filter((d) => !d.archived);
  const [values, setValues] = useState<Times & { typeId: string }>({
    typeId: "",
    date: localDate(new Date(Date.now() + 7 * 86_400_000), ctx.timeZone),
    start: "10:00",
    end: "12:00",
    needed: "1",
    title: "",
  });
  if (!open)
    return (
      <Button
        label={t("duties.createShift")}
        onPress={() => setOpen(true)}
        disabled={!ctx.online}
        testID="duty-new"
      />
    );
  if (active.length === 0) return <Muted>{t("duties.noTypes")}</Muted>;
  const typeId = values.typeId || active[0]!.id;
  const times = shiftTimes(values, ctx.timeZone);
  const needed = Number.parseInt(values.needed, 10);
  const set = (patch: Partial<typeof values>) => setValues({ ...values, ...patch });
  return (
    <Section title={t("duties.newShift")} testID="duty-new-form">
      <View style={{ gap: theme.space(2), paddingVertical: theme.space(2) }}>
        <Choice
          label={t("duties.type")}
          options={active.map((d) => ({ value: d.id, label: d.name }))}
          value={typeId}
          onChange={(id) => set({ typeId: id })}
          name="duty-type"
        />
        <TextField
          label={t("duties.shiftTitle")}
          value={values.title}
          onChange={(title) => set({ title })}
          name="duty-title"
          maxLength={200}
        />
        <TimesFields values={values} set={set} />
        <Button
          label={t("duties.createShift")}
          onPress={() => {
            if (!times) return;
            // Open until it is saved: what was typed is kept if it is not.
            ctx.run(
              {
                kind: "create",
                dutyTypeId: typeId,
                ...times,
                needed,
                ...(values.title.trim() ? { title: values.title.trim() } : {}),
              },
              () => setOpen(false),
            );
          }}
          busy={ctx.pending && ctx.last?.kind === "create"}
          disabled={!ctx.online || ctx.pending || !times || !(needed >= 1)}
          testID="duty-create"
        />
        <Button kind="secondary" label={t("mobile.roles.cancel")} onPress={() => setOpen(false)} />
      </View>
    </Section>
  );
}

function TimesFields({ values, set }: { values: Times; set: (patch: Partial<Times>) => void }) {
  const t = useTranslations();
  return (
    <>
      <DateTimeField
        label={t("duties.date")}
        mode="date"
        value={values.date}
        onChange={(date) => set({ date })}
        name="duty-date"
      />
      <DateTimeField
        label={t("duties.from")}
        mode="time"
        value={values.start}
        onChange={(start) => set({ start })}
        name="duty-start"
        date={values.date}
      />
      <DateTimeField
        label={t("duties.to")}
        mode="time"
        value={values.end}
        onChange={(end) => set({ end })}
        name="duty-end"
        date={values.date}
      />
      <TextField
        label={t("duties.needed")}
        value={values.needed}
        onChange={(needed) => set({ needed: needed.replace(/\D/g, "") })}
        name="duty-needed"
        keyboardType="number-pad"
        maxLength={3}
      />
    </>
  );
}

function ShiftRow({ shift, ctx, last }: { shift: DutyShift; ctx: Ctx; last: boolean }) {
  const t = useTranslations();
  const theme = useTheme();
  const when = useWhen();
  const [mode, setMode] = useState<"view" | "edit" | "assign">("view");
  const [values, setValues] = useState<Times>(() => ({
    date: localDate(new Date(shift.startsAt), shift.timeZone),
    start: localTime(new Date(shift.startsAt), shift.timeZone),
    end: localTime(new Date(shift.endsAt), shift.timeZone),
    needed: String(shift.needed),
    title: shift.title === shift.dutyType.name ? "" : shift.title,
  }));
  const disabled = !ctx.online || ctx.pending;
  const times = shiftTimes(values, shift.timeZone);
  const needed = Number.parseInt(values.needed, 10);
  const assigned = shift.assignments.flatMap((a) => (a.person ? [a.person.id] : []));
  return (
    <Row last={last} testID={`duty-shift-${shift.id}`}>
      <Body style={{ fontWeight: "600" }}>{shift.title}</Body>
      <Muted>
        {[
          when(shift),
          shift.title !== shift.dutyType.name ? shift.dutyType.name : null,
          t("duties.filled", { filled: shift.filled, needed: shift.needed }),
        ]
          .filter(Boolean)
          .join(" · ")}
      </Muted>
      {shift.assignments.map((a) => (
        <View
          key={a.id}
          style={{ flexDirection: "row", alignItems: "center", gap: theme.space(2) }}
        >
          <View style={{ flex: 1 }}>
            {a.person ? <PersonName person={a.person} /> : <Body>{t("duties.someone")}</Body>}
            {a.countsFor ? (
              <Muted>{t("duties.countsFor", { name: personLabel(a.countsFor) })}</Muted>
            ) : null}
            {a.missingBackgroundCheck ? <Muted>{t("duties.missingCheck")}</Muted> : null}
          </View>
          <Button
            kind="secondary"
            label={t("duties.remove", {
              name: a.person ? personLabel(a.person) : t("duties.someone"),
            })}
            onPress={() => ctx.run({ kind: "unassign", shiftId: shift.id, assignmentId: a.id })}
            disabled={disabled}
            testID={`duty-unassign-${a.id}`}
          />
        </View>
      ))}
      {mode === "edit" ? (
        <View style={{ gap: theme.space(2) }}>
          <TextField
            label={t("duties.shiftTitle")}
            value={values.title}
            onChange={(title) => setValues({ ...values, title })}
            name={`duty-title-${shift.id}`}
            maxLength={200}
          />
          <TimesFields values={values} set={(patch) => setValues({ ...values, ...patch })} />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) }}>
            <Button
              label={t("duties.save")}
              onPress={() => {
                if (!times) return;
                ctx.run({
                  kind: "update",
                  shiftId: shift.id,
                  ...times,
                  needed,
                  ...(values.title.trim() ? { title: values.title.trim() } : {}),
                });
                setMode("view");
              }}
              disabled={disabled || !times || !(needed >= 1)}
              testID={`duty-save-${shift.id}`}
            />
            <Button
              kind="danger"
              label={t("duties.deleteShift")}
              onPress={() => ctx.run({ kind: "delete", shiftId: shift.id })}
              disabled={disabled}
              testID={`duty-delete-${shift.id}`}
            />
            <Button
              kind="secondary"
              label={t("mobile.roles.cancel")}
              onPress={() => setMode("view")}
            />
          </View>
        </View>
      ) : mode === "assign" ? (
        <View style={{ gap: theme.space(2) }}>
          <AssignPicker
            scope={ctx.scope}
            exclude={assigned}
            onPick={(personId) => {
              ctx.run({ kind: "assign", shiftId: shift.id, personId });
              setMode("view");
            }}
          />
          <Button
            kind="secondary"
            label={t("mobile.roles.cancel")}
            onPress={() => setMode("view")}
          />
        </View>
      ) : (
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: theme.space(2) }}>
          {shift.filled < shift.needed ? (
            <Button
              label={t("duties.assign")}
              onPress={() => setMode("assign")}
              disabled={disabled}
              testID={`duty-assign-${shift.id}`}
            />
          ) : null}
          <Button
            kind="secondary"
            label={t("activities.edit")}
            onPress={() => setMode("edit")}
            disabled={disabled}
            testID={`duty-edit-${shift.id}`}
          />
        </View>
      )}
    </Row>
  );
}

/** Whom to put on a shift: the group's members, or any club member for a club shift. */
function AssignPicker({
  scope,
  exclude,
  onPick,
}: {
  scope: DutyScope;
  exclude: readonly string[];
  onPick: (personId: string) => void;
}) {
  const t = useTranslations();
  const [q, setQ] = useState("");
  const roster = useGroupMembers(scope.groupId);
  if (!scope.groupId)
    return (
      <PersonSearch
        clubId={scope.clubId}
        exclude={exclude}
        onPick={(p) => onPick(p.id)}
        testID="duty-person-search"
      />
    );
  const needle = q.trim().toLowerCase();
  const seen = new Set(exclude);
  const people = (roster.data ?? [])
    .map((m) => m.person)
    .filter((p) => {
      if (seen.has(p.id)) return false;
      seen.add(p.id);
      return needle === "" || personLabel(p).toLowerCase().includes(needle);
    })
    .slice(0, 20);
  return (
    <>
      <TextField label={t("duties.who")} value={q} onChange={setQ} name="duty-who" />
      {people.map((p) => (
        <Row
          key={p.id}
          onPress={() => onPick(p.id)}
          accessibilityLabel={personLabel(p)}
          testID={`duty-pick-${p.id}`}
        >
          <PersonName person={p} />
        </Row>
      ))}
      {roster.data && people.length === 0 ? <Muted>{t("mobile.admin.noMatches")}</Muted> : null}
    </>
  );
}

/** A started shift whose people are still planned: done or missed. */
function MarkRow({ shift, ctx, last }: { shift: DutyShift; ctx: Ctx; last: boolean }) {
  const t = useTranslations();
  const theme = useTheme();
  const when = useWhen();
  return (
    <Row last={last} testID={`duty-mark-shift-${shift.id}`}>
      <Body style={{ fontWeight: "600" }}>{shift.title}</Body>
      <Muted>{when(shift)}</Muted>
      {shift.assignments
        .filter((a) => a.status === "planned")
        .map((a) => (
          <View key={a.id} style={{ gap: theme.space(1) }}>
            {a.person ? <PersonName person={a.person} /> : <Body>{t("duties.someone")}</Body>}
            <View style={{ flexDirection: "row", gap: theme.space(2) }}>
              {(["done", "missed"] as const).map((status) => (
                <Button
                  key={status}
                  kind={status === "done" ? "primary" : "secondary"}
                  label={t(enumKey("tasks.statuses", status))}
                  onPress={() =>
                    ctx.run({ kind: "status", shiftId: shift.id, assignmentId: a.id, status })
                  }
                  disabled={!ctx.online || ctx.pending}
                  testID={`duty-mark-${status}-${a.id}`}
                />
              ))}
            </View>
          </View>
        ))}
    </Row>
  );
}
