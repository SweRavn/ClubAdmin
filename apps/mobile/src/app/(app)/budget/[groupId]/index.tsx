// SPDX-License-Identifier: AGPL-3.0-only
// A group's budget (P3.10, ADR 0076): the adopted budget with its outcome,
// the group with those below it, for its leaders; whoever keeps its cash
// desk also gets the club's drafts to fill in. Cached first: the group page
// has prefetched it.

import { enumKey } from "@laganda/i18n";
import { router, Stack } from "expo-router";
import { View } from "react-native";
import { useTranslations } from "use-intl";

import { useGroupBudget } from "../../../../api/budgets.ts";
import { FollowUpLines, useWholeAmount } from "../../../../components/budgets.tsx";
import { useCalendarDate } from "../../../../components/cash-desks.tsx";
import { DataAge } from "../../../../components/data-age.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import { useIdParam } from "../../../../components/route-id.ts";
import {
  Body,
  Button,
  EmptyState,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../../components/ui.tsx";
import { useTheme } from "../../../../theme.ts";
import NotFound from "../../../+not-found.tsx";

export default function BudgetScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <GroupBudgetView groupId={groupId} />;
}

function GroupBudgetView({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const theme = useTheme();
  const date = useCalendarDate();
  const whole = useWholeAmount();
  const budget = useGroupBudget(groupId);
  if (!budget.data) {
    if (budget.error) {
      return (
        <Screen>
          <ErrorView error={budget.error} onRetry={() => void budget.refetch()} />
        </Screen>
      );
    }
    return <Loading label={t("common.loading")} />;
  }
  const { followUp, drafts } = budget.data;
  return (
    <Screen
      testID="budget-screen"
      refreshing={budget.isRefetching}
      onRefresh={() => void budget.refetch()}
    >
      <Stack.Screen options={{ title: t("budgets.title") }} />
      <DataAge updatedAt={budget.dataUpdatedAt} />
      {drafts.length > 0 ? (
        <View style={{ gap: theme.space(2) }}>
          <Muted>{t("budgets.draftsHelp")}</Muted>
          {drafts.map((d) => (
            <Button
              key={d.versionId}
              label={t("budgets.app.fill", { name: d.name })}
              kind="secondary"
              onPress={() => router.push(`/budget/${groupId}/lines?versionId=${d.versionId}`)}
              testID="budget-draft"
            />
          ))}
        </View>
      ) : null}
      {followUp ? (
        <>
          <View>
            <Body style={{ fontSize: theme.type.title, fontWeight: "700" }} testID="budget-name">
              {followUp.name}
            </Body>
            <Muted>{followUp.scope.name}</Muted>
            <Muted>
              {t("budgets.version", { number: followUp.version.number })} ·{" "}
              {t(enumKey("budgets.statuses", followUp.version.status))}
              {followUp.version.adoptedOn ? ` ${date(followUp.version.adoptedOn)}` : ""}
            </Muted>
          </View>
          <FollowUpLines view={followUp} />
          {followUp.nodes.length > 0 ? (
            <Section title={t("budgets.groups")} testID="budget-groups">
              {followUp.nodes.map((n, i) => (
                <Row key={n.id} last={i === followUp.nodes.length - 1}>
                  <Body>{n.name}</Body>
                  <Muted>
                    {t("budgets.nodeFigures", {
                      income: whole(n.income.outcomeMinor),
                      incomeBudget: whole(n.income.budgetMinor),
                      cost: whole(n.cost.outcomeMinor),
                      costBudget: whole(n.cost.budgetMinor),
                    })}
                  </Muted>
                </Row>
              ))}
            </Section>
          ) : null}
        </>
      ) : (
        <EmptyState title={t("budgets.noneAdopted")} />
      )}
    </Screen>
  );
}
