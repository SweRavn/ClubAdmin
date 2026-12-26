// SPDX-License-Identifier: AGPL-3.0-only
// An activity (P1.4): when and where (with a map link), the leaders of its
// groups, notes; for those who manage it, leader notes and the forms to
// change, cancel, restore or delete it. A session of a series links to the
// series ("this and following"). Answers (P1.5): how many are coming, my
// family's answers with the buttons, who is coming where the viewer may see
// the group, and for leaders every answer with its note and "Take
// attendance". A call-up (#19) is linked for leaders and noted for everyone.
// The car pool (P2.5) when the activity has own transport.
// Calendar data never lists participants.
import { activityKindName, enumKey, matchFormName } from "@laganda/i18n";
import {
  fieldValues,
  localDate,
  localTime,
  MATCH_TOOL_PERMISSIONS,
  MATCH_TOOLS,
} from "@laganda/shared";
import { personLabel, PersonName, RoleBadge } from "@laganda/ui";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../components/action-form.tsx";
import { ActivityFields } from "../../../../components/activity-fields.tsx";
import { DetailRows } from "../../../../components/activity-profiles.tsx";
import { CarpoolSection } from "../../../../components/carpool.tsx";
import { ClubTime } from "../../../../components/club-time.tsx";
import { NoticeDocuments } from "../../../../components/documents.tsx";
import { ActivityDuties } from "../../../../components/duties.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { HistoryLink } from "../../../../components/history-view.tsx";
import { AgendaLink } from "../../../../components/meetings.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { PublicMarkChoice } from "../../../../components/public-mark.tsx";
import { recurrenceText, requestLeadText } from "../../../../components/recurrence-summary.ts";
import { ActivityRepertoire } from "../../../../components/repertoire.tsx";
import { ResponseButtons, ResponseForm } from "../../../../components/response-buttons.tsx";
import { ActivityPlanSummary } from "../../../../components/training-plans.tsx";
import { WriteReportLink } from "../../../../components/write-post-link.tsx";
import {
  getActivity,
  getActivityDutyShifts,
  getCarpool,
  getGroupProfile,
  getLocations,
  getMe,
  getMyPermissions,
  getMyWards,
  getResponseList,
  getResponseSummary,
  getTeamForms,
} from "../../../../server/data.ts";

