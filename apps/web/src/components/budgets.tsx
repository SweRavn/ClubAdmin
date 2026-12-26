// SPDX-License-Identifier: AGPL-3.0-only
// Shared parts of the budget pages (P3.10, ADR 0076): who may read or
// manage the club's budgets, names and amounts, a version's status, the
// tabs, the rows of the editor and the table of a follow-up. Amounts are
// shown in whole kronor (the editor's fields keep the öre). Budgets never
// show people except who recorded a version.
import { enumKey } from "@laganda/i18n";
import type {
  BudgetFigures,
  BudgetFollowUp,
  BudgetItem,
  BudgetLine,
  BudgetVersionRef,
} from "@laganda/shared";
import { budgetMonths } from "@laganda/shared";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { getMyClubs } from "../server/data.ts";
import { amountInput, formatDay } from "./accounting.tsx";
import { inputClass } from "./action-form.tsx";
import { BUDGET_FORM_ROWS } from "./budget-form-rows.ts";
import { NewBudgetRows, SavedBudgetRow } from "./budget-rows.tsx";

/** The club and what the caller may do with its budgets (the API decides in the end). */
export async function budgetAccess(clubId: string) {
  const mine = await getMyClubs();
  const found = mine.clubs.find((c) => c.club.id === clubId);
  if (!found) notFound();
  const permissions = found.permissions as readonly string[];
  const manage = permissions.includes("club.budget.manage");
  return {
    club: found.club,
    permissions,
    manage,
    read: manage || permissions.includes("club.budget.read"),
  };
}

type Names = { sv: string; en: string; nb: string };
export const budgetName = (names: Names, locale: string) =>
  names[locale as keyof Names] ?? names.sv;

/** "3020 Träningsavgifter", or a category's name. */
export const itemLabel = (item: Pick<BudgetItem, "number" | "names">, locale: string) =>
  `${item.number ? `${item.number} ` : ""}${budgetName(item.names, locale)}`;

export const itemKey = (item: Pick<BudgetItem, "accountId" | "categoryId">) =>
  item.accountId ? `account:${item.accountId}` : `category:${item.categoryId}`;

/** Whole kronor, with the page saying in which currency. */
export const whole = (minor: number | null, locale: string) =>
  minor === null
    ? "–"
    : new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(
        Math.round(minor / 100) + 0,
      );

export async function VersionStatus({ version }: { version: BudgetVersionRef }) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  return (
    <span
      className="rounded-full bg-surface px-2 py-0.5 text-sm"
      data-testid="budget-status"
      data-status={version.status}
    >
      {t("budgets.version", { number: version.number })} ·{" "}
      {t(enumKey("budgets.statuses", version.status))}
      {version.adoptedOn ? ` ${formatDay(version.adoptedOn, locale)}` : ""}
    </span>
  );
}

export async function BudgetTabs({
  clubId,
  current,
}: {
  clubId: string;
  current: "overview" | "categories" | null;
}) {
  const t = await getTranslations();
  const tabs = [
    ["overview", `/clubs/${clubId}/budget`],
    ["categories", `/clubs/${clubId}/budget/categories`],
  ] as const;
  return (
    <nav aria-label={t("budgets.title")} className="flex flex-wrap gap-4 border-b border-border">
      {tabs.map(([key, href]) => (
        <a
          key={key}
          href={href}
          aria-current={key === current ? "page" : undefined}
          className={
            key === current
              ? "border-b-2 border-accent pb-2 font-medium"
              : "pb-2 text-muted hover:text-fg"
          }
        >
          {t(`budgets.tabs.${key}`)}
        </a>
      ))}
    </nav>
  );
}

/** Empty rows at first for accounts that have no line yet: with no lines at all, and otherwise. */
const NEW_ROWS = { none: 3, some: 1 } as const;

/**
 * The rows of a unit's lines in a form (`budgetLines` in budget-actions.ts):
 * with categories one row each, with accounts those that have a line and
 * empty ones, as many as wanted. The months are folded away; none filled in: the amount is
 * spread evenly over the period.
 */
