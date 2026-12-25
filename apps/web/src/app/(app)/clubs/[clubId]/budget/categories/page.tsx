// SPDX-License-Identifier: AGPL-3.0-only
// The club's budget categories (P3.10, ADR 0076): names in Swedish, English
// and Norwegian, what each collects (the modules' figures without books,
// accounts with) and whether it is in use. The treasurer changes them; the
// readers see them. They come from the country pack with the first budget.
import { enumKey } from "@laganda/i18n";
import { BUDGET_SOURCE_KINDS, BUDGET_SOURCES } from "@laganda/shared";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../components/action-form.tsx";
import { budgetAccess, budgetName, BudgetTabs } from "../../../../../../components/budgets.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getBudgetCategories } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("budgets.categories.title") };
}

export default async function BudgetCategoriesPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const access = await budgetAccess(clubId);
  if (!access.read) forbidden();
  const items = (await getBudgetCategories(clubId))?.items ?? [];
  const nameFields = (names?: { sv: string; en: string; nb: string }) =>
    (["Sv", "En", "Nb"] as const).map((l) => (
      <label key={l} className="space-y-1">
        <span className="block text-xs text-muted">{t(`cashDesks.categories.name${l}`)}</span>
        <input
          name={`name${l}`}
          required
          maxLength={60}
          defaultValue={names ? names[l.toLowerCase() as "sv"] : ""}
          className={inputClass}
        />
      </label>
    ));
  const accountField = (numbers: readonly string[]) => (
    <label className="space-y-1 sm:col-span-3">
      <span className="block text-xs text-muted">{t("budgets.categories.accounts")}</span>
      <input name="accountNumbers" defaultValue={numbers.join(", ")} className={inputClass} />
    </label>
  );
  return (
    <div className="space-y-6" data-testid="budget-categories-page">
      <div className="space-y-1">
        <PageHeading helpTopic="budgets.categories">{t("budgets.categories.title")}</PageHeading>
        <p className="max-w-prose text-sm text-muted">{t("budgets.categories.intro")}</p>
      </div>
      <BudgetTabs clubId={clubId} current="categories" />
      <FormError code={query.error} />
      {query.saved || query.added ? <Notice>{t("budgets.saved")}</Notice> : null}
      {items.length === 0 ? <p className="text-muted">{t("budgets.categories.empty")}</p> : null}
      {(["income", "cost"] as const).map((kind) => {
        const ofKind = items.filter((c) => c.kind === kind);
        return ofKind.length === 0 ? null : (
          <section key={kind} className="space-y-2">
            <h2 className="text-lg font-semibold">{t(`budgets.${kind}`)}</h2>
            <ul className="divide-y divide-border rounded-lg border border-border">
              {ofKind.map((c) => (
                <li
                  key={c.id}
                  className="space-y-2 p-3"
                  data-testid="budget-category"
                  data-active={c.active ? "true" : "false"}
                >
                  <p className={c.active ? "font-medium" : "text-muted line-through"}>
                    {budgetName(c.names, locale)}
                  </p>
                  <p className="text-sm text-muted">
                    {c.sources.length === 0
                      ? t("budgets.categories.noSource")
                      : c.sources.map((s) => t(enumKey("budgets.sources", s))).join(", ")}
                    {c.accountNumbers.length > 0
                      ? ` · ${t("budgets.categories.accountList", { numbers: c.accountNumbers.join(", ") })}`
                      : ""}
                  </p>
                  {access.manage ? (
                    <div className="flex flex-wrap items-start gap-3">
                      <ActionForm action="budget-category-active">
                        <input type="hidden" name="clubId" value={clubId} />
                        <input type="hidden" name="categoryId" value={c.id} />
                        <input type="hidden" name="active" value={c.active ? "false" : "true"} />
                        <button type="submit" className={secondaryButtonClass}>
                          {t(
                            c.active
                              ? "cashDesks.categories.deactivate"
                              : "cashDesks.categories.activate",
                          )}
                        </button>
                      </ActionForm>
                      <details className="text-sm">
                        <summary className="cursor-pointer py-1 text-accent underline">
                          {t("cashDesks.categories.edit")}
                        </summary>
                        <ActionForm
                          action="budget-category-update"
                          className="mt-2 grid gap-2 sm:grid-cols-3"
                        >
                          <input type="hidden" name="clubId" value={clubId} />
                          <input type="hidden" name="categoryId" value={c.id} />
                          {nameFields(c.names)}
                          <fieldset className="space-y-1 sm:col-span-3">
                            <legend className="text-xs text-muted">
                              {t("budgets.categories.sources")}
                            </legend>
                            {BUDGET_SOURCES.filter((s) => BUDGET_SOURCE_KINDS[s] === kind).map(
                              (s) => (
                                <label key={s} className="flex min-h-9 items-center gap-2">
                                  <input
                                    type="checkbox"
                                    name="source"
                                    value={s}
                                    defaultChecked={c.sources.includes(s)}
                                  />
                                  {t(enumKey("budgets.sources", s))}
                                </label>
                              ),
                            )}
                          </fieldset>
                          {accountField(c.accountNumbers)}
                          <div className="sm:col-span-3">
                            <button type="submit" className={secondaryButtonClass}>
                              {t("budgets.save")}
                            </button>
                          </div>
                        </ActionForm>
                      </details>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {access.manage && items.length > 0 ? (
        <section className="space-y-2" aria-labelledby="category-new">
          <h2 id="category-new" className="text-lg font-semibold">
            {t("cashDesks.categories.new")}
          </h2>
          <ActionForm
            action="budget-category-create"
            className="grid max-w-2xl gap-2 sm:grid-cols-3"
            testId="budget-category-create"
          >
            <input type="hidden" name="clubId" value={clubId} />
            <label className="space-y-1 sm:col-span-3">
              <span className="block text-xs text-muted">{t("cashDesks.categories.kind")}</span>
              <select name="kind" className={inputClass}>
                <option value="income">{t("budgets.income")}</option>
                <option value="cost">{t("budgets.cost")}</option>
              </select>
            </label>
            {nameFields()}
            {accountField([])}
            <div className="sm:col-span-3">
              <button type="submit" className={buttonClass}>
                {t("cashDesks.categories.add")}
              </button>
            </div>
          </ActionForm>
        </section>
      ) : null}
    </div>
  );
}
