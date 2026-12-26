// SPDX-License-Identifier: AGPL-3.0-only
// An invoice or a credit note in the app (P3.7, ADR 0065) for the one who
// pays it: what is left to pay, "Betala" (the invoice's payment request,
// Swish when the club takes it), the account and reference to copy (a long
// press selects them), the lines with discounts, payments, reminders and
// the PDF. Shown from the cache at once (the open ones are prefetched);
// the PDF link needs a connection.

import { enumKey } from "@laganda/i18n";
import { Stack, useRouter } from "expo-router";
import { Linking, View } from "react-native";
import { useFormatter, useTranslations } from "use-intl";

import { useFeeInvoice, useFeeInvoicePdf } from "../../../../api/queries.ts";
import { useOnline } from "../../../../components/banners.tsx";
import { Copyable } from "../../../../components/copy-button.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import { payable, useInvoiceStateText } from "../../../../components/fees.ts";
import { useMoney } from "../../../../components/payments.ts";
import { PersonName } from "../../../../components/person-name.tsx";
import { useIdParam } from "../../../../components/route-id.ts";
import { Body, Button, Loading, Muted, Row, Screen, Section } from "../../../../components/ui.tsx";
import { useTheme } from "../../../../theme.ts";
import NotFound from "../../../+not-found.tsx";

export default function FeeInvoiceScreen() {
  const clubId = useIdParam("clubId");
  const invoiceId = useIdParam("invoiceId");
  if (!clubId || !invoiceId) return <NotFound />;
  return <Invoice clubId={clubId} invoiceId={invoiceId} />;
}

/** A calendar date as stored (no time zone shift). */
function useDay() {
  const format = useFormatter();
  return (iso: string) => format.dateTime(new Date(`${iso}T12:00:00Z`), { dateStyle: "medium" });
}

function Invoice({ clubId, invoiceId }: { clubId: string; invoiceId: string }) {
  const t = useTranslations();
  const theme = useTheme();
  const router = useRouter();
  const money = useMoney();
  const day = useDay();
  const stateText = useInvoiceStateText();
  const online = useOnline();
  const query = useFeeInvoice(clubId, invoiceId);
  const pdf = useFeeInvoicePdf(clubId, invoiceId);
  const invoice = query.data;
  if (!invoice) {
    if (query.isError)
      return (
        <Screen>
          <ErrorView error={query.error} onRetry={() => void query.refetch()} />
        </Screen>
      );
    return <Loading label={t("common.loading")} />;
  }
  const m = (minor: number) => money(minor, invoice.currency);
  const title = t(invoice.kind === "invoice" ? "fees.invoiceTitle" : "fees.creditNoteTitle", {
    number: invoice.number,
  });
  const openPdf = (reminderId: string | null) =>
    pdf.mutate(reminderId, { onSuccess: (link) => void Linking.openURL(link.url) });
  return (
    <Screen
      testID="fee-invoice-screen"
      refreshing={query.isRefetching}
      onRefresh={() => void query.refetch()}
    >
      <Stack.Screen options={{ title }} />
      <View style={{ gap: theme.space(1) }}>
        <Body style={{ fontWeight: "700", fontSize: theme.type.title }}>{title}</Body>
        <Muted>{`${invoice.clubName} · ${t("fees.issued", { date: day(invoice.issueDate) })}`}</Muted>
        <Muted>{t("fees.payer")}</Muted>
        <PersonName person={invoice.payer} />
        <Body style={{ fontWeight: "600" }} testID="fee-invoice-state">
          {stateText(invoice)}
        </Body>
      </View>
      {payable(invoice) ? <HowToPay invoice={invoice} /> : null}
      <Section title={t("fees.line.description")}>
        {invoice.lines.map((l, i) => (
          <Row key={l.id} last={i === invoice.lines.length - 1} testID="fee-invoice-line">
            <PersonName person={l.person} />
            <Body>{`${l.description} · ${m(l.amountMinor)}`}</Body>
            {l.discountMinor > 0 ? (
              <Muted testID="fee-line-discount">
                {t("fees.line.discount", {
                  base: m(l.baseMinor),
                  discount: m(l.discountMinor),
                  kinds: l.discounts.map((k) => t(enumKey("fees.discounts", k))).join(", "),
                })}
              </Muted>
            ) : null}
            {l.creditedMinor > 0 ? (
              <Muted>{t("fees.line.credited", { amount: m(l.creditedMinor) })}</Muted>
            ) : null}
          </Row>
        ))}
      </Section>
      <View style={{ gap: theme.space(0.5) }}>
        <Body>{`${t("fees.total")}: ${m(invoice.totalMinor)}`}</Body>
        {invoice.creditedMinor > 0 ? (
          <Muted>{`${t("fees.credited")}: ${m(invoice.creditedMinor)}`}</Muted>
        ) : null}
        {invoice.reminderFeeMinor > 0 ? (
          <Muted>{`${t("fees.reminderFee")}: ${m(invoice.reminderFeeMinor)}`}</Muted>
        ) : null}
        {invoice.paidMinor > 0 ? (
          <Muted>{`${t("fees.paid")}: ${m(invoice.paidMinor)}`}</Muted>
        ) : null}
        {invoice.kind === "invoice" ? (
          <Body style={{ fontWeight: "600" }} testID="fee-invoice-balance">
            {`${t("fees.balance")}: ${m(Math.max(invoice.balanceMinor, 0))}`}
          </Body>
        ) : null}
      </View>
      {invoice.credits ? (
        <Button
          kind="secondary"
          label={t("fees.creditsInvoice", { number: invoice.credits.number })}
          onPress={() => router.push(`/fees/${invoice.clubId}/${invoice.credits!.id}`)}
        />
      ) : null}
      {invoice.creditNotes.map((c) => (
        <Button
          key={c.id}
          kind="secondary"
          label={t("fees.creditNoteTitle", { number: c.number })}
          onPress={() => router.push(`/fees/${invoice.clubId}/${c.id}`)}
        />
      ))}
      {invoice.payments.length > 0 ? (
        <Section title={t("fees.payments")}>
          {invoice.payments.map((p, i) => (
            <Row key={p.id} last={i === invoice.payments.length - 1} testID="fee-invoice-payment">
              <Body>
                {`${day(p.paidOn)} · ${m(p.amountMinor)} · ${t(enumKey("fees.sources", p.source))}`}
              </Body>
            </Row>
          ))}
        </Section>
      ) : null}
      {invoice.reminders.length > 0 ? (
        <Section title={t("fees.reminders")}>
          {invoice.reminders.map((r, i) => (
            <Row
              key={r.id}
              last={i === invoice.reminders.length - 1}
              {...(r.pdfAvailable && online ? { onPress: () => openPdf(r.id) } : {})}
              testID="fee-invoice-reminder"
            >
              <Body>
                {t("fees.reminderLine", { step: r.step, sent: day(r.sentOn), due: day(r.dueDate) })}
              </Body>
            </Row>
          ))}
        </Section>
      ) : null}
      {invoice.pdfAvailable ? (
        <Button
          kind="secondary"
          label={t("fees.pdfLink")}
          disabled={!online || pdf.isPending}
          onPress={() => openPdf(null)}
          testID="fee-invoice-pdf"
        />
      ) : (
        <Muted>{t("fees.pdfPending")}</Muted>
      )}
    </Screen>
  );
}