export async function BudgetRows({
  items,
  lines,
  startsOn,
  endsOn,
}: {
  items: readonly BudgetItem[];
  lines: readonly BudgetLine[];
  startsOn: string;
  endsOn: string;
}) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const months = budgetMonths(startsOn, endsOn);
  const month = new Intl.DateTimeFormat(locale, {
    month: "short",
    ...(startsOn.slice(0, 4) === endsOn.slice(0, 4) ? {} : { year: "2-digit" }),
    timeZone: "UTC",
  });
  const byItem = new Map(lines.map((l) => [itemKey(l), l]));
  const accounts = items.some((i) => i.accountId);
  const shown = accounts ? items.filter((i) => byItem.has(itemKey(i))) : items;
  const rest = items.filter((i) => !shown.includes(i));
  const monthFields = (n: number, line: BudgetLine | undefined, label: string) => (
    <details className="col-span-full text-sm">
      <summary className="cursor-pointer py-1 text-accent underline">
        {line?.months ? t("budgets.monthsSet") : t("budgets.monthsOpen")}
      </summary>
      <div className="mt-1 grid grid-cols-3 gap-2 sm:grid-cols-6">
        {months.map((m, i) => (
          <label key={m} className="space-y-0.5">
            <span className="block text-xs text-muted">
              {month.format(new Date(`${m}T12:00:00Z`))}
            </span>
            <input
              name={`line.${n}.m.${i}`}
              inputMode="decimal"
              aria-label={`${label}, ${month.format(new Date(`${m}T12:00:00Z`))}`}
              defaultValue={line?.months ? amountInput(line.months[i] ?? 0, locale) || "0" : ""}
              className={inputClass}
            />
          </label>
        ))}
      </div>
      <p className="mt-1 text-xs text-muted">{t("budgets.monthsHelp")}</p>
    </details>
  );
  let n = 0;
  return (
    <div className="space-y-4">
      {(["income", "cost"] as const).map((kind) => {
        const rows = shown.filter((i) => i.kind === kind);
        const choices = rest.filter((i) => i.kind === kind);
        return (
          <fieldset key={kind} className="space-y-3">
            <legend className="font-semibold">{t(`budgets.${kind}`)}</legend>
            {rows.map((item) => {
              const line = byItem.get(itemKey(item));
              const label = itemLabel(item, locale);
              const row = n++;
              const fields = (
                <>
                  <input type="hidden" name={`line.${row}.item`} value={itemKey(item)} />
                  <input type="hidden" name={`line.${row}.was`} value={line?.amountMinor ?? ""} />
                  <input
                    type="hidden"
                    name={`line.${row}.monthsWas`}
                    value={line?.months?.join(",") ?? ""}
                  />
                  <label htmlFor={`line-${row}`} className="break-words text-sm">
                    {label}
                  </label>
                  <input
                    id={`line-${row}`}
                    name={`line.${row}.amount`}
                    inputMode="decimal"
                    defaultValue={line ? amountInput(line.amountMinor, locale) || "0" : ""}
                    className={`${inputClass} text-right tabular-nums`}
                  />
                  {monthFields(row, line, label)}
                </>
              );
              // Made anew when saved, so that the fields show the saved values.
              const key = `${itemKey(item)} ${line?.amountMinor ?? ""} ${line?.months?.join() ?? ""}`;
              // A category always has its row; an account's comes and goes.
              return accounts ? (
                <SavedBudgetRow
                  key={key}
                  texts={{
                    remove: t("budgets.removeRow"),
                    removed: t("budgets.rowRemoved", { item: label }),
                    undo: t("budgets.undoRemove"),
                  }}
                >
                  {fields}
                </SavedBudgetRow>
              ) : (
                <div
                  key={key}
                  className="grid grid-cols-[minmax(0,1fr)_8rem] items-center gap-x-3 gap-y-1"
                  data-testid="budget-row"
                >
                  {fields}
                </div>
              );
            })}
            {choices.length > 0 ? (
              <NewBudgetRows
                // Made anew when a line has come or gone.
                key={rows.map(itemKey).join()}
                choices={choices.map((c) => ({ value: itemKey(c), label: itemLabel(c, locale) }))}
                initial={Math.min(rows.length > 0 ? NEW_ROWS.some : NEW_ROWS.none, choices.length)}
                first={shown.length + (kind === "income" ? 0 : 1)}
                step={2}
                max={BUDGET_FORM_ROWS}
                texts={{
                  choose: t("budgets.newRow"),
                  amount: t("budgets.amount"),
                  add: t(`budgets.addRow.${kind}`),
                  remove: t("budgets.removeRow"),
                }}
              />
            ) : null}
          </fieldset>
        );
      })}
    </div>
  );
}

const cell = "py-1.5 pl-2 text-right tabular-nums";

/**
 * The follow-up's lines: budget, outcome, difference and how much is used;
 * wider screens also show what was planned by now and the first adopted
 * version. `href` gives a line's drill-down.
 */
