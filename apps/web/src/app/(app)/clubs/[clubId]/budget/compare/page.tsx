// SPDX-License-Identifier: AGPL-3.0-only
// Two versions of a budget side by side (P3.10): per account or category
// for the whole club, and per group, with what changed. `a` is the earlier
// one. Also two budgets, when they have the same kind of lines.
import { isUuid } from "@laganda/shared";
import { forbidden, notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import {
  budgetAccess,
  BudgetTabs,
  itemKey,
  itemLabel,
  VersionStatus,
  whole,
} from "../../../../../../components/budgets.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getBudgetSheet } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("budgets.compare.title") };
}

export default async function CompareBudgetsPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const access = await budgetAccess(clubId);
  if (!access.read) forbidden();
  const { a, b } = query;
  if (typeof a !== "string" || typeof b !== "string" || !isUuid(a) || !isUuid(b)) notFound();
  const [before, after] = await Promise.all([
    getBudgetSheet(clubId, a, null),
    getBudgetSheet(clubId, b, null),
  ]);
  const cell = "py-1.5 pl-2 text-right tabular-nums";
  const signed = (minor: number) => `${minor > 0 ? "+" : ""}${whole(minor, locale)}`;
  const row = (key: string, label: ReactNode, x: number, y: number, bold = false) => (
    <tr
      key={key}
      className={bold ? "font-medium" : ""}
      data-testid="compare-row"
      data-changed={x === y ? "false" : "true"}
    >
      <th scope="row" className={`break-words py-1.5 text-left ${bold ? "" : "font-normal"}`}>
        {label}
      </th>
      <td className={cell}>{whole(x, locale)}</td>
      <td className={cell}>{whole(y, locale)}</td>
      <td className={`${cell} ${x === y ? "text-muted" : "font-semibold"}`}>{signed(y - x)}</td>
    </tr>
  );
  const items = (kind: "income" | "cost") => {
    const all = new Map(
      [...before.items, ...after.items].filter((i) => i.kind === kind).map((i) => [itemKey(i), i]),
    );
    const of = (sheet: typeof before, key: string) =>
      sheet.items.find((i) => itemKey(i) === key)?.amountMinor ?? 0;
    return [...all]
      .map(([key, item]) => ({ key, item, x: of(before, key), y: of(after, key) }))
      .filter((r) => r.x !== 0 || r.y !== 0);
  };
  const units = [
    ...new Map([...before.units, ...after.units].map((u) => [u.id ?? "club", u])).values(),
  ].map((u) => {
    const own = (sheet: typeof before) => {
      const found = sheet.units.find((x) => x.id === u.id);
      return found ? found.own.incomeMinor - found.own.costMinor : 0;
    };
    return {
      key: u.id ?? "club",
      name: u.id ? u.name : t("budgets.clubItself"),
      x: own(before),
      y: own(after),
    };
  });
  const head = (first: string) => (
    <thead>
      <tr className="border-b border-border align-bottom">
        <th scope="col" className="py-1.5 text-left font-medium">
          {first}
        </th>
        {[before, after].map((s, i) => (
          <th key={i} scope="col" className={cell}>
            {before.budget.id === after.budget.id ? "" : `${s.budget.name}, `}
            {t("budgets.version", { number: s.version.number })}
          </th>
        ))}
        <th scope="col" className={cell}>
          {t("budgets.compare.change")}
        </th>
      </tr>
    </thead>
  );
  const result = (s: typeof before) => s.totals.incomeMinor - s.totals.costMinor;
  return (
    <div className="space-y-6" data-testid="budget-compare-page">
      <div className="space-y-2">
        <PageHeading helpTopic="budgets.compare">
          {t("budgets.compare.title")}: {after.budget.name}
        </PageHeading>
        <p className="flex flex-wrap gap-2">
          {[before, after].map((s) => (
            <a
              key={s.version.id}
              href={`/clubs/${clubId}/budget/versions/${s.version.id}`}
              className="underline"
            >
              <VersionStatus version={s.version} />
            </a>
          ))}
        </p>
      </div>
      <BudgetTabs clubId={clubId} current={null} />
      <p className="text-sm text-muted">
        {t("budgets.amountsIn", { currency: after.budget.currency })}
      </p>
      <table className="w-full text-xs sm:text-sm" data-testid="compare-items">
        {head(t("budgets.columns.item"))}
        {(["income", "cost"] as const).map((kind) => (
          <tbody key={kind} className="divide-y divide-border">
            <tr>
              <th scope="colgroup" colSpan={4} className="pt-3 pb-1 text-left font-semibold">
                {t(`budgets.${kind}`)}
              </th>
            </tr>
            {items(kind).map((r) => row(r.key, itemLabel(r.item, locale), r.x, r.y))}
            {row(
              `total-${kind}`,
              t(`budgets.total.${kind}`),
              before.totals[`${kind}Minor`],
              after.totals[`${kind}Minor`],
              true,
            )}
          </tbody>
        ))}
        <tbody className="border-t-2 border-border">
          {row("result", t("budgets.result"), result(before), result(after), true)}
        </tbody>
      </table>
      <section className="space-y-2" aria-labelledby="compare-units">
        <h2 id="compare-units" className="text-lg font-semibold">
          {t("budgets.compare.units")}
        </h2>
        <p className="text-sm text-muted">{t("budgets.compare.unitsHelp")}</p>
        <table className="w-full text-xs sm:text-sm" data-testid="compare-groups">
          {head(t("budgets.columns.group"))}
          <tbody className="divide-y divide-border">
            {units.filter((u) => u.x !== 0 || u.y !== 0).map((u) => row(u.key, u.name, u.x, u.y))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
