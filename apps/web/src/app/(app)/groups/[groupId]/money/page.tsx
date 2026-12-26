// SPDX-License-Identifier: AGPL-3.0-only
// A group's money: a row for each of its pages (ADR 0055, rule 12), and
// for those who read it a section's or collection's money (P3.20, ADR 0069
// decision 7), read only: the groups below it (or in it) with their cash
// desks' balances and, for those who read the books, their own cost centres'
// income and costs in the year that covers today; the totals are the groups'
// sums, each amount once. Nothing is posted here: a section's own money is its own cash desk.
import { enumKey } from "@laganda/i18n";
import type { GroupDetail } from "@laganda/shared";
import { RoleBadge } from "@laganda/ui";
import { GoLink } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

import { money } from "../../../../../components/billing.tsx";
import { GroupPart } from "../../../../../components/group-header.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getGroup, getMoneySummary } from "../../../../../server/data.ts";

type Props = { params: Promise<{ groupId: string }> };

export async function generateMetadata() {
  return { title: (await getTranslations())("group.tabs.money") };
}

export default async function GroupMoneyPage({ params }: Props) {
  const { groupId } = await params;
  const [t, group] = await Promise.all([getTranslations(), getGroup(groupId)]);
  return (
    <div className="space-y-8">
      <GroupPart groupId={group.id} part="money">
        <PageHeading helpTopic="groups.sections">{t("group.tabs.money")}</PageHeading>
      </GroupPart>
      {group.canReadMoneySummary ? <MoneySummary group={group} /> : null}
    </div>
  );
}

async function MoneySummary({ group }: { group: GroupDetail }) {
  const [t, locale, summary] = await Promise.all([
    getTranslations(),
    getLocale(),
    getMoneySummary(group.id),
  ]);
  const books = summary.totals.books;
  const cell = "px-2 py-1.5 text-right tabular-nums";
  return (
    <section aria-labelledby="money-summary" className="space-y-3" data-testid="money-page">
      <div className="space-y-2">
        <h2 id="money-summary" className="text-lg font-semibold">
          {t("sections.moneyTitle")}
        </h2>
        <p className="text-sm text-muted">
          {t(group.kind === "collection" ? "sections.moneyCollectionHint" : "sections.moneyHint")}
        </p>
        {summary.fiscalYear ? (
          <p className="text-sm text-muted" data-testid="money-year">
            {t("sections.moneyYear", {
              from: summary.fiscalYear.startsOn,
              to: summary.fiscalYear.endsOn,
            })}
          </p>
        ) : null}
      </div>
      {summary.groups.length === 0 ? (
        <p className="text-muted">{t("sections.moneyEmpty")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="money-table">
            <thead>
              <tr className="border-b border-border text-left">
                <th className="px-2 py-1.5">{t("sections.moneyGroup")}</th>
                <th className={cell}>{t("sections.moneyDesk")}</th>
                {books ? <th className={cell}>{t("sections.moneyIncome")}</th> : null}
                {books ? <th className={cell}>{t("sections.moneyCost")}</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {summary.groups.map((g) => (
                <tr key={g.group.id}>
                  <td className="px-2 py-1.5">
                    <span className="inline-flex flex-wrap items-center gap-2">
                      <GoLink href={`/groups/${g.group.id}`}>{g.group.name}</GoLink>
                      <RoleBadge label={t(enumKey("kinds", g.group.kind))} />
                    </span>
                  </td>
                  <td className={cell}>
                    {g.cashDesk ? money(locale, g.cashDesk.balanceMinor, g.cashDesk.currency) : "–"}
                  </td>
                  {books ? (
                    <td className={cell}>
                      {g.books ? money(locale, g.books.incomeMinor, books.currency) : "–"}
                    </td>
                  ) : null}
                  {books ? (
                    <td className={cell}>
                      {g.books ? money(locale, g.books.costMinor, books.currency) : "–"}
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="border-t border-border font-semibold" data-testid="money-totals">
                <th className="px-2 py-1.5 text-left">{t("sections.moneyTotal")}</th>
                <td className={cell}>
                  {summary.totals.cashDesks.length === 0
                    ? "–"
                    : summary.totals.cashDesks
                        .map((d) => money(locale, d.balanceMinor, d.currency))
                        .join(", ")}
                </td>
                {books ? (
                  <td className={cell}>{money(locale, books.incomeMinor, books.currency)}</td>
                ) : null}
                {books ? (
                  <td className={cell}>{money(locale, books.costMinor, books.currency)}</td>
                ) : null}
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </section>
  );
}
