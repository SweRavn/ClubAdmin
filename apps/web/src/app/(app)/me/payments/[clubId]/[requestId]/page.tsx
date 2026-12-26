// SPDX-License-Identifier: AGPL-3.0-only
// A payment request's page (P3.6, ADR 0064): what it is for and who it is
// for, "Betala" with the methods the club offers (Swish with the payer's
// number, approved in the Swish app; the fake provider outside production),
// the live status of a pending payment (PaymentWaiter, which refreshes the
// page in place) and, once paid, the receipt. A declined or failed payment
// can be tried again. Works without client JavaScript ("Check status").
import { enumKey } from "@laganda/i18n";
import { formatDateTime, PersonName } from "@laganda/ui";
import { BackLink, LinkButton } from "@laganda/ui/links";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../components/action-form.tsx";
import { money } from "../../../../../../components/billing.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { PaymentWaiter } from "../../../../../../components/payment-waiter.tsx";
import {
  PaymentReason,
  PaymentReceipt,
  ReceiptPdf,
  requestStateText,
  requestTitle,
} from "../../../../../../components/payments.tsx";
import { getPaymentRequest, requireSession } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string; requestId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props) {
  const { clubId, requestId } = await params;
  const [t, r] = await Promise.all([getTranslations(), getPaymentRequest(clubId, requestId)]);
  return { title: requestTitle(t, r) };
}

export default async function PaymentRequestPage({ params, searchParams }: Props) {
  const [{ clubId, requestId }, query] = await Promise.all([params, searchParams]);
  const [t, locale, timeZone, r, session] = await Promise.all([
    getTranslations(),
    getLocale(),
    getTimeZone(),
    getPaymentRequest(clubId, requestId),
    requireSession(),
  ]);
  const protectedLabel = t("protected.tooltip");
  const state = await requestStateText(r);
  const payment = r.payment;
  const pending = payment?.status === "pending";
  const failed =
    r.status === "open" &&
    payment !== null &&
    ["declined", "error", "cancelled"].includes(payment.status);
  return (
    <div className="space-y-6" data-testid="payment-request-page">
      <div className="space-y-1">
        <BackLink href="/me/payments">{t("payments.backToList")}</BackLink>
        <PageHeading helpTopic="payments.mine">{requestTitle(t, r)}</PageHeading>
        <p className="text-muted">
          {t("payments.forPerson", { person: "" })}
          <PersonName person={r.person} protectedLabel={protectedLabel} /> · {r.clubName}
        </p>
      </div>
      <FormError code={query.error} />
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-4 gap-y-1 break-words text-sm">
        <dt className="text-muted">{t("payments.amount")}</dt>
        <dd data-testid="payment-amount">{money(locale, r.amountMinor, r.currency)}</dd>
        {r.dueAt && r.status === "open" ? (
          <>
            <dt className="text-muted">{t("payments.due", { date: "" }).trim()}</dt>
            <dd>{formatDateTime(r.dueAt, { locale, timeZone, dateStyle: "medium" })}</dd>
          </>
        ) : null}
        {payment && payment.refundedMinor > 0 ? (
          <>
            <dt className="text-muted">{t("payments.refunds")}</dt>
            <dd>{money(locale, payment.refundedMinor, payment.currency)}</dd>
          </>
        ) : null}
      </dl>
      <p
        className="font-medium"
        data-testid="payment-state"
        data-status={payment?.status ?? r.status}
      >
        {state}
      </p>
      {r.status === "paid" && payment?.status === "paid" ? (
        <Notice>{t("payments.paidNotice")}</Notice>
      ) : null}

      {pending && payment ? (
        <div className="space-y-3">
          {payment.errorCode ? <PaymentReason code={payment.errorCode} /> : null}
          {payment.appSwitchUrl ? (
            <LinkButton href={payment.appSwitchUrl} look="primary" data-testid="payment-open-app">
              {t("payments.openApp")}
            </LinkButton>
          ) : null}
          {session.record.viewingAs ? null : (
            <PaymentWaiter
              clubId={r.clubId}
              paymentId={payment.id}
              csrf={session.record.csrf}
              waiting={t("payments.waitingHint")}
              stillWaiting={t("payments.stillWaiting")}
            />
          )}
          <ActionForm action="refresh-payment">
            <input type="hidden" name="clubId" value={r.clubId} />
            <input type="hidden" name="paymentId" value={payment.id} />
            <button type="submit" className={secondaryButtonClass} data-testid="payment-check">
              {t("payments.check")}
            </button>
          </ActionForm>
        </div>
      ) : null}

      {failed && payment?.errorCode ? <PaymentReason code={payment.errorCode} /> : null}

      {r.canPay ? (
        r.methods.length === 0 ? (
          <p className="text-muted" data-testid="payment-no-methods">
            {t("payments.noMethods")}
          </p>
        ) : (
          <ActionForm action="pay-request" className="space-y-3" testId="pay-form">
            <input type="hidden" name="clubId" value={r.clubId} />
            <input type="hidden" name="requestId" value={r.id} />
            <fieldset className="space-y-1">
              <legend className="text-sm font-medium">{t("payments.methodLabel")}</legend>
              {r.methods.map((m, i) => (
                <label key={m} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="method"
                    value={m}
                    defaultChecked={i === 0}
                    data-testid={`pay-method-${m}`}
                  />
                  {t(enumKey("payments.methods", m))}
                </label>
              ))}
            </fieldset>
            {r.methods.includes("swish") ? (
              <label className="block max-w-sm space-y-1">
                <span className="block text-sm font-medium">{t("payments.phone")}</span>
                <input
                  name="payerPhone"
                  type="tel"
                  inputMode="tel"
                  autoComplete="tel"
                  maxLength={20}
                  className={inputClass}
                  data-testid="pay-phone"
                />
                <span className="block text-sm text-muted">{t("payments.phoneHint")}</span>
              </label>
            ) : null}
            <button type="submit" className={buttonClass} data-testid="pay-submit">
              {failed ? t("payments.tryAgain") : t("payments.pay")}
            </button>
          </ActionForm>
        )
      ) : null}

      {r.receipt ? (
        <>
          <PaymentReceipt receipt={r.receipt} />
          <div className="flex flex-wrap items-center gap-3">
            <ReceiptPdf
              href={`/me/payments/${r.clubId}/${r.id}/receipt`}
              ready={r.receipt.pdfAvailable}
            />
            {payment && payment.refundedMinor > 0 ? (
              <LinkButton
                href={`/me/payments/${r.clubId}/${r.id}/receipt?kind=refund`}
                data-testid="refund-receipt-pdf"
              >
                {t("payments.refundReceiptPdf")}
              </LinkButton>
            ) : null}
          </div>
        </>
      ) : null}
    </div>
  );
}
