// SPDX-License-Identifier: AGPL-3.0-only
// A series' training plan (P3.13 part B): the plan now, the changes to come
// each from its date, and the editor of one date's plan. What was planned
// for the sessions already held stays.
import { localDate } from "@laganda/shared";
import { formatDateTime } from "@laganda/ui";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { type Query, stringOf } from "../../../../../components/history-filters.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { PlanEditor } from "../../../../../components/training-plans.tsx";
import {
  getGroupIfAllowed,
  getSeries,
  getSeriesTrainingPlans,
} from "../../../../../server/data.ts";

type Props = { params: Promise<{ seriesId: string }>; searchParams: Promise<Query> };

export async function generateMetadata() {
  return { title: (await getTranslations())("training.plan.title") };
}

export default async function SeriesTrainingPlanPage({ params, searchParams }: Props) {
  const [{ seriesId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const [series, plans] = await Promise.all([
    getSeries(seriesId),
    getSeriesTrainingPlans(seriesId),
  ]);
  if (!plans) notFound();
  const group = series.groups[0] ? await getGroupIfAllowed(series.groups[0].id) : null;
  const page = `/activity-series/${seriesId}/training-plan`;
  const today = localDate(new Date(), series.timeZone);
  const first = series.startsOn > today ? series.startsOn : today;
  const day = (date: string) =>
    formatDateTime(`${date}T12:00:00Z`, { locale, timeZone: "UTC", dateStyle: "long" });
  const asked = stringOf(query.from);
  const from = /^\d{4}-\d{2}-\d{2}$/.test(asked) && asked >= today ? asked : first;
  // What the day has now: the latest plan on or before it.
  const current = plans.periods.filter((p) => p.fromDate <= from).at(-1);
  return (
    <div className="max-w-3xl space-y-6" data-testid="series-training-plan-page">
      <p className="text-sm">
        <a href={`/activity-series/${seriesId}`} className="text-accent underline">
          {t("training.plan.backToSeries")}
        </a>
      </p>
      <div className="space-y-1">
        <PageHeading helpTopic="training.plan">{t("training.plan.title")}</PageHeading>
        <p>{series.title}</p>
        <p className="max-w-prose text-sm text-muted">
          {`${t("training.plan.seriesIntro")} ${t("training.plan.leadersOnly")}`}
        </p>
      </div>
      <FormError code={query.error} />
      {query.saved ? <Notice>{t("training.saved")}</Notice> : null}
      {plans.periods.length > 0 ? (
        <ul
          className="divide-y divide-border rounded-lg border border-border bg-raised"
          data-testid="series-plan-periods"
        >
          {plans.periods.map((period) => {
            const now = period.fromDate <= today;
            const date = day(period.fromDate);
            return (
              <li
                key={period.fromDate}
                className="flex flex-wrap items-center gap-3 px-3 py-2"
                data-testid="series-plan-period"
              >
                <span className="min-w-48 flex-1">
                  <span className="block text-sm text-muted">
                    {now ? t("training.plan.now") : t("training.plan.from", { date })}
                  </span>
                  {period.items.map((i) => i.title).join(", ") || t("training.plan.noneFrom")}
                </span>
                {now ? null : (
                  <>
                    <a
                      href={`${page}?from=${period.fromDate}`}
                      className="text-sm text-accent underline"
                      aria-label={t("training.plan.changeFrom", { date })}
                    >
                      {t("training.edit")}
                    </a>
                    <ActionForm action="training-plan-save">
                      <input type="hidden" name="seriesId" value={seriesId} />
                      <input type="hidden" name="fromDate" value={period.fromDate} />
                      <button
                        type="submit"
                        name="drop"
                        value="1"
                        className={secondaryButtonClass}
                        aria-label={t("training.plan.dropChange", { date })}
                        data-testid="series-plan-drop"
                      >
                        <span aria-hidden="true">×</span>
                      </button>
                    </ActionForm>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      {plans.offered || plans.periods.length > 0 ? (
        <section className="space-y-4" aria-labelledby="series-plan-edit">
          <h2
            id="series-plan-edit"
            className="text-lg font-semibold"
            data-testid="series-plan-edit"
          >
            {t("training.plan.editFrom", { date: day(from) })}
          </h2>
          <PlanEditor
            clubId={series.clubId}
            items={current?.items ?? []}
            fields={{ seriesId, fromDate: from }}
            keep={{ from }}
            q={stringOf(query.q)}
            group={group}
            all={stringOf(query.all) === "1"}
          />
        </section>
      ) : null}
      {plans.offered ? (
        <section aria-labelledby="series-plan-other">
          <h2 id="series-plan-other" className="text-lg font-semibold">
            {t("training.plan.pickDate")}
          </h2>
          <form method="get" className="mt-2 flex flex-wrap items-end gap-2">
            <label className="block text-sm">
              {t("training.plan.date")}
              <input
                // Another date's plan is another form.
                key={from}
                type="date"
                name="from"
                required
                min={first}
                defaultValue={from}
                className={inputClass}
                data-testid="series-plan-date"
              />
            </label>
            <button type="submit" className={secondaryButtonClass} data-testid="series-plan-pick">
              {t("training.plan.pick")}
            </button>
          </form>
        </section>
      ) : null}
    </div>
  );
}
