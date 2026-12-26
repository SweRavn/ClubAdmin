// SPDX-License-Identifier: AGPL-3.0-only
// Taking attendance (P1.5): the roster with present / absent / excused per
// person, what they answered, the leaders in their own section, a guest from
// the members of the viewer's other groups, and the LOK-stöd hints. Every tap
// is saved at once (P3.33, attendance-form.tsx), and one button marks
// everyone who answered yes. After the club's lock the list is read-only for
// leaders; club managers and registrars correct it with a reason, in a form
// that is saved. Where the club has turned it on, "Done" tells the parents of
// a child who was expected and did not come (ADR 0035). Works without client JavaScript (one form, radio buttons
// and a save button).
import { enumKey } from "@laganda/i18n";
import { ATTENDANCE_STATUSES, type AttendanceMark } from "@laganda/shared";
import { personLabel, PersonName } from "@laganda/ui";
import { BackLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { AttendanceForm } from "../../../../../components/attendance-form.tsx";
import { ClubTime } from "../../../../../components/club-time.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { HelpButton } from "../../../../../components/help-button.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import {
  getActivity,
  getAttendance,
  getGroupMembers,
  getMyGroups,
  requireSession,
} from "../../../../../server/data.ts";

/** One of the three marks, 44 px high; the radio in it is only seen by a screen reader. */
const choice =
  "flex min-h-11 cursor-pointer items-center justify-center rounded-md border border-border px-1 " +
  "text-center text-sm leading-tight hover:bg-surface has-checked:border-accent has-checked:bg-accent " +
  "has-checked:text-accent-fg has-focus-visible:outline-2 has-focus-visible:outline-offset-2 " +
  "has-focus-visible:outline-focus has-disabled:cursor-default has-disabled:opacity-60 sm:px-3";

type Props = {
  params: Promise<{ activityId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("attendance.title") };
}

export default async function AttendancePage({ params, searchParams }: Props) {
  const [{ activityId }, query] = await Promise.all([params, searchParams]);
  const [t, activity, sheet, myGroups, session] = await Promise.all([
    getTranslations(),
    getActivity(activityId),
    getAttendance(activityId),
    getMyGroups(),
    requireSession(),
  ]);
  const editable = sheet.canRecord || sheet.canCorrect;
  const protectedLabel = t("protected.tooltip");

  // Guests: members of the viewer's other groups in the club (whose rosters they may read).
  const onSheet = new Set([...sheet.participants, ...sheet.leaders].map((m) => m.person.id));
  // With a call-up (#19) the group's members who were not called up come as guests too.
  const otherGroups = myGroups.groups.filter(
    (g) =>
      g.club.id === activity.clubId &&
      (activity.inviteesOnly || !activity.groups.some((a) => a.id === g.group.id)) &&
      g.functions.some((f) => f !== "member"),
  );
  const rosters = editable
    ? await Promise.all(otherGroups.map((g) => getGroupMembers(g.group.id, 200)))
    : [];
  const guests = new Map(
    rosters
      .flatMap((r) => r?.items ?? [])
      .filter((m) => !onSheet.has(m.person.id))
      .map((m) => [m.person.id, m.person]),
  );

  // By part of the group where it is divided (P3.23); the rest last.
  const parts = sheet.parts ?? [];
  const divided = [
    ...parts.map((p) => ({ ...p, marks: sheet.participants.filter((m) => m.partId === p.id) })),
    {
      id: "none",
      name: parts.length > 0 ? t("profiles.parts.others") : null,
      marks: sheet.participants.filter((m) => !parts.some((p) => p.id === m.partId)),
    },
  ].filter((p) => p.marks.length > 0 || parts.length === 0);
  const row = (mark: AttendanceMark) => (
    <li
      key={mark.person.id}
      className="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2"
      data-testid="attendance-row"
    >
      <span className="min-w-48 flex-1">
        <PersonName avatar="xs" person={mark.person} protectedLabel={protectedLabel} />
        {mark.guest ? (
          <span className="ml-2 text-xs text-muted">({t("attendance.guests")})</span>
        ) : null}
        {mark.suggested ? (
          <span className="block text-xs text-muted" data-testid="attendance-answer">
            {t("attendance.answered", {
              status: t(mark.suggested === "present" ? "responses.coming" : "responses.notComing"),
            })}
          </span>
        ) : null}
        {mark.correctedReason ? (
          <span className="block text-xs text-muted">
            {t("attendance.corrected", { reason: mark.correctedReason })}
          </span>
        ) : null}
      </span>
      <input type="hidden" name={`role.${mark.person.id}`} value={mark.role} />
      {/* Marked already: "everyone" does not change it. */}
      {mark.suggested === "present" ? (
        <input type="hidden" name="saidYes" value={mark.person.id} />
      ) : null}
      <span
        className="grid w-full grid-cols-3 gap-2 sm:w-auto"
        role="radiogroup"
        aria-label={personLabel(mark.person)}
      >
        {ATTENDANCE_STATUSES.map((status) => (
          <label key={status} className={choice}>
            <input
              type="radio"
              name={`mark.${mark.person.id}`}
              value={status}
              defaultChecked={mark.status === status}
              disabled={!editable}
              className="sr-only"
              data-testid={`mark-${status}`}
            />
            {t(enumKey("attendanceStatus", status))}
          </label>
        ))}
      </span>
    </li>
  );

  const saidYes = [...sheet.participants, ...sheet.leaders].filter(
    (m) => m.suggested === "present",
  );
  // "Done" (P3.33, ADR 0035): what the parents hear, before it is pressed.
  const absence = sheet.canRecord ? sheet.absenceNotices : undefined;
  const all = [...sheet.participants, ...sheet.leaders];
  const unmarked = all.filter((m) => m.status === null).length;
  const notReached = all.filter((m) => absence?.notReached.includes(m.person.id));
  const done = absence ? (
    <section
      aria-label={t("attendance.absence.done")}
      className="space-y-2 rounded-lg border border-border p-3"
      data-testid="attendance-done-part"
    >
      {absence.open ? (
        <>
          <p data-testid="attendance-done-tells">
            {absence.toTell > 0
              ? t("attendance.absence.tells", { count: absence.toTell })
              : t("attendance.absence.tellsNobody")}
            {absence.toCorrect > 0
              ? ` ${t("attendance.absence.corrects", { count: absence.toCorrect })}`
              : null}
            {absence.told > 0
              ? ` ${t("attendance.absence.alreadyTold", { count: absence.told })}`
              : null}
          </p>
          {unmarked > 0 ? (
            <p className="text-sm text-muted">
              {t("attendance.absence.unmarked", { count: unmarked })}
            </p>
          ) : null}
          {notReached.length > 0 ? (
            <div className="text-sm" data-testid="attendance-not-reached">
              <p>{t("attendance.absence.notReached")}</p>
              <ul className="flex flex-wrap gap-x-4 gap-y-1">
                {notReached.map((m) => (
                  <li key={m.person.id}>
                    <PersonName
                      person={m.person}
                      href={`/people/${m.person.id}?clubId=${activity.clubId}`}
                      protectedLabel={protectedLabel}
                    />
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          <button
            type="submit"
            name="done"
            value="1"
            className={buttonClass}
            data-testid="attendance-done"
          >
            {t("attendance.absence.done")}
          </button>
        </>
      ) : (
        <p className="text-sm text-muted">{t("attendance.absence.closed")}</p>
      )}
    </section>
  ) : null;
  const content = (
    <>
      {sheet.canRecord ? (
        <div className="space-y-1">
          {saidYes.length > 0 ? (
            <button
              type="submit"
              name="everyone"
              value="1"
              className={`${secondaryButtonClass} min-h-11`}
              disabled={saidYes.every((m) => m.status !== null)}
              data-testid="attendance-everyone"
            >
              {t("attendance.everyoneIsHere")}
            </button>
          ) : null}
          <p className="text-sm text-muted">
            {saidYes.length > 0 ? `${t("attendance.everyoneHint")} ` : null}
            <span className="hidden in-data-tapped:inline">{t("attendance.savedAtOnce")}</span>
          </p>
        </div>
      ) : null}
      <section aria-labelledby="attendance-participants" className="space-y-2">
        <h2 id="attendance-participants" className="text-lg font-semibold">
          {t("attendance.participants")}
        </h2>
        {divided.map((part) => (
          <div key={part.id} className="space-y-1" data-testid="attendance-part">
            {part.name ? <h3 className="text-sm font-semibold">{part.name}</h3> : null}
            <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
              {part.marks.map(row)}
            </ul>
          </div>
        ))}
      </section>
      <section aria-labelledby="attendance-leaders" className="space-y-2">
        <h2 id="attendance-leaders" className="text-lg font-semibold">
          {t("attendance.leaders")}
        </h2>
        <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
          {sheet.leaders.map(row)}
        </ul>
      </section>
      {editable && guests.size > 0 ? (
        <div className="flex max-w-md flex-wrap items-end gap-2">
          <label className="block min-w-48 flex-1 space-y-1">
            <span className="text-sm">{t("attendance.addGuest")}</span>
            <select name="guestId" className={inputClass} defaultValue="" data-testid="guest">
              <option value="">{t("attendance.guestPlaceholder")}</option>
              {[...guests.values()].map((p) => (
                <option key={p.id} value={p.id}>
                  {personLabel(p)}
                </option>
              ))}
            </select>
          </label>
          {sheet.canRecord ? (
            <button type="submit" className={secondaryButtonClass} data-testid="guest-add">
              {t("attendance.guestAdd")}
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted">
        <BackLink href={`/activities/${activity.id}`}>{activity.title}</BackLink>
        {" · "}
        <ClubTime
          value={activity.startsAt}
          timeZone={activity.timeZone}
          dateStyle="full"
          timeStyle="short"
        />
      </p>
      <PageHeading helpTopic="attendance.take">{t("attendance.title")}</PageHeading>
      {query.saved ? <Notice>{t("attendance.saved")}</Notice> : null}
      {typeof query.told === "string" ? (
        <Notice>
          {[
            Number(query.told) > 0
              ? t("attendance.absence.told", { count: Number(query.told) })
              : t("attendance.absence.toldNobody"),
            ...(Number(query.arrived) > 0
              ? [t("attendance.absence.toldArrived", { count: Number(query.arrived) })]
              : []),
          ].join(" ")}
        </Notice>
      ) : null}
      {typeof query.stale === "string" ? (
        <p role="status" className="rounded-md bg-protected-soft px-3 py-2">
          {t("attendance.stale", { count: Number(query.stale) })}
        </p>
      ) : null}
      <FormError code={query.error} />
      {sheet.hasProtected ? (
        <div className="flex items-center gap-1 rounded-md bg-protected-soft px-3 py-2 text-sm">
          <p>{t("attendance.protectedNotice")}</p>
          <HelpButton topic="protection.badge" about={t("protection.name")} />
        </div>
      ) : null}
      {!sheet.open ? <p>{t("attendance.notOpen")}</p> : null}
      {sheet.locked ? <p>{t("attendance.locked")}</p> : null}
      {sheet.hints.length > 0 ? (
        <ul className="space-y-1 text-sm" data-testid="grant-hints">
          {sheet.hints.map((h) => (
            <li key={`${h.scheme}.${h.code}`}>{t(enumKey("grantHints.lok", h.code))}</li>
          ))}
        </ul>
      ) : null}

      {sheet.canRecord ? (
        <AttendanceForm
          csrf={session.record.csrf}
          back={`/activities/${activity.id}/attendance`}
          activityId={activity.id}
          notSaved={t("attendance.notSaved")}
          severalNotSaved={t("attendance.severalNotSaved")}
        >
          {content}
          {/* Without JavaScript; with it every tap is saved. */}
          <button
            type="submit"
            className={`${buttonClass} in-data-tapped:hidden`}
            data-testid="attendance-save"
          >
            {t("attendance.save")}
          </button>
          {done}
        </AttendanceForm>
      ) : sheet.canCorrect ? (
        // After the lock: a correction with its reason, saved with the button.
        <ActionForm action="record-attendance" className="space-y-6" testId="attendance-form" guard>
          <input type="hidden" name="activityId" value={activity.id} />
          {content}
          <label className="block max-w-md space-y-1">
            <span className="text-sm">{t("attendance.correctionReason")}</span>
            <input
              name="correctedReason"
              required
              maxLength={300}
              className={inputClass}
              data-testid="correction-reason"
            />
          </label>
          <button type="submit" className={buttonClass} data-testid="attendance-save">
            {t("attendance.correct")}
          </button>
        </ActionForm>
      ) : (
        <div className="space-y-6">{content}</div>
      )}
    </div>
  );
}
