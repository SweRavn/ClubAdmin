// SPDX-License-Identifier: AGPL-3.0-only
// Shared parts of the payment pages (P3.6): a request's state in words and
// its receipt. People only as the API presented them (ADR 0022); amounts in
// the request's currency, formatted for the locale.
import { enumKey } from "@laganda/i18n";
import type { PaymentRequest, Receipt } from "@laganda/shared";
import { formatDateTime, PersonName } from "@laganda/ui";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { secondaryButtonClass } from "./action-form.tsx";
import { money } from "./billing.tsx";
import { Copy } from "./copy.tsx";

/** What a request's latest attempt says, or the request's own status. */
export async function requestStateText(r: PaymentRequest): Promise<string> {
  const t = await getTranslations();
  if (r.status === "open" && r.payment && r.payment.status !== "paid") {
    return t(enumKey("payments.attempt", r.payment.status));
  }
  return t(enumKey("payments.status", r.status));
}

/**
 * A request's title: its description, which a team's contribution (P3.8)
 * prefixes with "Lagkassa" ("Lagkassa F2017: Cup i Göteborg").
 */
export function requestTitle(
  t: (key: "cashDesks.contributionRequest", values: { description: string }) => string,
  r: Pick<PaymentRequest, "purpose" | "description">,
): string {
  return r.purpose === "cash_desk_contribution"
    ? t("cashDesks.contributionRequest", { description: r.description })
    : r.description;
}

/** The PDF receipt (P3.9, #32), or that it is being made. */
export async function ReceiptPdf({ href, ready }: { href: string; ready: boolean }) {
  const t = await getTranslations();
  return ready ? (
    <a href={href} className={secondaryButtonClass} data-testid="receipt-pdf">
      {t("payments.receiptPdf")}
    </a>
  ) : (
    <p className="text-sm text-muted" data-testid="receipt-pdf-pending">
      {t("payments.receiptPdfPending")}
    </p>
  );
}

/**
 * Why a payment waits or failed: the host's own codes in words, others (a
 * provider's) as they are.
 */
export async function PaymentReason({ code }: { code: string }) {
  const t = await getTranslations();
  const key = enumKey("payments.reason", code);
  return (
    <p className="max-w-prose text-sm text-muted" data-testid="payment-error-code" data-code={code}>
      {key === "common.other" ? code : t(key)}
    </p>
  );
}

export async function PaymentReceipt({ receipt }: { receipt: Receipt }) {
  const [t, locale, timeZone] = await Promise.all([getTranslations(), getLocale(), getTimeZone()]);
  const protectedLabel = t("protected.tooltip");
  const vatMinor = receipt.vatExempt
    ? 0
    : Math.round((receipt.amountMinor * receipt.vatRateBp) / (10_000 + receipt.vatRateBp));
  return (
    <section
      aria-labelledby="payment-receipt"
      className="space-y-2 rounded-lg border border-border bg-raised p-4"
      data-testid="payment-receipt"
    >
      <h2 id="payment-receipt" className="text-lg font-semibold">
        {t("payments.receiptNumber", { number: receipt.number })}
      </h2>
      <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted">{t("payments.club")}</dt>
        <dd>{receipt.clubName}</dd>
        {receipt.organisationNumber ? (
          <>
            <dt className="text-muted">{t("payments.organisationNumber")}</dt>
            <dd>{receipt.organisationNumber}</dd>
          </>
        ) : null}
        <dt className="text-muted">{t("payments.description")}</dt>
        <dd>{receipt.description}</dd>
        <dt className="text-muted">{t("payments.amount")}</dt>
        <dd data-testid="receipt-amount">{money(locale, receipt.amountMinor, receipt.currency)}</dd>
        <dt className="text-muted">{t("payments.vat")}</dt>
        <dd>
          {receipt.vatExempt
            ? t("payments.vatExempt")
            : t("payments.vatIncluded", { amount: money(locale, vatMinor, receipt.currency) })}
        </dd>
        <dt className="text-muted">{t("payments.paidAt")}</dt>
        <dd>
          {formatDateTime(receipt.paidAt, {
            locale,
            timeZone,
            dateStyle: "medium",
            timeStyle: "short",
          })}
        </dd>
        {receipt.paidBy ? (
          <>
            <dt className="text-muted">{t("payments.paidBy")}</dt>
            <dd>
              <PersonName person={receipt.paidBy} protectedLabel={protectedLabel} />
            </dd>
          </>
        ) : null}
        <dt className="text-muted">{t("payments.methodLabel")}</dt>
        <dd>{t(enumKey("payments.methods", receipt.method))}</dd>
        <dt className="text-muted">{t("payments.reference")}</dt>
        <dd>
          <span className="font-mono">{receipt.providerReference}</span>{" "}
          <Copy text={receipt.providerReference} what={t("payments.reference")} />
        </dd>
      </dl>
    </section>
  );
}
