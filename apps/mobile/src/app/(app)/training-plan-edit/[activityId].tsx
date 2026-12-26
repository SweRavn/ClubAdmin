// SPDX-License-Identifier: AGPL-3.0-only
// Choosing an activity's training plan (P3.13 part B): move a part, take it
// out, add one from the club's library or write one. Each tap is saved at
// once, for this time only; it needs a connection. Notes and the series'
// plan are changed on the web.
import { enumKey, profileName } from "@laganda/i18n";
import { shippedKeyOf, TRAINING_PLANS_MAX } from "@laganda/shared";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { useActivity, useGroup } from "../../../api/queries.ts";
import {
  planItems,
  usePutTrainingPlans,
  useTrainingItems,
  useTrainingPlans,
} from "../../../api/training.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { FormError, formErrorsOf, TextField, useOnline } from "../../../components/form.tsx";
import { useIdParam } from "../../../components/route-id.ts";
import {
  PlanGone,
  plansOffered,
  usePlanTexts,
  useTrainingFacts,
} from "../../../components/training-plan.tsx";
import {
  Body,
  Button,
  LinkButton,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../components/ui.tsx";
import NotFound from "../../+not-found.tsx";

/** A search is sent when the typing has paused. */
const PAUSE_MS = 300;

export default function EditTrainingPlanScreen() {
  const activityId = useIdParam("activityId");
  if (!activityId) return <NotFound />;
  return <Editor activityId={activityId} />;
}

function Editor({ activityId }: { activityId: string }) {
  const t = useTranslations();
  const online = useOnline();
  const texts = usePlanTexts();
  const factsOf = useTrainingFacts();
  const activity = useActivity(activityId);
  const plans = useTrainingPlans(activityId, activity.data?.canPlan === true);
  const save = usePutTrainingPlans(activityId);
  const [search, setSearch] = useState("");
  const [sent, setSent] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSent(search), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [search]);
  const offered = activity.data !== undefined && plansOffered(activity.data);
  // First what is for the group's sport; everything when asked, or when there is none of it.
  const [all, setAll] = useState(false);
  const group = useGroup(activity.data?.groups?.[0]?.id ?? "", offered).data;
  const sport = group?.profile ? shippedKeyOf(group.profile, group.sport) : null;
  const own = useTrainingItems(
    activity.data?.clubId ?? "",
    sent,
    offered && sport !== null && !all,
    sport,
  );
  const narrowed = sport !== null && !all && (own.data?.items.length ?? 0) > 0;
  const every = useTrainingItems(
    activity.data?.clubId ?? "",
    sent,
    offered && (sport === null || all || own.data?.items.length === 0),
  );
  const found = narrowed ? own : every;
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
  const { items, source, seriesHasPlan } = plans.data;
  const rows = planItems(plans.data);
  const busy = !online || save.isPending;
  const full = items.length >= TRAINING_PLANS_MAX;
  /** The plan with the row at `from` at another place, or taken out. */
  const change = (from: number, to: number | null) => {
    const next = [...rows];
    const [row] = next.splice(from, 1);
    if (row && to !== null) next.splice(to, 0, row);
    save.mutate(next);
  };
  const button = (
    i: number,
    name: "up" | "down" | "remove",
    sign: string,
    label: string,
    to: number | null,
  ) => (
    <Button
      kind="secondary"
      label={sign}
      accessibilityLabel={label}
      disabled={busy}
      onPress={() => change(i, to)}
      testID={`plan-${name}-${i}`}
    />
  );
  return (
    <Screen testID="training-plan-edit-screen">
      {online ? null : <Muted testID="needs-connection">{t("training.plan.needsNetwork")}</Muted>}
      <FormError errors={formErrorsOf(save.error)} />
      <Section title={activity.data.title}>
        <PlanGone count={plans.data.gone} />
        {items.length === 0 && !plans.data.gone ? (
          <Muted>{texts.source(plans.data) ?? t("training.plan.none")}</Muted>
        ) : null}
        {items.map(({ version, note, newerVersionId }, i) => {
          const { title } = version.content;
          return (
            <Row key={`${version.id}.${i}`} last={i === items.length - 1} testID={`plan-row-${i}`}>
              <Body style={{ fontWeight: "600" }}>{title}</Body>
              {note ? <Muted>{note}</Muted> : null}
              {newerVersionId ? (
                <>
                  <Muted>{t("training.plan.newer", { title })}</Muted>
                  <Button
                    kind="secondary"
                    label={t("training.useNewer")}
                    disabled={busy}
                    onPress={() =>
                      save.mutate(
                        rows.map((r, j) => (j === i ? { ...r, versionId: newerVersionId } : r)),
                      )
                    }
                    testID={`plan-newer-${i}`}
                  />
                </>
              ) : null}
              <View style={{ flexDirection: "row", gap: 8 }}>
                {i > 0 ? button(i, "up", "↑", t("training.up", { title }), i - 1) : null}
                {i < items.length - 1
                  ? button(i, "down", "↓", t("training.down", { title }), i + 1)
                  : null}
                {button(i, "remove", "×", t("training.plan.remove", { title }), null)}
              </View>
            </Row>
          );
        })}
        {seriesHasPlan || source === "series" ? (
          <Muted>{t("training.plan.changeHint")}</Muted>
        ) : null}
        {source === "activity" && seriesHasPlan ? (
          <Button
            kind="secondary"
            label={t("training.plan.followSeries")}
            disabled={busy}
            onPress={() => save.mutate(null)}
            testID="plan-follow-series"
          />
        ) : null}
      </Section>
      {offered && full ? (
        <Muted>{t("training.plan.full", { max: TRAINING_PLANS_MAX })}</Muted>
      ) : null}
      {offered && !full ? (
        <>
          <Section title={t("training.plan.add")}>
            <TextField
              label={t("training.plan.search")}
              name="search"
              value={search}
              onChange={setSearch}
              maxLength={100}
            />
            {narrowed ? (
              <>
                <Muted testID="plan-sport">
                  {t("training.plan.onlySport", {
                    name: profileName(t, { key: sport, name: sport }),
                  })}
                </Muted>
                <LinkButton
                  label={t("training.plan.allSports")}
                  onPress={() => setAll(true)}
                  testID="plan-all-sports"
                />
              </>
            ) : null}
            {(found.data?.items ?? []).map((item, i, list) => (
              <Row
                key={item.id}
                last={i === list.length - 1}
                accessibilityLabel={t("training.addNamed", { title: item.title })}
                testID={`plan-add-${item.id}`}
                {...(busy
                  ? {}
                  : {
                      onPress: () =>
                        save.mutate([...rows, { versionId: item.versionId, note: null }]),
                    })}
              >
                <Body>{item.title}</Body>
                <Muted>
                  {[
                    t(enumKey("training.kinds", item.kind)),
                    item.status === "draft" ? t("training.statuses.draft") : null,
                    factsOf(item),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Muted>
              </Row>
            ))}
            {found.data?.items.length === 0 ? (
              <Muted>{t("training.plan.nothingFound")}</Muted>
            ) : null}
            <Muted>{t("training.plan.addHint")}</Muted>
          </Section>
          <Button
            kind="secondary"
            label={t("training.plan.write")}
            disabled={!online}
            onPress={() => router.push(`/training-exercise/${activityId}`)}
            testID="write-exercise"
          />
        </>
      ) : null}
    </Screen>
  );
}
