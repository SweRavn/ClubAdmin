// SPDX-License-Identifier: AGPL-3.0-only
// Training plans on activities and series (P3.13 part B, ADR 0078): the plan
// as a few lines on the activity's page; its editor is plan-editor.tsx. Only
// leaders get here.
import {
  type ActivityDetail,
  type ActivityTrainingPlans,
  trainingVersionMinutes,
} from "@laganda/shared";
import { LinkButton } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { getActivityTrainingPlans } from "../server/data.ts";

type T = Awaited<ReturnType<typeof getTranslations<never>>>;

export const activityMinutes = (activity: Pick<ActivityDetail, "startsAt" | "endsAt">): number =>
  Math.round((Date.parse(activity.endsAt) - Date.parse(activity.startsAt)) / 60_000);

/** "60 av 90 minuter planerade": the plan's parts against the activity's length. */
export function planLength(
  t: T,
  plans: ActivityTrainingPlans,
  activity: Pick<ActivityDetail, "startsAt" | "endsAt" | "allDay">,
): string | null {
  const minutes = plans.items.reduce((sum, i) => sum + trainingVersionMinutes(i.version), 0);
  if (minutes === 0) return null;
  return activity.allDay
    ? t("training.planned", { minutes })
    : t("training.plannedOf", { minutes, length: activityMinutes(activity) });
}

/** Whose plan it is, when that is not obvious. */
export function planSource(t: T, plans: ActivityTrainingPlans): string | null {
  if (plans.source === "series") return t("training.plan.fromSeries");
  if (plans.source !== "activity" || !plans.seriesHasPlan) return null;
  return t(
    plans.items.length > 0 || plans.gone ? "training.plan.own" : "training.plan.noneThisTime",
  );
}

/** What other clubs shared and have taken back since it was chosen (part C). */
export async function PlanGone({ count = 0 }: { count?: number | undefined }) {
  if (count === 0) return null;
  const t = await getTranslations();
  return (
    <p className="max-w-prose text-sm" data-testid="training-plan-gone">
      {t("training.plan.gone", { count })}
    </p>
  );
}

/** The plan on the activity's page, for its leaders. */
export async function ActivityPlanSummary({ activity }: { activity: ActivityDetail }) {
  if (!activity.canPlan) return null;
  const offered = (activity.tools ?? []).includes("training_plans");
  const [t, plans] = await Promise.all([getTranslations(), getActivityTrainingPlans(activity.id)]);
  // What was chosen before the tool was turned off can still be read.
  if (!plans || (plans.items.length === 0 && !plans.gone && !offered)) return null;
  const page = `/activities/${activity.id}/training-plan`;
  const length = planLength(t, plans, activity);
  const source = planSource(t, plans);
  return (
    <section
      aria-labelledby="training-plan"
      className="space-y-2"
      data-testid="activity-training-plan"
    >
      <h2 id="training-plan" className="flex flex-wrap items-baseline gap-2 text-lg font-semibold">
        {t("training.plan.title")}
        {length ? <span className="text-sm font-normal text-muted">{length}</span> : null}
      </h2>
      {plans.items.length > 0 ? (
        <ol className="space-y-1">
          {plans.items.map(({ version, note }, i) => (
            <li key={`${version.id}.${i}`} data-testid="activity-plan-item">
              <span className="font-medium">{version.content.title}</span>
              {note ? <span className="block text-sm">{note}</span> : null}
            </li>
          ))}
        </ol>
      ) : plans.source === null ? (
        <p className="text-sm text-muted">{t("training.plan.none")}</p>
      ) : null}
      <PlanGone count={plans.gone} />
      {source ? <p className="text-sm text-muted">{source}</p> : null}
      <p>
        <LinkButton
          href={plans.items.length > 0 ? page : `${page}?edit=1`}
          data-testid="training-plan-open"
        >
          {t(plans.items.length > 0 ? "training.plan.open" : "training.plan.choose")}
        </LinkButton>
      </p>
    </section>
  );
}