export async function FollowUpTable({
  view,
  href,
}: {
  view: BudgetFollowUp;
  href?: ((line: BudgetFollowUp["lines"][number]) => string | null) | undefined;
}) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const first = view.firstAdopted !== null;
  const columns = 5 + (view.toDateThrough ? 1 : 0) + (first ? 1 : 0);
  const figures = (f: BudgetFigures) => (
    <>
      <td className={cell}>{whole(f.budgetMinor, locale)}</td>
      <td className={cell}>{whole(f.outcomeMinor, locale)}</td>
      <td className={cell}>{whole(f.differenceMinor, locale)}</td>
      <td className={`${cell} hidden sm:table-cell`}>
        {f.usedPercent === null ? "–" : t("budgets.percent", { percent: f.usedPercent })}
      </td>
      {view.toDateThrough ? (
        <td className={`${cell} hidden sm:table-cell`}>{whole(f.budgetToDateMinor, locale)}</td>
      ) : null}
      {first ? (
        <td className={`${cell} hidden sm:table-cell`}>{whole(f.firstAdoptedMinor, locale)}</td>
      ) : null}
    </>
  );
  return (
    <div className="space-y-2">
      <p className="text-sm text-muted">
        {t("budgets.amountsIn", { currency: view.currency })}{" "}
        {view.toDateThrough
          ? t("budgets.plannedThrough", { date: formatDay(view.toDateThrough, locale) })
          : ""}
      </p>
      <table className="w-full text-xs sm:text-sm" data-testid="follow-up-table">
        <thead>
          <tr className="border-b border-border text-left align-bottom">
            <th scope="col" className="py-1.5 font-medium">
              {t("budgets.columns.item")}
            </th>
            <th scope="col" className={cell}>
              {t("budgets.columns.budget")}
            </th>
            <th scope="col" className={cell}>
              {t("budgets.columns.outcome")}
            </th>
            <th scope="col" className={cell}>
              {t("budgets.columns.difference")}
            </th>
            <th scope="col" className={`${cell} hidden sm:table-cell`}>
              {t("budgets.columns.used")}
            </th>
            {view.toDateThrough ? (
              <th scope="col" className={`${cell} hidden sm:table-cell`}>
                {t("budgets.columns.toDate")}
              </th>
            ) : null}
            {first ? (
              <th scope="col" className={`${cell} hidden sm:table-cell`}>
                {t("budgets.columns.first")}
              </th>
            ) : null}
          </tr>
        </thead>
        {(["income", "cost"] as const).map((kind) => {
          const lines = view.lines.filter((l) => l.kind === kind);
          return (
            <tbody key={kind} className="divide-y divide-border">
              <tr>
                <th
                  scope="colgroup"
                  colSpan={columns}
                  className="pt-3 pb-1 text-left font-semibold"
                >
                  {t(`budgets.${kind}`)}
                </th>
              </tr>
              {lines.map((line) => {
                const label = line.item ? itemLabel(line.item, locale) : t("budgets.unassigned");
                const to = href?.(line) ?? null;
                return (
                  <tr
                    key={line.item ? itemKey(line.item) : `none-${kind}`}
                    data-testid="follow-up-line"
                  >
                    <th scope="row" className="break-words py-1.5 text-left font-normal">
                      {to ? (
                        <a href={to} className="text-accent underline">
                          {label}
                        </a>
                      ) : (
                        label
                      )}
                    </th>
                    {figures(line)}
                  </tr>
                );
              })}
              <tr className="font-medium" data-testid={`follow-up-total-${kind}`}>
                <th scope="row" className="py-1.5 text-left">
                  {t(`budgets.total.${kind}`)}
                </th>
                {figures(view.totals[kind])}
              </tr>
            </tbody>
          );
        })}
        <tbody>
          <tr className="border-t-2 border-border font-semibold" data-testid="follow-up-result">
            <th scope="row" className="py-1.5 text-left">
              {t("budgets.result")}
            </th>
            {figures(view.totals.result)}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

/** The nodes of a tree as nested lists, each with what is below it. */
export function Tree<N extends { id: string | null; parentId: string | null }>({
  nodes,
  parentId = null,
  render,
  className,
}: {
  nodes: readonly N[];
  parentId?: string | null;
  render: (node: N) => ReactNode;
  className?: string;
}) {
  const here = nodes.filter((n) => n.id !== null && n.parentId === parentId);
  if (here.length === 0) return null;
  return (
    <ul className={className ?? "border-l border-border pl-3"}>
      {here.map((node) => (
        <li key={node.id}>
          {render(node)}
          <Tree nodes={nodes} parentId={node.id} render={render} />
        </li>
      ))}
    </ul>
  );
}
