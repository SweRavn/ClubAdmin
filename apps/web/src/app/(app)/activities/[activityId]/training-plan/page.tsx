// SPDX-License-Identifier: AGPL-3.0-only
// An activity's training plan (P3.13 part B), whole, for its leaders: read,
// printed and changed here. A change is for this activity only; its series
// keeps its plan.
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm, secondaryButtonClass } from "../../../../../components/action-form.tsx";
import { ClubTime } from "../../../../../components/club-time.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { type Query, stringOf } from "../../../../../components/history-filters.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { PrintButton } from "../../../../../components/print-button.tsx";
import { trainingFacts, TrainingVersionView } from "../../../../../components/training.tsx";
import { PlanEditor, planLength, planSource } from "../../../../../components/training-plans.tsx";
import {
  getActivity,
  getActivityTrainingPlans,
  getGroupIfAllowed,
} from "../../../../../server/data.ts";

type Props = { params: Promise<{ activityId: string }>; searchParams: Promise<Query> };

export async function generateMetadata() {
  return { title: (await getTranslations())("training.plan.title") };
}

export default async function ActivityTrainingPlanPage({ params, searchParams }: Props) {
  const [{ activityId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const [activity, plans] = await Promise.all([
    getActivity(activityId),
    getActivityTrainingPlans(activityId),
  ]);
  if (!plans) notFound();
  const group = activity.groups[0] ? await getGroupIfAllowed(activity.groups[0].id) : null;
  const offered = (activity.tools ?? []).includes("training_plans");
  const source = planSource(t, plans);
  const open = plans.items.length === 0 || Boolean(query.edit ?? query.q ?? query.all);
  return (
    <article className="space-y-6" data-testid="training-plan-page">
      <p className="text-sm print:hidden">
        <a href={`/activities/${activityId}`} className="text-accent underline">
          {t("training.plan.backToActivity")}
        </a>
      </p>
      <div className="space-y-1">
        <PageHeading helpTopic="training.plan">{t("training.plan.title")}</PageHeading>
        <p>
          {activity.title}
          {" · "}
          <ClubTime
            value={activity.startsAt}
            timeZone={activity.timeZone}
            dateStyle="full"
            {...(activity.allDay ? {} : { timeStyle: "short" as const })}
          />
        </p>
        <p className="text-sm text-muted" data-testid="training-plan-length">
          {planLength(t, plans, activity)}
        </p>
        <p className="text-sm text-muted print:hidden" data-testid="training-plan-source">
          {[source, t("training.plan.leadersOnly")].filter(Boolean).join(" ")}
        </p>
      </div>
      <FormError code={query.error} />
      {query.saved ? <Notice>{t("training.saved")}</Notice> : null}
      {plans.items.length > 0 ? (
        <PrintButton
          label={t("training.print")}
          className={`${secondaryButtonClass} print:hidden`}
        />
      ) : null}
      {plans.items.map(({ version, note }, i) => (
        <section key={`${version.id}.${i}`} className="space-y-3" data-testid="training-plan-item">
          <h2 className="text-xl font-semibold">{version.content.title}</h2>
          <p className="text-sm text-muted">{trainingFacts(t, version.content)}</p>
          {note ? (
            <p className="max-w-prose whitespace-pre-line rounded-md bg-surface px-3 py-2">
              {note}
            </p>
          ) : null}
          <TrainingVersionView version={version} nested />
        </section>
      ))}
      {offered || plans.items.length > 0 ? (
        <details
          className="rounded-lg border border-border p-3 print:hidden"
          open={open}
          // A plan is put together in several steps, each saved.
          data-stays-open
          data-testid="training-plan-change"
        >
          <summary className="cursor-pointer font-medium">
            {t(plans.items.length > 0 ? "training.plan.change" : "training.plan.choose")}
          </summary>
          <div className="mt-3 space-y-4">
            {plans.seriesHasPlan ? (
              <p className="max-w-prose text-sm">{t("training.plan.changeHint")}</p>
            ) : null}
            <PlanEditor
              clubId={activity.clubId}
              items={plans.items.map(({ version, note, newerVersionId }) => ({
                versionId: version.id,
                title: version.content.title,
                kind: version.kind,
                minutes: version.content.minutes,
                note,
                newerVersionId,
              }))}
              fields={{ activityId }}
              keep={{ edit: "1" }}
              q={stringOf(query.q)}
              group={group}
              all={stringOf(query.all) === "1"}
            />
            {plans.source === "activity" && plans.seriesHasPlan ? (
              <ActionForm action="training-plan-save">
                <input type="hidden" name="activityId" value={activityId} />
                <button
                  type="submit"
                  name="drop"
                  value="1"
                  className={secondaryButtonClass}
                  data-testid="training-plan-follow"
                >
                  {t("training.plan.followSeries")}
                </button>
              </ActionForm>
            ) : null}
            {activity.seriesId ? (
              <p className="text-sm">
                <a
                  href={`/activity-series/${activity.seriesId}/training-plan`}
                  className="text-accent underline"
                  data-testid="training-plan-series"
                >
                  {t("training.plan.changeSeries")}
                </a>
              </p>
            ) : null}
          </div>
        </details>
      ) : null}
    </article>
  );
}
