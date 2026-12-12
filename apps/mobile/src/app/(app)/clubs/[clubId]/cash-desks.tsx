// SPDX-License-Identifier: AGPL-3.0-only
// The treasurer's overview of the club's team cash desks in the app (P3.8):
// read only (balance, held, missing receipts, the last reconciliation per
// desk, and the totals). Creating desks, transfers and reconciling are on
// the web. A desk opens the group's desk screen.

import { router, Stack } from "expo-router";
import { useTranslations } from "use-intl";

import { useCashDeskOverview } from "../../../../api/cash-desks.ts";
import { useCalendarDate, useCashMoney } from "../../../../components/cash-desks.tsx";
import { DataAge } from "../../../../components/data-age.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import { useIdParam } from "../../../../components/route-id.ts";
import {
  Body,
  EmptyState,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../../components/ui.tsx";
import NotFound from "../../../+not-found.tsx";

export default function CashDesksScreen() {
  const clubId = useIdParam("clubId");
  if (!clubId) return <NotFound />;
  return <CashDesks clubId={clubId} />;
}

function CashDesks({ clubId }: { clubId: string }) {
  const t = useTranslations();
  const money = useCashMoney();
  const date = useCalendarDate();
  const overview = useCashDeskOverview(clubId);
  if (!overview.data) {
    if (overview.isError)
      return (
        <Screen>
          <ErrorView error={overview.error} onRetry={() => void overview.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  const { items, totals } = overview.data;
  return (
    <Screen
      testID="cash-desks-screen"
      refreshing={overview.isRefetching}
      onRefresh={() => void overview.refetch()}
    >
      <Stack.Screen options={{ title: t("cashDesks.title") }} />
      <DataAge updatedAt={overview.dataUpdatedAt} />
      {totals.map((x) => (
        <Body key={x.currency} testID="cash-desks-total">
          {[
            t("cashDesks.totalDesks", { count: x.desks }),
            money(x.balanceMinor, x.currency),
            x.heldMinor > 0
              ? t("cashDesks.heldTotal", { amount: money(x.heldMinor, x.currency) })
              : "",
          ]
            .filter(Boolean)
            .join(" · ")}
        </Body>
      ))}
      <Muted>{t("cashDesks.app.webOnly")}</Muted>
      {items.length === 0 ? (
        <EmptyState title={t("cashDesks.empty")} />
      ) : (
        <Section title={t("cashDesks.title")}>
          {items.map((row, i) => (
            <Row
              key={row.desk.id}
              last={i === items.length - 1}
              onPress={() => router.push(`/cash-desk/${row.desk.groupId}`)}
              accessibilityLabel={row.desk.name}
            >
              <Body style={{ fontWeight: "600" }}>{row.desk.name}</Body>
              <Muted testID="cash-desks-balance">
                {[
                  money(row.desk.balanceMinor, row.desk.currency),
                  row.desk.heldMinor > 0
                    ? t("cashDesks.heldTotal", {
                        amount: money(row.desk.heldMinor, row.desk.currency),
                      })
                    : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Muted>
              {row.missingReceipts > 0 ? (
                <Muted testID="cash-desks-missing">
                  {t("cashDesks.app.missingCount", { count: row.missingReceipts })}
                </Muted>
              ) : null}
              <Muted>
                {row.lastReconciliation
                  ? t("cashDesks.reconciledThrough", {
                      date: date(row.lastReconciliation.throughDate),
                      difference: money(row.lastReconciliation.differenceMinor, row.desk.currency),
                    })
                  : t("cashDesks.notReconciled")}
              </Muted>
            </Row>
          ))}
        </Section>
      )}
    </Screen>
  );
}
