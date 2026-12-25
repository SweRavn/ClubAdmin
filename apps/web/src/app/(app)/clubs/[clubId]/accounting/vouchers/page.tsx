// SPDX-License-Identifier: AGPL-3.0-only
// A fiscal year's vouchers (P3.5): drafts and posted ones, newest first, a
// page at a time; a new voucher for the keepers of the books.
import { enumKey } from "@laganda/i18n";
import { isUuid } from "@laganda/shared";
import { getLocale, getTranslations } from "next-intl/server";

import {
  accountingAccess,
  AccountingTabs,
  defaultYear,
  formatDay,
  formatMinor,
  yearLabel,
} from "../../../../../../components/accounting.tsx";
import { buttonClass, inputClass } from "../../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getClub, getFiscalYears, getVouchers } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("accounting.vouchers.title") };
}

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

export default async function VouchersPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const club = await getClub(clubId);
  const access = await accountingAccess(club.id);
  const years = await getFiscalYears(club.id, locale);
  const items = years.page?.items ?? [];
  const year = items.find((y) => y.id === one(query.fiscalYearId)) ?? defaultYear(items);
  const status = one(query.status);
  const cursor = one(query.cursor);
  const page =
    year && access.read
      ? await getVouchers(club.id, year.id, status || null, isUuid(cursor) ? cursor : null)
      : null;
  const base = `/clubs/${club.id}/accounting/vouchers`;

  return (
    <div className="space-y-6" data-testid="vouchers-page">
      <PageHeading helpTopic="accounting.vouchers">{t("accounting.vouchers.title")}</PageHeading>
      <AccountingTabs clubId={club.id} current="vouchers" />
      <FormError code={query.error ?? years.error ?? undefined} />
      {query.deleted ? <Notice>{t("accounting.vouchers.deletedNotice")}</Notice> : null}
      {year ? (
        <div className="flex flex-wrap items-end gap-3">
          <form method="get" action={base} className="flex flex-wrap items-end gap-3">
            <label className="space-y-1">
              <span className="text-sm font-medium">{t("accounting.yearLabel")}</span>
              <select name="fiscalYearId" defaultValue={year.id} className={inputClass}>
                {items.map((y) => (
                  <option key={y.id} value={y.id}>
                    {yearLabel(y)}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-sm font-medium">{t("accounting.vouchers.status")}</span>
              <select name="status" defaultValue={status} className={inputClass}>
                <option value="">{t("accounting.vouchers.allStatuses")}</option>
                <option value="draft">{t("accounting.voucherStatuses.draft")}</option>
                <option value="posted">{t("accounting.voucherStatuses.posted")}</option>
              </select>
            </label>
            <button type="submit" className="rounded-md border border-border px-3 py-2 text-sm">
              {t("accounting.show")}
            </button>
          </form>
          {access.manage && year.status === "open" ? (
            <a
              href={`${base}/new?fiscalYearId=${year.id}`}
              className={buttonClass}
              data-testid="new-voucher"
            >
              {t("accounting.vouchers.new")}
            </a>
          ) : null}
        </div>
      ) : (
        <p>{t("accounting.noYears")}</p>
      )}
      {page && year ? (
        page.items.length === 0 ? (
          <p data-testid="vouchers-empty">{t("accounting.vouchers.none")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm" data-testid="voucher-list">
              <thead className="text-muted">
                <tr>
                  <th className="py-2 pr-3">{t("accounting.vouchers.number")}</th>
                  <th className="py-2 pr-3">{t("accounting.vouchers.date")}</th>
                  <th className="py-2 pr-3">{t("accounting.vouchers.text")}</th>
                  <th className="py-2 pr-3 text-right">{t("accounting.vouchers.amount")}</th>
                  <th className="py-2 pr-3">{t("accounting.vouchers.status")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {page.items.map((v) => (
                  <tr key={v.id} data-testid="voucher-row">
                    <td className="py-2 pr-3">
                      <a href={`${base}/${v.id}`} className="font-medium text-accent underline">
                        {v.number === null ? `${v.series.code} –` : `${v.series.code}${v.number}`}
                      </a>
                    </td>
                    <td className="py-2 pr-3 whitespace-nowrap">{formatDay(v.date, locale)}</td>
                    <td className="py-2 pr-3">
                      {v.text}
                      {v.attachments > 0 ? (
                        <span className="ml-2 text-muted">
                          {t("accounting.vouchers.attachments", { count: v.attachments })}
                        </span>
                      ) : null}
                    </td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap">
                      {formatMinor(v.totalMinor, year.currency, locale)}
                    </td>
                    <td className="py-2 pr-3">
                      {t(enumKey("accounting.voucherStatuses", v.status))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      ) : null}
      {page?.nextCursor && year ? (
        <a
          href={`${base}?${new URLSearchParams({
            fiscalYearId: year.id,
            ...(status ? { status } : {}),
            cursor: page.nextCursor,
          })}`}
          className="underline"
        >
          {t("common.loadMore")}
        </a>
      ) : null}
    </div>
  );
}
