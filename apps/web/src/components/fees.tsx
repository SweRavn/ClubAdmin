// SPDX-License-Identifier: AGPL-3.0-only
// Shared parts of the fee pages (P3.7): an invoice's state in words, its
// lines, how to pay it (the account and the reference to copy), its
// payments and reminders. People only as the API presented them (ADR
// 0022); amounts in the invoice's currency, formatted for the locale.
import { enumKey } from "@laganda/i18n";
import type { FeeInvoice, FeeInvoiceSummary } from "@laganda/shared";
import { PersonName } from "@laganda/ui";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { getMyClubs } from "../server/data.ts";
import { buttonClass, secondaryButtonClass } from "./action-form.tsx";
import { day, money } from "./billing.tsx";
import { Copy } from "./copy.tsx";

/** A calendar date (no time zone shift). */
export const date = (locale: string, iso: string) => day(locale, iso, "UTC");

/** "Förfallen", "Delvis betald", ... (overdue before the stored status). */
export async function invoiceStateText(i: FeeInvoiceSummary): Promise<string> {
  const t = await getTranslations();
  if (i.kind === "credit_note") return t("fees.creditNote");
  if (i.overdue) return t("fees.overdue");
  return t(enumKey("fees.status", i.status));
}

/** Can the payer still pay it (something left, not credited)? */
export const payable = (i: FeeInvoiceSummary) =>
  i.kind === "invoice" && i.status !== "credited" && i.balanceMinor > 0;