type Props = {
  params: Promise<{ activityId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props) {
  return { title: (await getActivity((await params).activityId)).title };
}

export default async function ActivityPage({ params, searchParams }: Props) {
  const [{ activityId }, query] = await Promise.all([params, searchParams]);
  const [t, activity, answers, list, carpool, duties, me, wards] = await Promise.all([
    getTranslations(),
    getActivity(activityId),
    getResponseSummary(activityId),
    getResponseList(activityId),
    getCarpool(activityId),
    getActivityDutyShifts(activityId),
    getMe(),
    getMyWards(),
  ]);
  const family = {
    me: me.person,
    children: wards.wards.filter((w) => w.rights.includes("act_on_behalf")).map((w) => w.person),
  };
  // What the edit form needs: the places, and the groups' kinds and details (P3.23).
  const [locations, profiles] = activity.canManage
    ? await Promise.all([
        getLocations(activity.clubId, true),
        Promise.all(activity.groups.map((g) => getGroupProfile(g.id).catch(() => null))),
      ])
    : [[], []];
  const once = <T extends { key: string }>(items: T[]) =>
    items.filter((item, i) => items.findIndex((x) => x.key === item.key) === i);
  const profile = {
    kinds: once(profiles.flatMap((p) => p?.kinds ?? [])),
    fields: once(profiles.flatMap((p) => p?.fields ?? [])),
  };
  // Match documentation (P3.22): for those with a match tool in one of the teams.
  const documents =
    activity.kind === "match" &&
    (activity.tools ?? []).some((tool) => tool in MATCH_TOOLS) &&
    (await getMyPermissions(activity.clubId)).groups.some(
      (g) =>
        MATCH_TOOL_PERMISSIONS.some((p) => g.permissions.includes(p)) &&
        activity.groups.some((a) => a.id === g.groupId),
    );
  // The rules of the form the team plays.
  const rulesOf =
    (activity.tools ?? []).includes("rules") && activity.groups[0]
      ? { group: activity.groups[0], form: (await getTeamForms(activity.groups[0].id))?.items[0] }
      : null;
  const asked = answers.responseMode !== "none";
  const zone = activity.timeZone;
  const start = new Date(activity.startsAt);
  const cancelled = activity.status === "cancelled";
  const protectedLabel = t("protected.tooltip");
  const location = activity.location;
  const address = location
    ? [location.street, [location.postalCode, location.city].filter(Boolean).join(" ")]
        .filter(Boolean)
        .join(", ")
    : null;

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted">
        {activity.groups.map((g, i) => (
          <span key={g.id}>
            {i > 0 ? ", " : null}
            <a href={`/groups/${g.id}`} className="underline">
              {g.name}
            </a>
          </span>
        ))}
      </p>
      <PageHeading
        helpTopic="activities.answer"
        className={`flex flex-wrap items-center gap-2 text-2xl font-semibold ${cancelled ? "line-through" : ""}`}
        data-testid="activity-heading"
      >
        {activity.title}
        <RoleBadge label={activityKindName(t, activity)} />
        {cancelled ? <RoleBadge tone="accent" label={t("activities.cancelled")} /> : null}
      </PageHeading>
      <HistoryLink clubId={activity.clubId} href={`/activities/${activity.id}/history`} />
      {documents ? (
        <a
          href={`/activities/${activity.id}/match`}
          className="block text-sm text-accent underline"
          data-testid="activity-match-link"
        >
          {t("matches.title")}
        </a>
      ) : null}
      {rulesOf ? (
        <a
          href={`/groups/${rulesOf.group.id}/rules`}
          className="block text-sm text-accent underline"
          data-testid="activity-rules-link"
        >
          {t("profiles.toolNames.rules")}
          {rulesOf.form ? `: ${matchFormName(t, rulesOf.form.format)}` : ""}
        </a>
      ) : null}
      {activity.programmeId ? (
        <a
          href={`/clubs/${activity.clubId}/programmes/${activity.programmeId}`}
          className="text-sm text-accent underline"
          data-testid="activity-programme"
        >
          {t("programmes.openProgramme")}
        </a>
      ) : null}
      {query.saved ? <Notice>{t("activities.saved")}</Notice> : null}
      {query.answered ? <Notice>{t("responses.saved")}</Notice> : null}
      {query.updated ? <Notice>{t("activities.updated")}</Notice> : null}
      {query.booked ? <Notice>{t("carpool.booked")}</Notice> : null}
      <FormError code={query.error} />
      {cancelled ? (
        <p
          role="status"
          className="rounded-md bg-protected-soft px-3 py-2"
          data-testid="activity-cancelled"
        >
          {activity.cancelledReason
            ? t("activities.cancelledBecause", { reason: activity.cancelledReason })
            : t("activities.cancelledNoReason")}
        </p>
      ) : null}
      {/* My or my wards' call-up taken back (P2.10), with the reason, until it has ended. */}
      {(activity.revocations ?? []).map((r) => (
        <div
          key={r.personId}
          role="status"
          className="rounded-md border border-amber-500 px-3 py-2"
          data-testid="activity-revoked"
        >
          <p className="font-medium">
            {t("invitees.revokedNotice")}
            {r.person ? (
              <>
                {" · "}
                <PersonName avatar="xs" person={r.person} protectedLabel={protectedLabel} />
              </>
            ) : null}
          </p>
          <p>“{r.reason}”</p>
          <p className="text-sm text-muted">
            {r.revokedBy ? `${personLabel(r.revokedBy)} · ` : ""}
            <ClubTime
              value={r.revokedAt}
              timeZone={activity.timeZone}
              dateStyle="medium"
              timeStyle="short"
            />
          </p>
        </div>
      ))}

      <dl
        className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2"
        data-testid="activity-details"
      >
        <dt className="text-muted">{t("activities.when")}</dt>
        <dd>
          {activity.allDay ? (
            <ClubTime value={activity.startsAt} timeZone={zone} dateStyle="full" />
          ) : (
            <>
              <ClubTime
                value={activity.startsAt}
                timeZone={zone}
                dateStyle="full"
                timeStyle="short"
              />
              {" – "}
              <ClubTime value={activity.endsAt} timeZone={zone} timeStyle="short" />
            </>
          )}
        </dd>
        {activity.meetAt || activity.meetPlace ? (
          <>
            <dt className="text-muted">{t("activities.meet")}</dt>
            <dd>
              {activity.meetAt ? (
                <ClubTime value={activity.meetAt} timeZone={zone} timeStyle="short" />
              ) : null}
              {activity.meetAt && activity.meetPlace ? ", " : null}
              {activity.meetPlace}
            </dd>
          </>
        ) : null}
        {location || activity.locationText ? (
          <>
            <dt className="text-muted">{t("activities.where")}</dt>
            <dd data-testid="activity-place">
              {location ? (
                <>
                  {location.name}
                  {address ? <span className="block text-sm text-muted">{address}</span> : null}
                  {location.directions ? (
                    <span className="block text-sm">{location.directions}</span>
                  ) : null}
                  {location.mapUrl ? (
                    <a
                      href={location.mapUrl}
                      className="text-sm text-accent underline"
                      rel="noopener noreferrer"
                      target="_blank"
                    >
                      {t("activities.map")}
                    </a>
                  ) : null}
                </>
              ) : (
                activity.locationText
              )}
            </dd>
          </>
        ) : null}
        {activity.opponent ? (
          <>
            <dt className="text-muted">{t("activities.opponent")}</dt>
            <dd>
              {activity.opponent}
              {activity.homeAway ? ` (${t(enumKey("homeAway", activity.homeAway))})` : null}
            </dd>
          </>
        ) : null}
        {activity.competition ? (
          <>
            <dt className="text-muted">{t("activities.competition")}</dt>
            <dd>{activity.competition}</dd>
          </>
        ) : null}
        <DetailRows details={activity.fields ?? []} />
        {activity.recurrence ? (
          <>
            <dt className="text-muted">{t("series.rule")}</dt>
            <dd data-testid="activity-recurrence">
              <a href={`/activity-series/${activity.seriesId}`} className="underline">
                {await recurrenceText(activity.recurrence)}
              </a>
            </dd>
          </>
        ) : null}
        {activity.requestLead ? (
          <>
            <dt className="text-muted">{t("series.request")}</dt>
            <dd data-testid="activity-request">{await requestLeadText(activity.requestLead)}</dd>
          </>
        ) : null}
        {activity.notes ? (
          <>
            <dt className="text-muted">{t("activities.notes")}</dt>
            <dd className="whitespace-pre-line">{activity.notes}</dd>
          </>
        ) : null}
        {activity.leaderNotes ? (
          <>
            <dt className="text-muted">{t("activities.leaderNotes")}</dt>
            <dd className="whitespace-pre-line" data-testid="activity-leader-notes">
              {activity.leaderNotes}
            </dd>
          </>
        ) : null}
      </dl>

      {asked ? (
        <section aria-labelledby="activity-responses" className="space-y-3">
          <h2 id="activity-responses" className="text-lg font-semibold">
            {t("responses.title")}
          </h2>
          {activity.inviteesOnly ? (
            <p className="text-sm" data-testid="invitees-only">
              {t("invitees.onlyInvited")}
            </p>
          ) : null}
          <p data-testid="response-counts">
            {t("responses.counts", {
              attending: answers.counts.attending,
              notAttending: answers.counts.notAttending,
              notAnswered: answers.counts.notAnswered,
              roster: answers.counts.roster,
            })}
          </p>
          {answers.counts.leaders && answers.counts.leaders.roster > 0 ? (
            // Leaders answer too, counted apart (P2.7b).
            <p className="text-sm" data-testid="response-leader-counts">
              {t("responses.leaderCounts", answers.counts.leaders)}
            </p>
          ) : null}
          {answers.parts && answers.parts.length > 0 ? (
            // The answers per part of the group (P3.23).
            <dl
              className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm"
              data-testid="response-parts"
            >
              {answers.parts.map((part) => (
                <div key={part.id} className="contents">
                  <dt className="font-medium">{part.name}</dt>
                  <dd>
                    {t("profiles.parts.answers", {
                      attending: part.attending,
                      notAttending: part.notAttending,
                      notAnswered: part.notAnswered,
                    })}
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
          {answers.respondBy ? (
            <p className="text-sm text-muted" data-testid="respond-by">
              {t("responses.answerByLabel")}{" "}
              <ClubTime
                value={answers.respondBy}
                timeZone={zone}
                dateStyle="medium"
                timeStyle="short"
              />
            </p>
          ) : null}
          {answers.open && answers.deadlinePassed ? (
            <p className="text-sm">{t("responses.deadlinePassed")}</p>
          ) : null}
          {!answers.open && !cancelled ? <p className="text-sm">{t("responses.closed")}</p> : null}
          {answers.mine.length > 0 ? (
            <div className="space-y-3" data-testid="my-responses">
              {answers.mine.map((r) => (
                <div key={r.person.id} className="space-y-1 rounded-lg border border-border p-3">
                  <p className="text-sm">
                    <PersonName avatar="xs" person={r.person} protectedLabel={protectedLabel} />
                    {r.status ? (
                      <>
                        {" · "}
                        <RoleBadge label={t(enumKey("responseStatus", r.status))} />
                      </>
                    ) : null}
                    {r.respondedBy && r.respondedBy.id !== r.person.id ? (
                      <span className="block text-xs text-muted">
                        {t("responses.answeredBy", { name: personLabel(r.respondedBy) })}
                      </span>
                    ) : null}
                  </p>
                  {r.canRespond ? (
                    <ResponseForm
                      activityId={activity.id}
                      personId={r.person.id}
                      status={r.status}
                      note={r.note}
                      deadlinePassed={answers.deadlinePassed}
                    />
                  ) : null}
                </div>
              ))}
            </div>
          ) : null}
          {answers.attending && !list ? (
            answers.attending.length === 0 ? (
              <p className="text-muted">{t("responses.nobody")}</p>
            ) : (
              <div>
                <h3 className="text-sm font-semibold">{t("responses.attendingList")}</h3>
                <ul className="flex flex-wrap gap-2" data-testid="attending-list">
                  {answers.attending.map((p) => (
                    <li key={p.id} className="rounded-full bg-surface px-2 py-0.5 text-sm">
                      <PersonName avatar="xs" person={p} protectedLabel={protectedLabel} />
                    </li>
                  ))}
                </ul>
              </div>
            )
          ) : null}
          {list ? (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold">{t("responses.leadersList")}</h3>
              <ul
                className="divide-y divide-border rounded-lg border border-border"
                data-testid="response-list"
              >
                {list.items.map((r) => (
                  <li key={r.person.id} className="flex flex-wrap items-baseline gap-2 px-3 py-2">
                    <PersonName
                      avatar="xs"
                      person={r.person}
                      href={`/people/${r.person.id}?clubId=${activity.clubId}`}
                      protectedLabel={protectedLabel}
                    />
                    <RoleBadge
                      tone={r.status === "not_attending" ? "accent" : "neutral"}
                      label={
                        r.status
                          ? t(enumKey("responseStatus", r.status))
                          : t("responses.notAnswered")
                      }
                    />
                    {r.note ? <span className="text-sm text-muted">{r.note}</span> : null}
                    {r.respondedBy && r.respondedBy.id !== r.person.id ? (
                      <span className="text-xs text-muted" data-testid="answered-by">
                        {t("responses.answeredBy", { name: personLabel(r.respondedBy) })}
                      </span>
                    ) : null}
                    {/* Leaders answer for participants, also after the deadline (P1.6b). */}
                    {answers.open ? (
                      <span className="ml-auto">
                        <ResponseButtons
                          activityId={activity.id}
                          personId={r.person.id}
                          status={r.status}
                          testId="leader-response"
                        />
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}

      <ActivityRepertoire
        activityId={activity.id}
        clubId={activity.clubId}
        groupIds={activity.groups.map((g) => g.id)}
        offered={(activity.tools ?? []).includes("repertoire")}
        canManage={activity.canManage}
      />

      <ActivityPlanSummary activity={activity} />

      {activity.kind === "match" && Date.parse(activity.startsAt) < Date.now() ? (
        <PublicMarkChoice
          clubId={activity.clubId}
          item="results"
          sourceId={activity.id}
          canManage={activity.canManage}
        />
      ) : null}
      {activity.kind === "match" &&
      activity.status !== "cancelled" &&
      Date.parse(activity.startsAt) < Date.now() &&
      Date.parse(activity.startsAt) > Date.now() - 30 * 86_400_000 ? (
        <WriteReportLink
          clubId={activity.clubId}
          groupIds={activity.groups.map((g) => g.id)}
          activityId={activity.id}
        />
      ) : null}

      {list || activity.canManage ? (
        <p className="flex flex-wrap gap-4">
          <a
            href={`/activities/${activity.id}/attendance`}
            className="text-accent underline"
            data-testid="take-attendance"
          >
            {t("attendance.take")}
          </a>
          {list ? (
            <a
              href={`/activities/${activity.id}/invitees`}
              className="text-accent underline"
              data-testid="invitees-link"
            >
              {t("invitees.link")}
            </a>
          ) : null}
        </p>
      ) : null}

      <CarpoolSection activity={activity} carpool={carpool} />
      <ActivityDuties
        shifts={duties?.items ?? []}
        family={family}
        back={`/activities/${activity.id}`}
      />
      <NoticeDocuments kind="activities" noticeId={activity.id} clubId={activity.clubId} />
      {activity.kind === "meeting" ? (
        <AgendaLink href={`/activities/${activity.id}/agenda`} />
      ) : null}

      <section aria-labelledby="activity-leaders">
        <h2 id="activity-leaders" className="mb-2 text-lg font-semibold">
          {t("activities.leaders")}
        </h2>
        {activity.leaders.length === 0 ? (
          <p className="text-muted">{t("activities.noLeaders")}</p>
        ) : (
          <ul className="space-y-1" data-testid="activity-leaders">
            {activity.leaders.map((person) => (
              <li key={person.id}>
                <PersonName
                  avatar="xs"
                  person={person}
                  href={`/people/${person.id}?clubId=${activity.clubId}`}
                  protectedLabel={protectedLabel}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      {activity.canManage ? (
        <section aria-labelledby="activity-manage" className="space-y-4">
          <h2 id="activity-manage" className="text-lg font-semibold">
            {t("activities.manage")}
          </h2>
          {/* P2.9: the activity with its shifts as a template (a usual home match day). */}
          {activity.groups[0] ? (
            <ActionForm
              action="programme-template-create"
              className="flex max-w-xl flex-wrap items-end gap-2"
              testId="activity-save-template"
            >
              <input type="hidden" name="clubId" value={activity.clubId} />
              <input type="hidden" name="scope" value={activity.groups[0].id} />
              <input type="hidden" name="sourceKind" value="activity" />
              <input type="hidden" name="activityId" value={activity.id} />
              <label className="block flex-1 space-y-1">
                <span className="text-sm">{t("programmes.templateName")}</span>
                <input
                  name="name"
                  required
                  maxLength={120}
                  defaultValue={activity.title}
                  className={inputClass}
                />
              </label>
              <button type="submit" className={secondaryButtonClass}>
                {t("programmes.saveAsTemplate")}
              </button>
            </ActionForm>
          ) : null}
          {activity.seriesId ? (
            <p className="text-sm">
              {activity.detached ? t("activities.detachedHint") : t("activities.seriesHint")}{" "}
              <a
                href={`/activity-series/${activity.seriesId}?split=${activity.id}`}
                className="text-accent underline"
                data-testid="activity-series-link"
              >
                {t("activities.changeFollowing")}
              </a>
            </p>
          ) : null}
          <details className="rounded-lg border border-border p-3">
            <summary className="cursor-pointer font-medium" data-testid="activity-edit">
              {t("activities.edit")}
            </summary>
            <ActionForm
              action="update-activity"
              guard
              className="mt-3 space-y-3"
              testId="activity-edit-form"
            >
              <input type="hidden" name="activityId" value={activity.id} />
              <ActivityFields
                timeZone={zone}
                locations={locations}
                addPlaceHref={`/clubs/${activity.clubId}/locations#new-location`}
                profile={profile}
                values={{
                  kind: activity.kind,
                  kindLabel: activity.kindLabel ?? null,
                  profileKind: activity.profileKind ?? null,
                  details: fieldValues(activity.fields ?? []),
                  title: activity.title,
                  date: localDate(start, zone),
                  startTime: localTime(start, zone),
                  endTime: localTime(new Date(activity.endsAt), zone),
                  meetTime: activity.meetAt ? localTime(new Date(activity.meetAt), zone) : "",
                  meetPlace: activity.meetPlace,
                  locationId: activity.location?.id ?? null,
                  locationText: activity.locationText,
                  opponent: activity.opponent,
                  homeAway: activity.homeAway,
                  competition: activity.competition,
                  notes: activity.notes,
                  leaderNotes: activity.leaderNotes ?? null,
                  responseMode: activity.responseMode ?? null,
                  transportMode: activity.transportMode ?? null,
                  carpoolReturnMinutes: activity.carpoolReturnMinutes ?? null,
                  respondByDate: activity.respondBy
                    ? localDate(new Date(activity.respondBy), zone)
                    : "",
                  respondByTime: activity.respondBy
                    ? localTime(new Date(activity.respondBy), zone)
                    : "",
                  requestLead: activity.requestLead ?? null,
                }}
              />
              <button type="submit" className={buttonClass} data-testid="activity-save">
                {t("activities.save")}
              </button>
            </ActionForm>
          </details>
          {cancelled ? (
            <ActionForm action="restore-activity" testId="activity-restore-form">
              <input type="hidden" name="activityId" value={activity.id} />
              <button type="submit" className={secondaryButtonClass} data-testid="activity-restore">
                {t("activities.restore")}
              </button>
            </ActionForm>
          ) : (
            <ActionForm
              action="cancel-activity"
              className="flex flex-wrap items-end gap-2"
              testId="activity-cancel-form"
            >
              <input type="hidden" name="activityId" value={activity.id} />
              <label className="block min-w-64 flex-1 space-y-1">
                <span className="text-sm">{t("activities.cancelReason")}</span>
                <input
                  name="reason"
                  maxLength={300}
                  className={inputClass}
                  data-testid="activity-cancel-reason"
                />
              </label>
              <button type="submit" className={secondaryButtonClass} data-testid="activity-cancel">
                {t("activities.cancel")}
              </button>
            </ActionForm>
          )}
          <ActionForm
            action="delete-activity"
            className="flex flex-wrap items-center gap-2"
            testId="activity-delete-form"
          >
            <input type="hidden" name="activityId" value={activity.id} />
            <input type="hidden" name="groupId" value={activity.groups[0]?.id ?? ""} />
            <label className="inline-flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="confirm"
                required
                data-testid="activity-delete-confirm"
              />
              {activity.seriesId
                ? t("activities.deleteSessionConfirm")
                : t("activities.deleteConfirm")}
            </label>
            <button type="submit" className={secondaryButtonClass} data-testid="activity-delete">
              {t("activities.delete")}
            </button>
          </ActionForm>
        </section>
      ) : null}
    </div>
  );
}
