// SPDX-License-Identifier: AGPL-3.0-only
// Settings → "Mina betalningar" (P3.6, ADR 0064): my and my children's
// payment requests across my clubs, open ones first; each opens the request
// with "Betala med Swish" or its receipt. Shown from the cache at once.

import { Stack, useRouter } from "expo-router";
import { useTranslations } from "use-intl";

import { type MyPayment, useMyPayments } from "../../../api/queries.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { useMoney, usePaymentStateText } from "../../../components/payments.ts";
import { PersonName } from "../../../components/person-name.tsx";
import { Body, Loading, Muted, Row, Screen, Section } from "../../../components/ui.tsx";

export default function MyPaymentsScreen() {
  const t = useTranslations();
  const payments = useMyPayments();
  if (!payments.data) {
    if (payments.isError)
      return (
        <Screen>
          <ErrorView error={payments.error} onRetry={() => void payments.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  const items = payments.data.items;
  const open = items.filter((r) => r.status === "open");
  const paid = items.filter((r) => r.status === "paid");
  const other = items.filter((r) => r.status !== "open" && r.status !== "paid");
  return (
    <Screen
      testID="my-payments-screen"
      refreshing={payments.isRefetching}
      onRefresh={() => void payments.refetch()}
    >
      <Stack.Screen options={{ title: t("payments.title") }} />
      <Muted>{t("payments.intro")}</Muted>
      {items.length === 0 ? <Muted testID="payments-empty">{t("payments.empty")}</Muted> : null}
      <Requests title={t("payments.openSection")} items={open} />
      <Requests title={t("payments.doneSection")} items={paid} />
      <Requests title={t("payments.otherSection")} items={other} />
    </Screen>
  );
}

function Requests({ title, items }: { title: string; items: readonly MyPayment[] }) {
  const router = useRouter();
  const money = useMoney();
  const stateText = usePaymentStateText();
  if (items.length === 0) return null;
  return (
    <Section title={title}>
      {items.map((r, i) => (
        <Row
          key={r.id}
          last={i === items.length - 1}
          onPress={() => router.push(`/payments/${r.clubId}/${r.id}`)}
          accessibilityLabel={r.description}
          testID={`payment-request-${r.id}`}
        >
          <Body style={{ fontWeight: "600" }}>{r.description}</Body>
          <PersonName person={r.person} />
          <Muted testID="payment-request-state">
            {`${money(r.amountMinor, r.currency)} · ${stateText(r)}`}
          </Muted>
        </Row>
      ))}
    </Section>
  );
}
