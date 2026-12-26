// SPDX-License-Identifier: AGPL-3.0-only
// A payment request in the app (P3.6, ADR 0064): what it is for, the amount
// and its state; "Betala med Swish" starts the payment and switches to the
// Swish app (its app switch link), and the status is asked again on return
// and every two seconds for at most two minutes while it is pending. Once
// paid, the receipt. Shown from the cache at once; paying needs a
// connection.

import { ApiError } from "@laganda/api-client";
import { enumKey } from "@laganda/i18n";
import { PAYMENT_PENDING_POLL_SECONDS } from "@laganda/shared";
import { Stack } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { AppState, Linking, View } from "react-native";
import { useFormatter, useTranslations } from "use-intl";

import {
  type PaymentRequest,
  usePayment,
  usePaymentReceipt,
  usePaymentRequest,
} from "../../../../api/queries.ts";
import { useOnline } from "../../../../components/banners.tsx";
import { Copyable } from "../../../../components/copy-button.tsx";
import { ErrorView } from "../../../../components/error-view.tsx";
import { useMoney, usePaymentStateText, usePaymentTitle } from "../../../../components/payments.ts";
import { PersonName } from "../../../../components/person-name.tsx";
import { useIdParam } from "../../../../components/route-id.ts";
import {
  Body,
  Button,
  LinkButton,
  Loading,
  Muted,
  Row,
  Screen,
  Section,
} from "../../../../components/ui.tsx";
import { useTheme } from "../../../../theme.ts";
import NotFound from "../../../+not-found.tsx";

const MAX_MS = 2 * 60_000;

export default function PaymentRequestScreen() {
  const clubId = useIdParam("clubId");
  const requestId = useIdParam("requestId");
  if (!clubId || !requestId) return <NotFound />;
  return <Request clubId={clubId} requestId={requestId} />;
}

