// SPDX-License-Identifier: AGPL-3.0-only
// "Kallelse för serien" (P2.10, ADR 0056 decisions 3 and 4): the series'
// list (the whole groups, or the people picked, guests from other groups
// included) and the grid of its next eight sessions, more on request. A
// cell is one tap: an exception for that session. A session whose call-up
// went out is changed on its own call-up page, where removing someone asks
// for the reason. Works without client JavaScript.
import { PersonName } from "@laganda/ui";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { ClubTime } from "../../../../../components/club-time.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getInvitees, getSeries, getSeriesInvitees } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ seriesId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("seriesInvitees.title") };
}

export default async function SeriesInviteesPage({ params, searchParams }: Props) {
  const [{ seriesId }, query] = await Promise.all([params, searchParams]);
  const cursor = typeof query.after === "string" ? query.after : undefined;
  const q = typeof query.q === "string" ? query.q.trim().slice(0, 60) : "";
  const [t, series, grid] = await Promise.all([
    getTranslations(),
    getSeries(seriesId),
    getSeriesInvitees(seriesId, cursor),
  ]);
  if (!grid) notFound();
  // Guests from other groups: the club's search, through the first coming session.
  const first = grid.sessions[0];
  const found =
    q && first && series.canManage ? ((await getInvitees(first.activityId, q))?.others ?? []) : [];
  const listed = new Set(grid.people.map((p) => p.person.id));
  const protectedLabel = t("protected.tooltip");
  const editable = series.canManage;
  const anySent = grid.sessions.some((s) => s.callUpSentAt !== null);

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted">
        <a href={`/activity-series/${series.id}`} className="underline">
          {series.title}
        </a>
      </p>
      <PageHeading helpTopic="activities.callup">{t("seriesInvitees.title")}</PageHeading>
      {query.saved ? <Notice>{t("invitees.saved")}</Notice> : null}
      <FormError code={query.error} />

      <ActionForm action="set-series-invitees" className="space-y-4" testId="series-invitees-form">
        <input type="hidden" name="seriesId" value={series.id} />
        <fieldset className="space-y-2">
          <legend className="sr-only">{t("seriesInvitees.title")}</legend>
          <label className="flex items-start gap-2">
            <input
              type="radio"
              name="inviteesOnly"
              value="whole"
              defaultChecked={!grid.inviteesOnly}
              disabled={!editable}
              className="mt-1 h-5 w-5"
            />
            <span>{t("invitees.whole")}</span>
          </label>
          <label className="flex items-start gap-2">
            <input
              type="radio"
              name="inviteesOnly"
              value="selected"
              defaultChecked={grid.inviteesOnly}
              disabled={!editable}
              className="mt-1 h-5 w-5"
              data-testid="series-invitees-selected"
            />
            <span>
              {t("invitees.selected")}
              <span className="block text-sm text-muted">{t("seriesInvitees.selectedHint")}</span>
            </span>
          </label>
        </fieldset>
        <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
          {grid.people.map((p) => (
            <li key={p.person.id} className="px-3 py-2">
              <label className="flex flex-wrap items-center gap-2">
                <input
                  type="checkbox"
                  name="invite"
                  value={p.person.id}
                  defaultChecked={grid.inviteesOnly ? p.inSeries : true}
                  disabled={!editable}
                  className="h-5 w-5"
                  data-testid="series-invite"
                />
                <PersonName person={p.person} protectedLabel={protectedLabel} />
                {p.guest ? (
                  <span className="rounded border border-border px-1 text-xs text-muted">
                    {t("invitees.guest")}
                  </span>
                ) : null}
              </label>
            </li>
          ))}
        </ul>
        {found
          .filter((o) => !listed.has(o.person.id))
          .map((o) => (
            <label key={o.person.id} className="flex flex-wrap items-center gap-2 px-3">
              <input
                type="checkbox"
                name="invite"
                value={o.person.id}
                className="h-5 w-5"
                data-testid="series-invite-found"
              />
              <PersonName person={o.person} protectedLabel={protectedLabel} />
              <span className="text-sm text-muted">{o.groups.map((g) => g.name).join(", ")}</span>
            </label>
          ))}
        {editable && anySent ? (
          <label className="block space-y-1">
            <span className="font-medium">{t("invitees.reason")}</span>
            <span className="block text-sm text-muted">{t("seriesInvitees.reasonHint")}</span>
            <textarea
              name="revocationReason"
              maxLength={500}
              rows={2}
              className={inputClass}
              data-testid="series-invitees-reason"
            />
          </label>
        ) : null}
        {editable ? (
          <button type="submit" className={buttonClass} data-testid="series-invitees-save">
            {t("invitees.save")}
          </button>
        ) : null}
      </ActionForm>

      {editable ? (
        <form method="get" className="flex flex-wrap gap-2" data-testid="series-invitees-search">
          <input
            type="search"
            name="q"
            defaultValue={q}
            maxLength={60}
            placeholder={t("invitees.searchPlaceholder")}
            aria-label={t("invitees.searchPlaceholder")}
            className={`${inputClass} max-w-xs`}
            data-testid="series-invitees-q"
          />
          <button type="submit" className={secondaryButtonClass}>
            {t("seriesInvitees.findGuests")}
          </button>
        </form>
      ) : null}

      <section aria-labelledby="series-grid" className="space-y-2">
        <h2 id="series-grid" className="text-lg font-semibold">
          {t("seriesInvitees.grid")}
        </h2>
        <p className="text-sm text-muted">{t("seriesInvitees.gridHint")}</p>
        <div className="overflow-x-auto">
          <table className="text-sm" data-testid="series-grid">
            <thead>
              <tr>
                <th className="p-2 text-left">
                  <span className="sr-only">{t("seriesInvitees.person")}</span>
                </th>
                {grid.sessions.map((s) => (
                  <th key={s.activityId} className="p-2 text-left font-normal">
                    <a href={`/activities/${s.activityId}/invitees`} className="underline">
                      <ClubTime
                        value={s.startsAt}
                        timeZone={series.timeZone}
                        dateStyle="short"
                        timeStyle="short"
                      />
                    </a>
                    {s.callUpSentAt ? (
                      <span className="block text-xs text-muted">{t("seriesInvitees.sent")}</span>
                    ) : null}
                    {s.detached ? (
                      <span className="block text-xs text-muted">
                        {t("seriesInvitees.detached")}
                      </span>
                    ) : null}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {grid.people.map((p) => (
                <tr key={p.person.id} className="border-t border-border">
                  <th scope="row" className="p-2 text-left font-normal">
                    <PersonName person={p.person} protectedLabel={protectedLabel} />
                  </th>
                  {grid.sessions.map((s) => {
                    const cell = s.cells.find((c) => c.personId === p.person.id);
                    const on = cell?.calledUp ?? false;
                    const mark = on ? "✓" : "–";
                    const label = `${on ? t("seriesInvitees.on") : t("seriesInvitees.off")}${
                      cell?.override ? ` (${t("seriesInvitees.exception")})` : ""
                    }`;
                    return (
                      <td key={s.activityId} className="p-1 text-center">
                        {editable && !s.detached && !s.callUpSentAt && s.status === "scheduled" ? (
                          <ActionForm action="set-invitee">
                            <input type="hidden" name="activityId" value={s.activityId} />
                            <input type="hidden" name="personId" value={p.person.id} />
                            <input type="hidden" name="calledUp" value={on ? "false" : "true"} />
                            <button
                              type="submit"
                              aria-label={label}
                              title={label}
                              className={`h-8 w-8 rounded border ${
                                on ? "border-accent bg-accent/10" : "border-border"
                              } ${cell?.override ? "font-bold" : ""}`}
                              data-testid="series-cell"
                            >
                              {mark}
                            </button>
                          </ActionForm>
                        ) : (
                          <span aria-label={label} title={label}>
                            {mark}
                          </span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {grid.nextCursor ? (
          <a
            href={`/activity-series/${series.id}/invitees?after=${grid.nextCursor}`}
            className="underline"
          >
            {t("seriesInvitees.more")}
          </a>
        ) : null}
      </section>
    </div>
  );
}
