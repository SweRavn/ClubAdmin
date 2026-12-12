// SPDX-License-Identifier: AGPL-3.0-only
// A group's team cash desk (P3.8): the balance, "Ny insättning", "Ny utgift"
// and "Be om lagbidrag" for its keepers, the latest entries with their
// receipt mark (and those still waiting in the outbox), and the
// contributions. Other leaders and the treasurer read it. Cached first: the
// group page has prefetched it.

import { ApiError } from "@clubadmin/api-client";
import { router, Stack } from "expo-router";
import { View } from "react-native";
import { useLocale, useTranslations } from "use-intl";

import {
  type GroupCashDesk,
  useCashDeskContributions,
  useCashDeskEntries,
  useGroupCashDesk,
} from "../../../../api/cash-desks.ts";
import { usePendingWrites } from "../../../../api/outbox.ts";
import { useGroup } from "../../../../api/queries.ts";
import {
  CashEntryRow,
  categoryLabel,
  ContributionRow,
  PendingEntryRow,
  useCalendarDate,
  useCashMoney,
} from "../../../../components/cash-desks.tsx";
import { DataAge } from "../../../../components/data-age.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import { useIdParam } from "../../../../components/route-id.ts";
import {
  Body,
  Button,
  EmptyState,
  Loading,
  Muted,
  Screen,
  Section,
} from "../../../../components/ui.tsx";
import { useTheme } from "../../../../theme.ts";
import NotFound from "../../../+not-found.tsx";

export default function CashDeskScreen() {
  const groupId = useIdParam("groupId");
  if (!groupId) return <NotFound />;
  return <CashDeskLoader groupId={groupId} />;
}

function CashDeskLoader({ groupId }: { groupId: string }) {
  const t = useTranslations();
  const group = useGroup(groupId);
  const desk = useGroupCashDesk(group.data?.clubId ?? "", groupId);
  if (!group.data || desk.data === undefined) {
    const error = group.error ?? desk.error;
    if (error instanceof ApiError && error.status === 404 && group.data) {
      return (
        <Screen testID="cash-desk-screen">
          <Stack.Screen options={{ title: t("cashDesks.groupTitle") }} />
          <EmptyState title={t("cashDesks.noDesk")} />
        </Screen>
      );
    }
    if (error)
      return (
        <Screen>
          <ErrorView
            error={error}
            onRetry={() => void (group.isError ? group.refetch() : desk.refetch())}
          />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  return (
    <CashDesk
      clubId={group.data.clubId}
      groupId={groupId}
      view={desk.data}
      refreshing={desk.isRefetching}
      onRefresh={() => void desk.refetch()}
      updatedAt={desk.dataUpdatedAt}
    />
  );
}

function CashDesk({
  clubId,
  groupId,
  view,
  refreshing,
  onRefresh,
  updatedAt,
}: {
  clubId: string;
  groupId: string;
  view: GroupCashDesk;
  refreshing: boolean;
  onRefresh: () => void;
  updatedAt: number;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const locale = useLocale();
  const money = useCashMoney();
  const date = useCalendarDate();
  const { desk } = view;
  const entries = useCashDeskEntries(clubId, desk.id);
  const contributions = useCashDeskContributions(clubId, desk.id);
  const pending = usePendingWrites().flatMap((w) =>
    w.kind === "cashDeskEntry" && w.deskId === desk.id ? [w] : [],
  );
  const keeper = view.canManage && desk.status === "active";
  const categories = new Map(view.categories.map((c) => [c.id, c.names]));
  const items = entries.data?.items ?? [];
  const contributionList = contributions.data?.items ?? [];
  return (
    <Screen
      testID="cash-desk-screen"
      refreshing={refreshing}
      onRefresh={() => {
        onRefresh();
        void entries.refetch();
        void contributions.refetch();
      }}
    >
      <Stack.Screen options={{ title: t("cashDesks.groupTitle") }} />
      <DataAge updatedAt={updatedAt} />
      <View style={{ gap: theme.space(1) }}>
        <Muted>{desk.name}</Muted>
        <Muted>{t("cashDesks.balance")}</Muted>
        <Body style={{ fontSize: theme.type.title, fontWeight: "700" }} testID="cash-desk-balance">
          {money(desk.balanceMinor, desk.currency)}
        </Body>
        {desk.heldMinor > 0 ? (
          <Muted testID="cash-desk-held">
            {t("cashDesks.heldTotal", { amount: money(desk.heldMinor, desk.currency) })}
          </Muted>
        ) : null}
        {view.lastReconciliation ? (
          <Muted>
            {t("cashDesks.reconciledThrough", {
              date: date(view.lastReconciliation.throughDate),
              difference: money(view.lastReconciliation.differenceMinor, desk.currency),
            })}
          </Muted>
        ) : null}
        {desk.status === "closed" ? <Muted>{t("cashDesks.closedDesk")}</Muted> : null}
      </View>
      {keeper ? (
        <View style={{ gap: theme.space(2) }}>
          <Button
            label={t("cashDesks.app.newCost")}
            onPress={() => router.push(`/cash-desk/${groupId}/entry?kind=cost`)}
            testID="cash-desk-new-cost"
          />
          <Button
            label={t("cashDesks.app.newDeposit")}
            kind="secondary"
            onPress={() => router.push(`/cash-desk/${groupId}/entry?kind=deposit`)}
            testID="cash-desk-new-deposit"
          />
          <Button
            label={t("cashDesks.contributions.ask")}
            kind="secondary"
            onPress={() => router.push(`/cash-desk/${groupId}/contribute`)}
            testID="cash-desk-ask"
          />
        </View>
      ) : (
        <Muted testID="cash-desk-read-only">{t("cashDesks.app.readOnly")}</Muted>
      )}
      <Section title={t("cashDesks.app.latest")} testID="cash-desk-entries">
        {pending.map((w, i) => (
          <PendingEntryRow
            key={w.key}
            text={w.entry.text}
            amountMinor={w.entry.amountMinor}
            currency={desk.currency}
            kind={w.entry.kind}
            receipts={w.receipts.length}
            last={i === pending.length - 1 && items.length === 0}
          />
        ))}
        {items.length === 0 && pending.length === 0 ? (
          entries.isError ? (
            <ErrorView error={entries.error} onRetry={() => void entries.refetch()} />
          ) : (
            <Muted>{entries.data ? t("cashDesks.noEntries") : t("common.loading")}</Muted>
          )
        ) : null}
        {items.map((e, i) => (
          <CashEntryRow
            key={e.id}
            entry={e}
            category={categoryLabel(e.categoryId ? categories.get(e.categoryId) : null, locale)}
            last={i === items.length - 1}
          />
        ))}
      </Section>
      <Section title={t("cashDesks.contributions.title")} testID="cash-desk-contributions">
        {contributionList.length === 0 ? (
          <Muted>{t("cashDesks.contributions.none")}</Muted>
        ) : (
          contributionList.map((c, i) => (
            <ContributionRow
              key={c.id}
              contribution={c}
              last={i === contributionList.length - 1}
              onPress={() =>
                router.push(`/cash-desk/${groupId}/contributions/${c.id}?deskId=${desk.id}`)
              }
            />
          ))
        )}
      </Section>
    </Screen>
  );
}
