// SPDX-License-Identifier: AGPL-3.0-only
// The club's invoices and credit notes (P3.7), newest first, a page at a
// time, filtered by status, overdue and kind; each opens the invoice with
// its lines, payments, reminders, "Registrera betalning" and credit.
// People only as the API presented them (ADR 0022).
import { enumKey } from "@laganda/i18n";
import { FEE_EXPORT_KINDS, FEE_INVOICE_KINDS, FEE_INVOICE_STATUSES, isUuid } from "@laganda/shared";
import { PersonName } from "@laganda/ui";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { inputClass, secondaryButtonClass } from "../../../../../../components/action-form.tsx";
import { money } from "../../../../../../components/billing.tsx";
import { date, feeAccess, FeesNav, invoiceStateText } from "../../../../../../components/fees.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getClubFeeInvoices } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("fees.invoicesTitle") };
}

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

export default async function ClubInvoicesPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const { club, permissions } = await feeAccess(clubId);
  if (!permissions.includes("club.fees.read")) notFound();
  const status = FEE_INVOICE_STATUSES.find((s) => s === one(query.status)) ?? null;
  const kind = FEE_INVOICE_KINDS.find((k) => k === one(query.kind)) ?? null;
  const overdue = one(query.overdue) === "true";
  const cursor = isUuid(one(query.cursor)) ? one(query.cursor) : null;
  const runId = isUuid(one(query.runId)) ? one(query.runId) : null;
  const filters = new URLSearchParams({
    ...(status ? { status } : {}),
    ...(kind ? { kind } : {}),
    ...(overdue ? { overdue: "true" } : {}),
    ...(runId ? { runId } : {}),
  });
  const page = await getClubFeeInvoices(
    club.id,
    `${filters.toString()}${cursor ? `&cursor=${cursor}` : ""}&limit=50`,
  );
  const base = `/clubs/${club.id}/fees/invoices`;
  const today = new Date().toISOString().slice(0, 10);
  const protectedLabel = t("protected.tooltip");
  const states = await Promise.all(page.items.map((i) => invoiceStateText(i)));
  return (
    <div className="space-y-6" data-testid="club-fee-invoices">
      <PageHeading helpTopic="fees.invoices">{t("fees.invoicesTitle")}</PageHeading>
      <FeesNav
        clubId={club.id}
        current="invoices"
        manage={permissions.includes("club.fees.manage")}
      />
      <FormError code={query.error} />
      <form method="get" action={base} className="flex flex-wrap items-end gap-3">
        {runId ? <input type="hidden" name="runId" value={runId} /> : null}
        <label className="space-y-1">
          <span className="block text-sm font-medium">{t("payments.statusLabel")}</span>
          <select name="status" defaultValue={status ?? ""} className={inputClass}>
            <option value="">{t("payments.all")}</option>
            {FEE_INVOICE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(enumKey("fees.status", s))}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="block text-sm font-medium">{t("fees.kindLabel")}</span>
          <select name="kind" defaultValue={kind ?? ""} className={inputClass}>
            <option value="">{t("payments.all")}</option>
            {FEE_INVOICE_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(enumKey("fees.invoiceKinds", k))}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="overdue" value="true" defaultChecked={overdue} />
          {t("fees.onlyOverdue")}
        </label>
        <button type="submit" className={secondaryButtonClass}>
          {t("payments.filter")}
        </button>
      </form>
      {page.items.length === 0 ? (
        <p className="text-muted" data-testid="club-fee-invoices-empty">
          {t("fees.invoicesEmpty")}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="club-fee-invoices-table">
            <thead>
              <tr className="text-left">
                <th className="p-2">{t("fees.number")}</th>
                <th className="p-2">{t("fees.payer")}</th>
                <th className="p-2">{t("fees.dueDate")}</th>
                <th className="p-2 text-right">{t("fees.total")}</th>
                <th className="p-2 text-right">{t("fees.balance")}</th>
                <th className="p-2">{t("payments.statusLabel")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {page.items.map((i, n) => (
                <tr
                  key={i.id}
                  data-testid="club-fee-invoice"
                  data-invoice-id={i.id}
                  data-payer-id={i.payer.id}
                >
                  <td className="p-2">
                    <a href={`${base}/${i.id}`} className="underline">
                      {t(i.kind === "invoice" ? "fees.invoiceTitle" : "fees.creditNoteTitle", {
                        number: i.number,
                      })}
                    </a>
                  </td>
                  <td className="p-2">
                    <PersonName person={i.payer} protectedLabel={protectedLabel} />
                  </td>
                  <td className="p-2">{date(locale, i.dueDate)}</td>
                  <td className="p-2 text-right">{money(locale, i.totalMinor, i.currency)}</td>
                  <td className="p-2 text-right">
                    {i.kind === "invoice"
                      ? money(locale, Math.max(i.balanceMinor, 0), i.currency)
                      : ""}
                  </td>
                  <td className="p-2" data-testid="club-fee-invoice-state">
                    {states[n]}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {page.nextCursor ? (
        <a
          href={`${base}?${filters.toString()}&cursor=${page.nextCursor}`}
          className={secondaryButtonClass}
        >
          {t("payments.more")}
        </a>
      ) : null}
      <section className="space-y-2" aria-labelledby="fee-export">
        <h2 id="fee-export" className="text-lg font-semibold">
          {t("fees.exportTitle")}
        </h2>
        <p className="max-w-prose text-sm text-muted">{t("fees.exportHint")}</p>
        <form
          method="get"
          action={`/clubs/${club.id}/fees/export`}
          className="flex flex-wrap items-end gap-3"
          data-testid="fee-export"
        >
          <label className="space-y-1">
            <span className="block text-sm font-medium">{t("fees.exportKind")}</span>
            <select name="kind" className={inputClass}>
              {FEE_EXPORT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(enumKey("fees.exportKinds", k))}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="block text-sm font-medium">{t("fees.exportFrom")}</span>
            <input
              type="date"
              name="from"
              required
              defaultValue={`${today.slice(0, 4)}-01-01`}
              className={inputClass}
            />
          </label>
          <label className="space-y-1">
            <span className="block text-sm font-medium">{t("fees.exportTo")}</span>
            <input type="date" name="to" required defaultValue={today} className={inputClass} />
          </label>
          <button type="submit" className={secondaryButtonClass} data-testid="fee-export-submit">
            {t("fees.exportSubmit")}
          </button>
        </form>
      </section>
    </div>
  );
}