export async function InvoiceLines({ invoice }: { invoice: FeeInvoice }) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const protectedLabel = t("protected.tooltip");
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm" data-testid="fee-invoice-lines">
        <thead>
          <tr className="text-left">
            <th className="p-2">{t("fees.line.person")}</th>
            <th className="p-2">{t("fees.line.description")}</th>
            <th className="p-2 text-right">{t("fees.line.amount")}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {invoice.lines.map((l) => (
            <tr key={l.id} data-testid="fee-invoice-line">
              <td className="p-2">
                <PersonName person={l.person} protectedLabel={protectedLabel} />
              </td>
              <td className="p-2">
                {l.description}
                {l.discountMinor > 0 ? (
                  <span className="block text-muted" data-testid="fee-line-discount">
                    {t("fees.line.discount", {
                      base: money(locale, l.baseMinor, invoice.currency),
                      discount: money(locale, l.discountMinor, invoice.currency),
                      kinds: l.discounts.map((k) => t(enumKey("fees.discounts", k))).join(", "),
                    })}
                  </span>
                ) : null}
                {l.creditedMinor > 0 ? (
                  <span className="block text-muted">
                    {t("fees.line.credited", {
                      amount: money(locale, l.creditedMinor, invoice.currency),
                    })}
                  </span>
                ) : null}
              </td>
              <td className="p-2 text-right">{money(locale, l.amountMinor, invoice.currency)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Total, credited, reminder fee, paid and what is left. */
export async function InvoiceTotals({ invoice }: { invoice: FeeInvoiceSummary }) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const m = (minor: number) => money(locale, minor, invoice.currency);
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
      <dt className="text-muted">{t("fees.total")}</dt>
      <dd data-testid="fee-invoice-total">{m(invoice.totalMinor)}</dd>
      {invoice.creditedMinor > 0 ? (
        <>
          <dt className="text-muted">{t("fees.credited")}</dt>
          <dd>{m(invoice.creditedMinor)}</dd>
        </>
      ) : null}
      {invoice.reminderFeeMinor > 0 ? (
        <>
          <dt className="text-muted">{t("fees.reminderFee")}</dt>
          <dd>{m(invoice.reminderFeeMinor)}</dd>
        </>
      ) : null}
      {invoice.paidMinor > 0 ? (
        <>
          <dt className="text-muted">{t("fees.paid")}</dt>
          <dd>{m(invoice.paidMinor)}</dd>
        </>
      ) : null}
      {invoice.kind === "invoice" ? (
        <>
          <dt className="font-medium">{t("fees.balance")}</dt>
          <dd className="font-medium" data-testid="fee-invoice-balance">
            {m(Math.max(invoice.balanceMinor, 0))}
          </dd>
        </>
      ) : null}
    </dl>
  );
}

/** The account and the reference to copy, and "Betala" when the club takes payments. */
export async function HowToPay({ invoice, payHref }: { invoice: FeeInvoice; payHref: string }) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  if (!payable(invoice)) return null;
  return (
    <section
      aria-labelledby="fee-how-to-pay"
      className="space-y-3 rounded-lg border border-border bg-raised p-4"
      data-testid="fee-how-to-pay"
    >
      <h2 id="fee-how-to-pay" className="text-lg font-semibold">
        {t("fees.howToPay")}
      </h2>
      {invoice.paymentRequestId ? (
        <a href={payHref} className={buttonClass} data-testid="fee-pay">
          {t("fees.pay", { amount: money(locale, invoice.balanceMinor, invoice.currency) })}
        </a>
      ) : null}
      {invoice.bankAccount && invoice.reference ? (
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
          <dt className="text-muted">
            {t(enumKey("fees.pdf.accountKinds", invoice.bankAccount.kind))}
          </dt>
          <dd>
            <span className="font-mono select-all" data-testid="fee-bank-account">
              {invoice.bankAccount.display}
            </span>{" "}
            <Copy
              text={invoice.bankAccount.display}
              what={t(enumKey("fees.pdf.accountKinds", invoice.bankAccount.kind))}
            />
          </dd>
          <dt className="text-muted">{t("fees.referenceLabel")}</dt>
          <dd>
            <span className="font-mono select-all" data-testid="fee-reference">
              {invoice.reference}
            </span>{" "}
            <Copy text={invoice.reference} what={t("fees.referenceLabel")} />
          </dd>
          <dt className="text-muted">{t("fees.dueDate")}</dt>
          <dd>{date(locale, invoice.dueDate)}</dd>
        </dl>
      ) : null}
      {invoice.bankAccount && invoice.reference ? (
        <p className="text-sm text-muted">{t("fees.referenceHint")}</p>
      ) : null}
    </section>
  );
}

/** Payments and reminders, oldest first. */
export async function InvoiceHistory({
  invoice,
  pdfHref,
}: {
  invoice: FeeInvoice;
  pdfHref: (reminderId: string | null) => string;
}) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const protectedLabel = t("protected.tooltip");
  return (
    <>
      {invoice.payments.length > 0 ? (
        <section className="space-y-2" aria-labelledby="fee-payments">
          <h2 id="fee-payments" className="text-lg font-semibold">
            {t("fees.payments")}
          </h2>
          <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
            {invoice.payments.map((p) => (
              <li key={p.id} className="p-3 text-sm" data-testid="fee-invoice-payment">
                {date(locale, p.paidOn)} · {money(locale, p.amountMinor, invoice.currency)} ·{" "}
                {t(enumKey("fees.sources", p.source))}
                {p.by ? (
                  <>
                    {" · "}
                    <PersonName person={p.by} protectedLabel={protectedLabel} />
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {invoice.reminders.length > 0 ? (
        <section className="space-y-2" aria-labelledby="fee-reminders">
          <h2 id="fee-reminders" className="text-lg font-semibold">
            {t("fees.reminders")}
          </h2>
          <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
            {invoice.reminders.map((r) => (
              <li key={r.id} className="p-3 text-sm" data-testid="fee-invoice-reminder">
                {t("fees.reminderLine", {
                  step: r.step,
                  sent: date(locale, r.sentOn),
                  due: date(locale, r.dueDate),
                })}
                {r.feeMinor > 0
                  ? ` · ${t("fees.reminderFeeLine", { amount: money(locale, r.feeMinor, invoice.currency) })}`
                  : ""}
                {r.pdfAvailable ? (
                  <>
                    {" · "}
                    <a href={pdfHref(r.id)} className="underline">
                      {t("fees.pdfLink")}
                    </a>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

/** The PDF link, or a note that it is being made. */
export async function PdfLink({ invoice, href }: { invoice: FeeInvoice; href: string }) {
  const t = await getTranslations();
  return invoice.pdfAvailable ? (
    <a href={href} className={secondaryButtonClass} data-testid="fee-pdf">
      {t("fees.pdfLink")}
    </a>
  ) : (
    <p className="text-sm text-muted" data-testid="fee-pdf-pending">
      {t("fees.pdfPending")}
    </p>
  );
}

const FEE_TABS = [
  "overview",
  "invoices",
  "credits",
  "plans",
  "runs",
  "reminders",
  "settings",
] as const;
export type FeeTab = (typeof FEE_TABS)[number];
const MANAGE_TABS: ReadonlySet<FeeTab> = new Set(["plans", "runs", "reminders", "settings"]);

/** The treasurer's tabs; the managing ones only with club.fees.manage. */
export async function FeesNav({
  clubId,
  current,
  manage,
}: {
  clubId: string;
  current: FeeTab;
  manage: boolean;
}) {
  const t = await getTranslations();
  const base = `/clubs/${clubId}/fees`;
  return (
    <nav aria-label={t("fees.navLabel")} className="flex flex-wrap gap-2" data-testid="fees-nav">
      {FEE_TABS.filter((tab) => manage || !MANAGE_TABS.has(tab)).map((tab) => (
        <a
          key={tab}
          href={tab === "overview" ? base : `${base}/${tab}`}
          aria-current={tab === current ? "page" : undefined}
          className={tab === current ? buttonClass : secondaryButtonClass}
          data-testid={`fees-tab-${tab}`}
        >
          {t(enumKey("fees.tabs", tab))}
        </a>
      ))}
    </nav>
  );
}

/** The club as one of mine with my permissions in it; 404 when I am not in it. */
export async function feeAccess(clubId: string) {
  const mine = await getMyClubs();
  const found = mine.clubs.find((c) => c.club.id === clubId);
  if (!found) notFound();
  return { club: found.club, permissions: found.permissions as readonly string[] };
}