/** "Betala" (the payment request) and the account and reference for a bank payment. */
type Loaded = NonNullable<ReturnType<typeof useFeeInvoice>["data"]>;

function HowToPay({ invoice }: { invoice: Loaded }) {
  const t = useTranslations();
  const theme = useTheme();
  const router = useRouter();
  const money = useMoney();
  const day = useDay();
  const requestId = invoice.paymentRequestId;
  return (
    <Section title={t("fees.howToPay")}>
      <View style={{ gap: theme.space(1), padding: theme.space(2) }} testID="fee-how-to-pay">
        {requestId ? (
          <Button
            label={t("fees.pay", { amount: money(invoice.balanceMinor, invoice.currency) })}
            onPress={() => router.push(`/payments/${invoice.clubId}/${requestId}`)}
            testID="fee-pay"
          />
        ) : null}
        {invoice.bankAccount && invoice.reference ? (
          <>
            <Muted>{t(enumKey("fees.pdf.accountKinds", invoice.bankAccount.kind))}</Muted>
            <Copyable
              text={invoice.bankAccount.display}
              what={t(enumKey("fees.pdf.accountKinds", invoice.bankAccount.kind))}
            >
              <Body testID="fee-bank-account" style={{ fontWeight: "600" }} selectable>
                {invoice.bankAccount.display}
              </Body>
            </Copyable>
            <Muted>{t("fees.referenceLabel")}</Muted>
            <Copyable text={invoice.reference} what={t("fees.referenceLabel")}>
              <Body testID="fee-reference" style={{ fontWeight: "600" }} selectable>
                {invoice.reference}
              </Body>
            </Copyable>
            <Muted>{`${t("fees.dueDate")}: ${day(invoice.dueDate)}`}</Muted>
            <Muted>{t("fees.referenceHint")}</Muted>
          </>
        ) : null}
      </View>
    </Section>
  );
}
