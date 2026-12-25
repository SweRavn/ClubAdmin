// SPDX-License-Identifier: AGPL-3.0-only
// The follow-up of a budget (P3.10, ADR 0076) for the board, the auditors
// and the treasurer: budget, outcome and difference per account or
// category, for the club or one of its groups with those below it. A line
// leads to where its outcome comes from: the account's ledger with books,
// else the module's own list, for those who may open it.
import { type BudgetCategory, type BudgetFollowUp, isUuid } from "@laganda/shared";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { formatDay } from "../../../../../../../../components/accounting.tsx";
import {
  budgetAccess,
  BudgetTabs,
  FollowUpTable,
  Tree,
  VersionStatus,
  whole,
} from "../../../../../../../../components/budgets.tsx";
import { PageHeading } from "../../../../../../../../components/page-heading.tsx";
import {
  getBudgetCategories,
  getBudgetFollowUp,
  getBudgets,
} from "../../../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string; versionId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("budgets.followUp") };
}

/** The module's list a category's outcome comes from, when the caller may open it. */
function moduleList(
  category: BudgetCategory | undefined,
  clubId: string,
  groupId: string | null,
  may: (...permissions: string[]) => boolean,
): string | null {
  for (const source of category?.sources ?? []) {
    if (source.startsWith("fees_") && may("club.fees.read", "club.fees.manage")) {
      return `/clubs/${clubId}/fees`;
    }
    if (source === "event_fees" && may("club.payments.read")) return `/clubs/${clubId}/payments`;
    if (source.startsWith("cash_desk_") && may("club.cash_desks.read", "club.cash_desks.manage")) {
      return groupId ? `/groups/${groupId}/cash-desk` : `/clubs/${clubId}/cash-desks`;
    }
    if (source === "claims" && may("club.expenses.read", "club.expenses.attest")) {
      return `/clubs/${clubId}/expenses`;
    }
  }
  return null;
}

export default async function FollowUpPage({ params, searchParams }: Props) {
  const [{ clubId, versionId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const access = await budgetAccess(clubId);
  if (!access.read) forbidden();
  const uuid = (v: string | string[] | undefined) =>
    typeof v === "string" && isUuid(v) ? v : null;
  const groupId = uuid(query.group);
  const centreId = uuid(query.costCentre);
  const [view, categories, budgets] = await Promise.all([
    getBudgetFollowUp(clubId, versionId, groupId ? "groupId" : "costCentreId", groupId ?? centreId),
    getBudgetCategories(clubId),
    getBudgets(clubId, null),
  ]);
  const may = (...permissions: string[]) => permissions.some((p) => access.permissions.includes(p));
  const year = budgets?.items.find((b) => b.id === view.budgetId)?.fiscalYearId ?? null;
  const books = view.outcomeFrom === "books" && year !== null && may("club.accounting.read");
  const base = `/clubs/${clubId}/budget`;
  const here = `${base}/versions/${versionId}/follow-up`;
  const drill = (line: BudgetFollowUp["lines"][number]): string | null => {
    if (!line.item) return null;
    if (view.outcomeFrom === "books") {
      if (!books || !line.item.accountId) return null;
      // The ledger of a cost centre has those below it too, as the follow-up.
      const ledger = new URLSearchParams({
        report: "ledger",
        fiscalYearId: year,
        accountId: line.item.accountId,
        from: view.startsOn,
        to: view.endsOn,
        ...(view.scope.costCentreId ? { costCentreId: view.scope.costCentreId } : {}),
      });
      return `/clubs/${clubId}/accounting/reports?${ledger}`;
    }
    const category = categories?.items.find((c) => c.id === line.item?.categoryId);
    return moduleList(category, clubId, view.scope.groupId, may);
  };
  const scoped = view.scope.groupId !== null || view.scope.costCentreId !== null;
  return (
    <div className="space-y-6" data-testid="budget-follow-up-page">
      <div className="space-y-1">
        <PageHeading helpTopic="budgets.follow">
          {view.name}: {scoped ? view.scope.name : t("budgets.wholeClub")}
        </PageHeading>
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted">
          <a href={`${base}/versions/${versionId}`} className="underline">
            <VersionStatus version={view.version} />
          </a>
          {formatDay(view.startsOn, locale)} – {formatDay(view.endsOn, locale)}
        </p>
        {scoped ? (
          <p className="text-sm">
            <a href={here} className="text-accent underline" data-testid="follow-up-club">
              {t("budgets.wholeClub")}
            </a>
          </p>
        ) : null}
      </div>
      <BudgetTabs clubId={clubId} current={null} />
      <p className="max-w-prose text-sm text-muted">
        {t(
          view.outcomeFrom === "books"
            ? "budgets.fromBooks"
            : view.method === "cash"
              ? "budgets.fromModulesCash"
              : "budgets.fromModulesAccrual",
        )}
      </p>
      <FollowUpTable view={view} href={drill} />
      {view.nodes.length > 0 ? (
        <section className="space-y-2" aria-labelledby="follow-up-groups">
          <h2 id="follow-up-groups" className="text-lg font-semibold">
            {t("budgets.groups")}
          </h2>
          <p className="text-sm text-muted">{t("budgets.groupsHelp")}</p>
          <Tree
            nodes={view.nodes}
            className=""
            render={(n) => (
              <a
                href={`${here}?${n.groupId ? `group=${n.groupId}` : `costCentre=${n.costCentreId}`}`}
                className="block rounded px-2 py-1.5 hover:bg-surface"
                data-testid="follow-up-group"
              >
                <span className="underline">{n.name}</span>
                <span className="block text-sm text-muted tabular-nums">
                  {t("budgets.nodeFigures", {
                    income: whole(n.income.outcomeMinor, locale),
                    incomeBudget: whole(n.income.budgetMinor, locale),
                    cost: whole(n.cost.outcomeMinor, locale),
                    costBudget: whole(n.cost.budgetMinor, locale),
                  })}
                </span>
              </a>
            )}
          />
        </section>
      ) : null}
    </div>
  );
}
