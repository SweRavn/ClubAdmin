// SPDX-License-Identifier: AGPL-3.0-only
// An invoice or a credit note for the one who pays it (P3.7): who and what
// it is for, the discounts, what is left to pay, "Betala" (the invoice's
// payment request, Swish when the club takes it) and the account and
// reference to copy for a bank payment, the PDF, payments and reminders.
// The link in the invoice's e-mail and notification comes here.
import { PersonName } from "@laganda/ui";
import { BackLink, TextLink } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

import {
  date,
  HowToPay,
  InvoiceHistory,
  InvoiceLines,
  invoiceStateText,
  InvoiceTotals,
  PdfLink,
} from "../../../../../../components/fees.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getFeeInvoice } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string; invoiceId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props) {
  const { clubId, invoiceId } = await params;
  const [t, invoice] = await Promise.all([getTranslations(), getFeeInvoice(clubId, invoiceId)]);
  return {
    title: t(invoice.kind === "invoice" ? "fees.invoiceTitle" : "fees.creditNoteTitle", {
      number: invoice.number,
    }),
  };
}

export default async function MyInvoicePage({ params, searchParams }: Props) {
  const [{ clubId, invoiceId }, query] = await Promise.all([params, searchParams]);
  const [t, locale, invoice] = await Promise.all([
    getTranslations(),
    getLocale(),
    getFeeInvoice(clubId, invoiceId),
  ]);
  const protectedLabel = t("protected.tooltip");
  const base = `/me/fees/${invoice.clubId}/${invoice.id}`;
  const pdfHref = (reminderId: string | null) =>
    `${base}/pdf${reminderId ? `?reminder=${reminderId}` : ""}`;
  return (
    <div className="space-y-6" data-testid="my-fee-invoice" data-status={invoice.status}>
      <div className="space-y-1">
        <BackLink href="/me/payments">{t("payments.backToList")}</BackLink>
        <PageHeading helpTopic="payments.mine">
          {t(invoice.kind === "invoice" ? "fees.invoiceTitle" : "fees.creditNoteTitle", {
            number: invoice.number,
          })}
        </PageHeading>
        <p className="text-muted">
          {invoice.clubName} · {t("fees.payer")}{" "}
          <PersonName person={invoice.payer} protectedLabel={protectedLabel} /> ·{" "}
          {t("fees.issued", { date: date(locale, invoice.issueDate) })}
        </p>
        <p className="font-medium" data-testid="fee-invoice-state">
          {await invoiceStateText(invoice)}
        </p>
      </div>
      <FormError code={query.error} />
      <HowToPay
        invoice={invoice}
        payHref={`/me/payments/${invoice.clubId}/${invoice.paymentRequestId ?? ""}`}
      />
      <InvoiceLines invoice={invoice} />
      <InvoiceTotals invoice={invoice} />
      {invoice.credits ? (
        <p className="text-sm">
          <TextLink href={`/me/fees/${invoice.clubId}/${invoice.credits.id}`}>
            {t("fees.creditsInvoice", { number: invoice.credits.number })}
          </TextLink>
          {invoice.reason ? ` · ${invoice.reason}` : ""}
        </p>
      ) : null}
      {invoice.creditNotes.length > 0 ? (
        <ul className="text-sm">
          {invoice.creditNotes.map((c) => (
            <li key={c.id}>
              <TextLink href={`/me/fees/${invoice.clubId}/${c.id}`}>
                {t("fees.creditNoteTitle", { number: c.number })}
              </TextLink>
            </li>
          ))}
        </ul>
      ) : null}
      <PdfLink invoice={invoice} href={pdfHref(null)} />
      <InvoiceHistory invoice={invoice} pdfHref={pdfHref} />
    </div>
  );
}
