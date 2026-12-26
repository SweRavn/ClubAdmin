// SPDX-License-Identifier: AGPL-3.0-only
// One invoice or credit note for the treasurer (P3.7): the payer, the
// lines with their discounts, what is paid and left, payments, reminders,
// the PDF and the voucher; "Registrera betalning" for a bank payment (the
// amount left and today filled in) and a credit note for the whole invoice
// or chosen lines (a second factor). Club managers and registrars see it
// without the forms. People only as the API presented them (ADR 0022).
import { PersonName } from "@laganda/ui";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../../components/action-form.tsx";
import { money } from "../../../../../../../components/billing.tsx";
import { Copy } from "../../../../../../../components/copy.tsx";
import {
  date,
  feeAccess,
  FeesNav,
  InvoiceHistory,
  InvoiceLines,
  invoiceStateText,
  InvoiceTotals,
  payable,
  PdfLink,
} from "../../../../../../../components/fees.tsx";
import { FormError, Notice } from "../../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import { getFeeInvoice } from "../../../../../../../server/data.ts";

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

/** Minor units as typed in the amount field ("1200,50"). */
const typed = (minor: number) => (minor / 100).toFixed(2).replace(".", ",").replace(",00", "");

export default async function ClubInvoicePage({ params, searchParams }: Props) {
  const [{ clubId, invoiceId }, query] = await Promise.all([params, searchParams]);
  const [t, locale, { club, permissions }, invoice] = await Promise.all([
    getTranslations(),
    getLocale(),
    feeAccess(clubId),
    getFeeInvoice(clubId, invoiceId),
  ]);
  if (!permissions.includes("club.fees.read")) notFound();
  const manage = permissions.includes("club.fees.manage");
  const protectedLabel = t("protected.tooltip");
  const base = `/clubs/${club.id}/fees/invoices`;
  const here = `${base}/${invoice.id}`;
  const pdfHref = (reminderId: string | null) =>
    `/me/fees/${club.id}/${invoice.id}/pdf?back=${encodeURIComponent(here)}${
      reminderId ? `&reminder=${reminderId}` : ""
    }`;
  const today = new Date().toISOString().slice(0, 10);
  const open = invoice.kind === "invoice" && invoice.status !== "credited";
  return (
    <div className="space-y-6" data-testid="club-fee-invoice" data-status={invoice.status}>
      <div className="space-y-1">
        <a href={base} className="text-sm underline">
          {t("fees.backToInvoices")}
        </a>
        <PageHeading helpTopic="fees.invoices">
          {t(invoice.kind === "invoice" ? "fees.invoiceTitle" : "fees.creditNoteTitle", {
            number: invoice.number,
          })}
        </PageHeading>
        <p className="text-muted">
          {t("fees.payer")} <PersonName person={invoice.payer} protectedLabel={protectedLabel} /> ·{" "}
          {t("fees.issued", { date: date(locale, invoice.issueDate) })} ·{" "}
          {t("payments.due", { date: date(locale, invoice.dueDate) })}
          {invoice.reference ? (
            <>
              {` · ${t("fees.referenceLabel")} ${invoice.reference} `}
              <Copy text={invoice.reference} what={t("fees.referenceLabel")} />
            </>
          ) : null}
        </p>
        <p className="font-medium" data-testid="fee-invoice-state">
          {await invoiceStateText(invoice)}
        </p>
      </div>
      <FeesNav clubId={club.id} current="invoices" manage={manage} />
      <FormError code={query.error} />
      {query.registered ? <Notice>{t("fees.registered")}</Notice> : null}
      {query.credited ? <Notice>{t("fees.creditedNotice")}</Notice> : null}
      <InvoiceLines invoice={invoice} />
      <InvoiceTotals invoice={invoice} />
      {invoice.credits ? (
        <p className="text-sm">
          <a href={`${base}/${invoice.credits.id}`} className="underline">
            {t("fees.creditsInvoice", { number: invoice.credits.number })}
          </a>
          {invoice.reason ? ` · ${invoice.reason}` : ""}
        </p>
      ) : null}
      {invoice.creditNotes.length > 0 ? (
        <ul className="text-sm" data-testid="fee-credit-notes">
          {invoice.creditNotes.map((c) => (
            <li key={c.id}>
              <a href={`${base}/${c.id}`} className="underline">
                {t("fees.creditNoteTitle", { number: c.number })}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <PdfLink invoice={invoice} href={pdfHref(null)} />
        {invoice.voucherId && permissions.includes("club.accounting.read") ? (
          <a
            href={`/clubs/${club.id}/accounting/vouchers/${invoice.voucherId}`}
            className={secondaryButtonClass}
          >
            {t("payments.openVoucher")}
          </a>
        ) : null}
      </div>
      <InvoiceHistory invoice={invoice} pdfHref={pdfHref} />

      {manage && payable(invoice) ? (
        <section className="space-y-2" aria-labelledby="fee-register">
          <h2 id="fee-register" className="text-lg font-semibold">
            {t("fees.registerTitle")}
          </h2>
          <p className="max-w-prose text-sm text-muted">{t("fees.registerHint")}</p>
          <ActionForm
            action="register-fee-payment"
            className="flex flex-wrap items-end gap-3"
            testId="fee-register-form"
          >
            <input type="hidden" name="clubId" value={club.id} />
            <input type="hidden" name="invoiceId" value={invoice.id} />
            <label className="space-y-1">
              <span className="block text-sm font-medium">
                {t("fees.amountLabel", { currency: invoice.currency })}
              </span>
              <input
                name="amount"
                inputMode="decimal"
                defaultValue={typed(invoice.balanceMinor)}
                className={inputClass}
                data-testid="fee-register-amount"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-sm font-medium">{t("fees.paidOn")}</span>
              <input
                name="paidOn"
                type="date"
                defaultValue={today}
                className={inputClass}
                data-testid="fee-register-date"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-sm font-medium">{t("fees.credits.overpayment")}</span>
              <select
                name="overpayment"
                className={inputClass}
                data-testid="fee-register-overpayment"
              >
                <option value="keep">{t("fees.credits.keep")}</option>
                <option value="refund">{t("fees.credits.refundLater")}</option>
              </select>
            </label>
            <button type="submit" className={buttonClass} data-testid="fee-register-submit">
              {t("fees.registerSubmit")}
            </button>
          </ActionForm>
        </section>
      ) : null}

      {manage && open ? (
        <section className="space-y-2" aria-labelledby="fee-credit">
          <h2 id="fee-credit" className="text-lg font-semibold">
            {t("fees.creditTitle")}
          </h2>
          <p className="max-w-prose text-sm text-muted">{t("fees.creditHint")}</p>
          <ActionForm action="credit-fee-invoice" className="space-y-3" testId="fee-credit-form">
            <input type="hidden" name="clubId" value={club.id} />
            <input type="hidden" name="invoiceId" value={invoice.id} />
            <fieldset className="space-y-1">
              <legend className="text-sm font-medium">{t("fees.creditLines")}</legend>
              {invoice.lines
                .filter((l) => l.amountMinor > l.creditedMinor)
                .map((l) => (
                  <label key={l.id} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="lineId" value={l.id} />
                    <PersonName person={l.person} protectedLabel={protectedLabel} /> ·{" "}
                    {l.description} ·{" "}
                    {money(locale, l.amountMinor - l.creditedMinor, invoice.currency)}
                  </label>
                ))}
            </fieldset>
            <label className="block max-w-md space-y-1">
              <span className="block text-sm font-medium">{t("fees.creditReason")}</span>
              <input
                name="reason"
                required
                maxLength={200}
                className={inputClass}
                data-testid="fee-credit-reason"
              />
            </label>
            {invoice.paidMinor > 0 ? (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="keepAsCredit" data-testid="fee-credit-keep" />
                <span>
                  {t("fees.credits.save")}
                  <span className="block text-muted">{t("fees.credits.saveHint")}</span>
                </span>
              </label>
            ) : null}
            <button type="submit" className={secondaryButtonClass} data-testid="fee-credit-submit">
              {t("fees.creditSubmit")}
            </button>
          </ActionForm>
        </section>
      ) : null}

      {manage && invoice.kind === "invoice" && invoice.lines.some((l) => l.planId) ? (
        <section className="space-y-2" aria-labelledby="fee-exempt">
          <h2 id="fee-exempt" className="text-lg font-semibold">
            {t("fees.exemptTitle")}
          </h2>
          <p className="max-w-prose text-sm text-muted">{t("fees.exemptionsHint")}</p>
          <ActionForm action="grant-fee-exemption" className="space-y-3">
            <input type="hidden" name="clubId" value={club.id} />
            <label className="block max-w-md space-y-1">
              <span className="block text-sm font-medium">{t("fees.exemptLine")}</span>
              <select name="line" className={inputClass}>
                {invoice.lines
                  .filter((l) => l.planId)
                  .map((l) => (
                    <option key={l.id} value={`${l.person.id}:${l.planId}`}>
                      {l.description}
                    </option>
                  ))}
              </select>
            </label>
            <label className="block max-w-md space-y-1">
              <span className="block text-sm font-medium">{t("fees.exemptReason")}</span>
              <input name="reason" required maxLength={500} className={inputClass} />
            </label>
            <button type="submit" className={secondaryButtonClass}>
              {t("fees.exemptSubmit")}
            </button>
          </ActionForm>
        </section>
      ) : null}
    </div>
  );
}
