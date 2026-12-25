// SPDX-License-Identifier: AGPL-3.0-only
// A new voucher (P3.5): saved as a draft, then posted from its page (where
// the receipt is attached).
import { forbidden, notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  accountingAccess,
  defaultYear,
  yearLabel,
} from "../../../../../../../components/accounting.tsx";
import { FormError } from "../../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import { VoucherForm } from "../../../../../../../components/voucher-form.tsx";
import {
  formDraft,
  getAccountingObjects,
  getClub,
  getFiscalYears,
  getLedgerAccounts,
  getVoucherSeries,
} from "../../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("accounting.vouchers.new") };
}

export default async function NewVoucherPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const club = await getClub(clubId);
  const access = await accountingAccess(club.id);
  if (!access.manage) forbidden();
  const years = await getFiscalYears(club.id, locale);
  const items = years.page?.items ?? [];
  const year = items.find((y) => y.id === query.fiscalYearId) ?? defaultYear(items);
  if (!year) notFound();
  const [series, accounts, objects, draft] = await Promise.all([
    getVoucherSeries(club.id, year.id),
    getLedgerAccounts(club.id),
    getAccountingObjects(club.id),
    formDraft("accounting-voucher-create", query),
  ]);
  return (
    <div className="max-w-4xl space-y-6" data-testid="new-voucher-page">
      <p className="text-sm text-muted">
        <a
          href={`/clubs/${club.id}/accounting/vouchers?fiscalYearId=${year.id}`}
          className="underline"
        >
          {t("accounting.vouchers.title")}
        </a>
      </p>
      <PageHeading helpTopic="accounting.vouchers">
        {t("accounting.vouchers.newIn", { year: yearLabel(year) })}
      </PageHeading>
      <FormError code={query.error} />
      <VoucherForm
        clubId={club.id}
        year={year}
        series={series.items}
        accounts={accounts.items}
        objects={objects.items}
        draft={draft}
        asked={Number(query.vrows)}
      />
    </div>
  );
}
