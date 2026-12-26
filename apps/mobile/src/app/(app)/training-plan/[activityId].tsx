// SPDX-License-Identifier: AGPL-3.0-only
// An activity's training plan to read in the hall (P3.13 part B): large
// text, a tap for each exercise, the same without coverage.
import { router } from "expo-router";
import { useTranslations } from "use-intl";

import { useActivity } from "../../../api/queries.ts";
import { usePlanPictures, useTrainingPlans } from "../../../api/training.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import {
  PlanGone,
  PlanItem,
  plansOffered,
  usePlanTexts,
} from "../../../components/training-plan.tsx";
import { Button, Heading, Loading, Muted, Screen } from "../../../components/ui.tsx";
import NotFound from "../../+not-found.tsx";

export default function TrainingPlanScreen() {
  const activityId = useIdParam("activityId");
  if (!activityId) return <NotFound />;
  return <Plan activityId={activityId} />;
}

function Plan({ activityId }: { activityId: string }) {
  const t = useTranslations();
  const texts = usePlanTexts();
  const activity = useActivity(activityId);
  const plans = useTrainingPlans(activityId, activity.data?.canPlan === true);
  const kept = usePlanPictures(plans.data);
  const failed = activity.data ? plans : activity;
  if (activity.data && !activity.data.canPlan) return <NotFound />;
  if (!activity.data || !plans.data)
    return failed.isError ? (
      <Screen>
        <ErrorView error={failed.error} onRetry={() => void failed.refetch()} />
      </Screen>
    ) : (
      <Loading label={t("common.loading")} />
    );
  const { items, gone = 0 } = plans.data;
  const lines = [
    texts.length(plans.data, activity.data),
    texts.source(plans.data) ?? (items.length === 0 && gone === 0 ? t("training.plan.none") : null),
    t("training.plan.leadersOnly"),
  ].filter((line) => line !== null);
  return (
    <Screen
      testID="training-plan-screen"
      refreshing={plans.isRefetching}
      onRefresh={() => void plans.refetch()}
    >
      <Heading>{activity.data.title}</Heading>
      {lines.map((line) => (
        <Muted key={line}>{line}</Muted>
      ))}
      <PlanGone count={gone} />
      {items.map((item, i) => (
        <PlanItem key={`${item.version.id}.${i}`} item={item} kept={kept} />
      ))}
      {plansOffered(activity.data) || items.length > 0 ? (
        <Button
          kind="secondary"
          label={t(items.length > 0 ? "training.plan.change" : "training.plan.choose")}
          onPress={() => router.push(`/training-plan-edit/${activityId}`)}
          testID="edit-training-plan"
        />
      ) : null}
    </Screen>
  );
}
