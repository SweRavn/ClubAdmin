// SPDX-License-Identifier: AGPL-3.0-only
// One of the club's payments (P3.6, ADR 0064): who it was for and who
// paid, its status, the voucher it was posted on (when the club keeps its
// books here), its refunds, and for treasurers (club.payments.manage) a
// refund of all or part of it through the provider, which asks for a second
// factor. A payment or refund without a certain answer from the provider
// says so, and a treasurer can end it by hand. People only as the API presented them (ADR 0022).
import { enumKey } from "@laganda/i18n";
import { formatDateTime, PersonName } from "@laganda/ui";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass } from "../../../../../../components/action-form.tsx";
import { money } from "../../../../../../components/billing.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { SettlePayment, SettleRefund } from "../../../../../../components/payment-attention.tsx";
import { PaymentReason } from "../../../../../../components/payments.tsx";
import { getClub, getClubPayment, getMyClubs } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string; paymentId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("payments.clubTitle") };
}

export default async function ClubPaymentPage({ params, searchParams }: Props) {
  const [{ clubId, paymentId }, query] = await Promise.all([params, searchParams]);
  const [t, locale, timeZone, club, p, mine] = await Promise.all([
    getTranslations(),
    getLocale(),
    getTimeZone(),
    getClub(clubId),
    getClubPayment(clubId, paymentId),
    getMyClubs(),
  ]);
  const permissions = mine.clubs.find((c) => c.club.id === club.id)?.permissions ?? [];
  const canManage = permissions.includes("club.payments.manage");
  const canRefund = canManage && p.status === "paid" && p.refundedMinor < p.amountMinor;
  const protectedLabel = t("protected.tooltip");
  const time = (value: string) =>
    formatDateTime(value, { locale, timeZone, dateStyle: "medium", timeStyle: "short" });
  const left = p.amountMinor - p.refundedMinor;
  return (
    <div className="space-y-6" data-testid="club-payment-page">
      <div className="space-y-1">
        <a href={`/clubs/${club.id}/payments`} className="text-sm underline">
          {t("payments.backToClub")}
        </a>
        <PageHeading helpTopic="payments.club">{p.description}</PageHeading>
      </div>
      {query.refunded ? <Notice>{t("payments.refunded")}</Notice> : null}
      <FormError code={query.error} />
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted">{t("payments.person")}</dt>
        <dd>
          <PersonName person={p.person} protectedLabel={protectedLabel} />
        </dd>
        {p.paidBy ? (
          <>
            <dt className="text-muted">{t("payments.paidBy")}</dt>
            <dd>
              <PersonName person={p.paidBy} protectedLabel={protectedLabel} />
            </dd>
          </>
        ) : null}
        <dt className="text-muted">{t("payments.amount")}</dt>
        <dd>{money(locale, p.amountMinor, p.currency)}</dd>
        <dt className="text-muted">{t("payments.methodLabel")}</dt>
        <dd>{t(enumKey("payments.methods", p.method))}</dd>
        <dt className="text-muted">{t("payments.statusLabel")}</dt>
        <dd data-testid="club-payment-status">
          {t(enumKey("payments.attempt", p.status))}
          {p.errorCode && !p.needsAttention ? <PaymentReason code={p.errorCode} /> : null}
        </dd>
        <dt className="text-muted">{t("payments.startedAt")}</dt>
        <dd>{time(p.createdAt)}</dd>
        {p.paidAt ? (
          <>
            <dt className="text-muted">{t("payments.paidAt")}</dt>
            <dd>{time(p.paidAt)}</dd>
          </>
        ) : null}
        {p.receiptNumber !== null ? (
          <>
            <dt className="text-muted">{t("payments.receipt")}</dt>
            <dd>
              {p.receiptNumber} ·{" "}
              <a
                href={`/clubs/${club.id}/payments/${p.id}/receipt`}
                className="underline"
                data-testid="receipt-pdf"
              >
                {t("payments.receiptPdf")}
              </a>
            </dd>
          </>
        ) : null}
        {p.voucherId ? (
          <>
            <dt className="text-muted">{t("payments.voucher")}</dt>
            <dd>
              <a
                href={`/clubs/${club.id}/accounting/vouchers/${p.voucherId}`}
                className="underline"
                data-testid="club-payment-voucher"
              >
                {t("payments.openVoucher")}
              </a>
            </dd>
          </>
        ) : null}
      </dl>

      {p.needsAttention ? (
        <SettlePayment clubId={club.id} payment={p} canSettle={canManage} />
      ) : null}

      {p.refunds.length > 0 ? (
        <section aria-labelledby="payment-refunds" className="space-y-2">
          <h2 id="payment-refunds" className="text-lg font-semibold">
            {t("payments.refunds")}
          </h2>
          <ul className="divide-y divide-border text-sm" data-testid="club-payment-refunds">
            {p.refunds.map((r) => (
              <li key={r.id} className="py-2" data-testid="club-payment-refund">
                {money(locale, r.amountMinor, p.currency)} ·{" "}
                {t(enumKey("payments.refundStatus", r.status))} · {r.reason}
                {r.status === "refunded" ? (
                  <>
                    {" · "}
                    <a
                      href={`/clubs/${club.id}/payments/${p.id}/receipt?refund=${r.id}`}
                      className="underline"
                    >
                      {t("payments.refundReceiptPdf")}
                    </a>
                  </>
                ) : null}
                <span className="block text-muted">
                  {time(r.createdAt)}
                  {r.by ? (
                    <>
                      {" · "}
                      <PersonName person={r.by} protectedLabel={protectedLabel} />
                    </>
                  ) : null}
                </span>
                {r.needsAttention ? (
                  <SettleRefund clubId={club.id} refund={r} canSettle={canManage} />
                ) : r.errorCode === "payment.no_answer" ? (
                  <p className="max-w-prose text-muted" data-testid="refund-waiting">
                    {t("payments.attention.refundWaiting")}
                  </p>
                ) : r.errorCode ? (
                  <PaymentReason code={r.errorCode} />
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {canRefund ? (
        <section aria-labelledby="payment-refund" className="space-y-2">
          <h2 id="payment-refund" className="text-lg font-semibold">
            {t("payments.refundTitle")}
          </h2>
          <p className="text-sm text-muted">{t("payments.refundMfa")}</p>
          <ActionForm action="refund-payment" className="space-y-3" testId="refund-form">
            <input type="hidden" name="clubId" value={club.id} />
            <input type="hidden" name="paymentId" value={p.id} />
            <label className="block max-w-xs space-y-1">
              <span className="block text-sm font-medium">{t("payments.refundAmount")}</span>
              {/* Keyed by what is left: after a refund the field shows the new rest. */}
              <input
                key={left}
                name="amount"
                inputMode="decimal"
                required
                defaultValue={(left / 100).toFixed(2).replace(".", locale === "en" ? "." : ",")}
                className={inputClass}
                data-testid="refund-amount"
              />
            </label>
            <label className="block max-w-prose space-y-1">
              <span className="block text-sm font-medium">{t("payments.refundReason")}</span>
              <input
                key={left}
                name="reason"
                required
                maxLength={200}
                className={inputClass}
                data-testid="refund-reason"
              />
            </label>
            <button type="submit" className={buttonClass} data-testid="refund-submit">
              {t("payments.refundSubmit")}
            </button>
          </ActionForm>
        </section>
      ) : null}
    </div>
  );
}
