// SPDX-License-Identifier: AGPL-3.0-only
// Settings → "Avgifter och betalningar" (P3.6, P3.7; ADR 0064, 0065): my and
// my children's invoices and payment requests across my clubs, what is left
// to pay first; an invoice opens with "Betala" and the reference for the
// bank, a request with "Betala med Swish" or its receipt. An invoice's own
// request is shown as the invoice. Shown from the cache at once.

import { Stack, useRouter } from "expo-router";
import { useTranslations } from "use-intl";

import {
  type FeeInvoiceSummary,
  type MyPayment,
  useMyFees,
  useMyPayments,
} from "../../../api/queries.ts";
import { ErrorView } from "../../../components/error-view.tsx";
import { payable, useInvoiceStateText } from "../../../components/fees.ts";
import { useMoney, usePaymentStateText, usePaymentTitle } from "../../../components/payments.ts";
import { PersonName } from "../../../components/person-name.tsx";
import { Body, Loading, Muted, Row, Screen, Section } from "../../../components/ui.tsx";

export default function MyPaymentsScreen() {
  const t = useTranslations();
  const payments = useMyPayments();
  const fees = useMyFees();
  const money = useMoney();
  if (!payments.data || !fees.data) {
    const failed = payments.isError ? payments : fees.isError ? fees : null;
    if (failed)
      return (
        <Screen>
          <ErrorView error={failed.error} onRetry={() => void failed.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  const items = payments.data.items.filter((r) => r.purpose !== "invoice");
  const invoices = fees.data.items;
  // What an app update finds in the phone's cache may lack them.
  const credits = fees.data.credits ?? [];
  const open = items.filter((r) => r.status === "open");
  const paid = items.filter((r) => r.status === "paid");
  const other = items.filter((r) => r.status !== "open" && r.status !== "paid");
  const refresh = () => {
    void payments.refetch();
    void fees.refetch();
  };
  return (
    <Screen
      testID="my-payments-screen"
      refreshing={payments.isRefetching || fees.isRefetching}
      onRefresh={refresh}
    >
      <Stack.Screen options={{ title: t("payments.title") }} />
      <Muted>{t("payments.intro")}</Muted>
      {items.length === 0 && invoices.length === 0 && credits.length === 0 ? (
        <Muted testID="payments-empty">{t("payments.empty")}</Muted>
      ) : null}
      {/* What a club owes the payer (P3.9): taken off the next invoice. */}
      {credits.length > 0 ? (
        <Section title={t("fees.credits.title")}>
          {credits.map((c, i) => (
            <Row
              key={`${c.clubId}:${c.payer.id}`}
              last={i === credits.length - 1}
              testID="fee-credit"
            >
              <Body style={{ fontWeight: "600" }}>
                {`${money(c.amountMinor, c.currency)} · ${c.clubName}`}
              </Body>
              <PersonName person={c.payer} />
              <Muted>{t("fees.credits.mineHint")}</Muted>
            </Row>
          ))}
        </Section>
      ) : null}
      <Invoices title={t("fees.toPaySection")} items={invoices.filter(payable)} />
      <Requests title={t("payments.openSection")} items={open} />
      <Requests title={t("payments.doneSection")} items={paid} />
      <Requests title={t("payments.otherSection")} items={other} />
      <Invoices title={t("fees.settledSection")} items={invoices.filter((i) => !payable(i))} />
    </Screen>
  );
}

function Invoices({ title, items }: { title: string; items: readonly FeeInvoiceSummary[] }) {
  const t = useTranslations();
  const router = useRouter();
  const money = useMoney();
  const stateText = useInvoiceStateText();
  if (items.length === 0) return null;
  return (
    <Section title={title}>
      {items.map((i, n) => {
        const name = t(i.kind === "invoice" ? "fees.invoiceTitle" : "fees.creditNoteTitle", {
          number: i.number,
        });
        return (
          <Row
            key={i.id}
            last={n === items.length - 1}
            onPress={() => router.push(`/fees/${i.clubId}/${i.id}`)}
            accessibilityLabel={name}
            testID={`fee-invoice-${i.id}`}
          >
            <Body style={{ fontWeight: "600" }}>{`${name} · ${i.clubName}`}</Body>
            {i.people.map((p) => (
              <PersonName key={p.id} person={p} />
            ))}
            <Muted testID="fee-invoice-state">
              {`${money(payable(i) ? i.balanceMinor : i.totalMinor, i.currency)} · ${stateText(i)}`}
            </Muted>
          </Row>
        );
      })}
    </Section>
  );
}

function Requests({ title, items }: { title: string; items: readonly MyPayment[] }) {
  const router = useRouter();
  const money = useMoney();
  const stateText = usePaymentStateText();
  const titleOf = usePaymentTitle();
  if (items.length === 0) return null;
  return (
    <Section title={title}>
      {items.map((r, i) => (
        <Row
          key={r.id}
          last={i === items.length - 1}
          onPress={() => router.push(`/payments/${r.clubId}/${r.id}`)}
          accessibilityLabel={titleOf(r)}
          testID={`payment-request-${r.id}`}
        >
          <Body style={{ fontWeight: "600" }}>{titleOf(r)}</Body>
          <PersonName person={r.person} />
          <Muted testID="payment-request-state">
            {`${money(r.amountMinor, r.currency)} · ${stateText(r)}`}
          </Muted>
        </Row>
      ))}
    </Section>
  );
}