function Request({ clubId, requestId }: { clubId: string; requestId: string }) {
  const t = useTranslations();
  const theme = useTheme();
  const format = useFormatter();
  const money = useMoney();
  const stateText = usePaymentStateText();
  const titleOf = usePaymentTitle();
  const online = useOnline();
  const request = usePaymentRequest(clubId, requestId);
  const pay = usePayment(clubId, requestId);
  const pdf = usePaymentReceipt(clubId, requestId);
  const openPdf = (kind: "payment" | "refund") => {
    if (online && !pdf.isPending) {
      pdf.mutate(kind, { onSuccess: (link) => void Linking.openURL(link.url) });
    }
  };
  const r = request.data;
  const payment = r?.payment ?? null;
  const pending = payment?.status === "pending";
  const [gaveUp, setGaveUp] = useState(false);
  const started = useRef<number | null>(null);

  // While pending: ask every two seconds (at most two minutes) and on return to the app.
  const paymentId = pending ? payment.id : null;
  const refresh = pay.mutate;
  useEffect(() => {
    if (!paymentId) {
      started.current = null;
      return;
    }
    started.current ??= Date.now();
    setGaveUp(false);
    const ask = () => refresh({ action: "refresh", paymentId });
    const timer = setInterval(() => {
      if (Date.now() - (started.current ?? Date.now()) >= MAX_MS) {
        clearInterval(timer);
        setGaveUp(true);
        return;
      }
      ask();
    }, PAYMENT_PENDING_POLL_SECONDS * 1000);
    const back = AppState.addEventListener("change", (state) => {
      if (state === "active") ask();
    });
    return () => {
      clearInterval(timer);
      back.remove();
    };
  }, [paymentId, refresh]);

  if (!r) {
    if (request.isError) {
      return (
        <Screen>
          <ErrorView error={request.error} onRetry={() => void request.refetch()} />
        </Screen>
      );
    }
    return <Loading label={t("common.loading")} />;
  }
  const error =
    pay.error instanceof ApiError && typeof pay.error.problem?.detail === "string"
      ? (() => {
          const key = enumKey("joinErrors", pay.error.problem.detail);
          return key === "common.other" ? t("joinErrors.failed") : t(key);
        })()
      : pay.error
        ? t("joinErrors.failed")
        : null;
  // Why it still waits, or failed: the host's own codes in words (a provider's are left out).
  const reasonKey = payment?.errorCode ? enumKey("payments.reason", payment.errorCode) : null;
  const reason = reasonKey && reasonKey !== "common.other" ? t(reasonKey) : null;
  const start = (method: PaymentRequest["methods"][number]) =>
    pay.mutate(
      { action: "start", method },
      {
        onSuccess: (answer) => {
          const link = answer.payment?.appSwitchUrl;
          if (link) void Linking.openURL(link);
        },
      },
    );

  return (
    <Screen
      testID="payment-request-screen"
      refreshing={request.isRefetching}
      onRefresh={() => void request.refetch()}
    >
      <Stack.Screen options={{ title: t("payments.title") }} />
      <View style={{ gap: theme.space(1) }}>
        <Body style={{ fontWeight: "700", fontSize: theme.type.title }}>{titleOf(r)}</Body>
        <PersonName person={r.person} />
        <Muted>{r.clubName}</Muted>
        <Body testID="payment-amount">{money(r.amountMinor, r.currency)}</Body>
        <Body style={{ fontWeight: "600" }} testID="payment-state">
          {stateText(r)}
        </Body>
      </View>
      {pending ? (
        <View style={{ gap: theme.space(2) }}>
          {reason ? <Body testID="payment-reason">{reason}</Body> : null}
          <Muted testID="payment-waiting">
            {gaveUp ? t("payments.stillWaiting") : t("payments.waitingHint")}
          </Muted>
          {payment.appSwitchUrl ? (
            <Button
              label={t("payments.openApp")}
              onPress={() => void Linking.openURL(payment.appSwitchUrl!)}
              testID="payment-open-app"
            />
          ) : null}
          <Button
            label={t("payments.check")}
            kind="secondary"
            disabled={!online || pay.isPending}
            onPress={() => pay.mutate({ action: "refresh", paymentId: payment.id })}
            testID="payment-check"
          />
        </View>
      ) : null}
      {r.canPay ? (
        <View style={{ gap: theme.space(2) }}>
          {reason ? <Muted testID="payment-reason">{reason}</Muted> : null}
          {r.methods.length === 0 ? (
            <Muted testID="payment-no-methods">{t("payments.noMethods")}</Muted>
          ) : (
            r.methods.map((m) => (
              <Button
                key={m}
                label={m === "swish" ? t("payments.payWithSwish") : t("payments.payWithFake")}
                disabled={!online || pay.isPending}
                busy={pay.isPending}
                onPress={() => start(m)}
                testID={`pay-${m}`}
              />
            ))
          )}
          {online ? null : <Muted>{t("mobile.needsConnection")}</Muted>}
        </View>
      ) : null}
      {error ? <Muted testID="payment-error">{error}</Muted> : null}
      {r.receipt ? (
        <Section title={t("payments.receiptNumber", { number: r.receipt.number })}>
          <Row testID="payment-receipt">
            <Body>{r.receipt.clubName}</Body>
            {r.receipt.organisationNumber ? <Muted>{r.receipt.organisationNumber}</Muted> : null}
            <Body>{`${t("payments.amount")}: ${money(r.receipt.amountMinor, r.receipt.currency)}`}</Body>
            <Muted>{r.receipt.vatExempt ? t("payments.vatExempt") : t("payments.vat")}</Muted>
            <Muted>{`${t("payments.paidAt")}: ${format.dateTime(new Date(r.receipt.paidAt), {
              dateStyle: "medium",
              timeStyle: "short",
            })}`}</Muted>
            <Muted>{`${t("payments.methodLabel")}: ${t(enumKey("payments.methods", r.receipt.method))}`}</Muted>
          </Row>
          <Row last>
            <Copyable text={r.receipt.providerReference} what={t("payments.reference")}>
              <Muted>{`${t("payments.reference")}: ${r.receipt.providerReference}`}</Muted>
            </Copyable>
          </Row>
          {r.receipt.pdfAvailable ? (
            <LinkButton
              label={t("payments.receiptPdf")}
              onPress={() => openPdf("payment")}
              testID="payment-receipt-pdf"
            />
          ) : (
            <Muted>{t("payments.receiptPdfPending")}</Muted>
          )}
          {payment && payment.refundedMinor > 0 ? (
            <LinkButton
              label={t("payments.refundReceiptPdf")}
              onPress={() => openPdf("refund")}
              testID="payment-refund-pdf"
            />
          ) : null}
          {pdf.error ? <Muted>{t("joinErrors.failed")}</Muted> : null}
        </Section>
      ) : null}
    </Screen>
  );
}
