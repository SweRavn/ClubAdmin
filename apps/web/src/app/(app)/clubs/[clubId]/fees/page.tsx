// SPDX-License-Identifier: AGPL-3.0-only
// The club's "Avgifter" (P3.7): the totals of all invoices (invoiced,
// credited, paid, open and overdue) with their counts, and the tabs of the
// treasurer's pages. For club.fees.read (treasurers, club managers,
// registrars); planning, invoicing and reminders need club.fees.manage.
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { money } from "../../../../../components/billing.tsx";
import { feeAccess, FeesNav } from "../../../../../components/fees.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getFeeSummary } from "../../../../../server/data.ts";

type Props = { params: Promise<{ clubId: string }> };

export async function generateMetadata() {
  return { title: (await getTranslations())("fees.clubTitle") };
}

export default async function ClubFeesPage({ params }: Props) {
  const { clubId } = await params;
  const [t, locale, { club, permissions }] = await Promise.all([
    getTranslations(),
    getLocale(),
    feeAccess(clubId),
  ]);
  if (!permissions.includes("club.fees.read")) notFound();
  const summary = await getFeeSummary(club.id);
  const m = (minor: number) => money(locale, minor, summary.currency);
  const rows: [string, string, string | null][] = [
    ["invoiced", m(summary.invoicedMinor), null],
    ["credited", m(summary.creditedMinor), String(summary.counts.credited)],
    ["paidTotal", m(summary.paidMinor), String(summary.counts.paid)],
    ["open", m(summary.openMinor), String(summary.counts.open + summary.counts.partlyPaid)],
    ["overdueTotal", m(summary.overdueMinor), String(summary.counts.overdue)],
  ];
  return (
    <div className="space-y-6" data-testid="club-fees">
      <div>
        <PageHeading helpTopic="fees.overview">{t("fees.clubTitle")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("fees.clubIntro")}</p>
      </div>
      <FeesNav
        clubId={club.id}
        current="overview"
        manage={permissions.includes("club.fees.manage")}
      />
      <table className="text-sm" data-testid="fees-summary">
        <thead>
          <tr className="text-left">
            <th className="p-2" />
            <th className="p-2 text-right">{t("fees.summary.amount")}</th>
            <th className="p-2 text-right">{t("fees.summary.count")}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map(([key, amount, count]) => (
            <tr key={key} data-testid={`fees-summary-${key}`}>
              <th scope="row" className="p-2 text-left font-normal text-muted">
                {t(`fees.summary.${key}` as "fees.summary.invoiced")}
              </th>
              <td className="p-2 text-right">{amount}</td>
              <td className="p-2 text-right">{count ?? ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
