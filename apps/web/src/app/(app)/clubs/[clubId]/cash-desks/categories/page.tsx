// SPDX-License-Identifier: AGPL-3.0-only
// The club's cash desk categories (P3.8 decision 5): income and costs, each
// with its names in Swedish, English and Norwegian and the account its
// entries are posted to (none: the posting role's account). Seeded from the
// country pack with the first desk. The treasurer adds and renames them and
// takes one out of use with one tap (the keepers only choose); the club's
// readers see them.
import { enumKey } from "@laganda/i18n";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../components/action-form.tsx";
import {
  cashDeskAccess,
  CashDesksNav,
  categoryName,
} from "../../../../../../components/cash-desks.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getCashDeskCategories } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("cashDesks.categories.title") };
}

export default async function CashDeskCategoriesPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const access = await cashDeskAccess(clubId);
  if (!access.read) notFound();
  const list = await getCashDeskCategories(clubId);
  const items = list?.items ?? [];
  const nameFields = (names?: { sv: string; en: string; nb: string }) => (
    <>
      {(["Sv", "En", "Nb"] as const).map((l) => (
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
      ))}
    </>
  );
  return (
    <div className="space-y-6" data-testid="cash-desk-categories">
      <div>
        <PageHeading helpTopic="cash-desks.club">{t("cashDesks.categories.title")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("cashDesks.categories.intro")}</p>
      </div>
      <CashDesksNav clubId={clubId} current="categories" />
      <FormError code={query.error} />
      {query.saved || query.added ? <Notice>{t("cashDesks.saved")}</Notice> : null}
      {items.length === 0 ? <p className="text-muted">{t("cashDesks.categories.empty")}</p> : null}
      {(["income", "cost"] as const).map((kind) => (
        <section key={kind} className="space-y-2">
          <h2 className="text-lg font-semibold">{t(`cashDesks.categories.${kind}`)}</h2>
          <ul className="divide-y divide-border rounded-lg border border-border">
            {items
              .filter((c) => c.kind === kind)
              .map((c) => (
                <li
                  key={c.id}
                  className="space-y-2 p-3"
                  data-testid="cash-desk-category"
                  data-active={c.active ? "true" : "false"}
                >
                  <p className="flex flex-wrap items-center gap-2">
                    <span className={c.active ? "font-medium" : "text-muted line-through"}>
                      {categoryName(c.names, locale)}
                    </span>
                    <span className="text-sm text-muted">
                      {c.accountNumber
                        ? t("cashDesks.categories.account", { account: c.accountNumber })
                        : t("cashDesks.categories.roleAccount")}
                    </span>
                  </p>
                  {access.manage ? (
                    <div className="flex flex-wrap items-start gap-3">
                      <ActionForm action="cash-desk-category-active">
                        <input type="hidden" name="clubId" value={clubId} />
                        <input type="hidden" name="categoryId" value={c.id} />
                        <input type="hidden" name="active" value={c.active ? "false" : "true"} />
                        <button type="submit" className={secondaryButtonClass}>
                          {c.active
                            ? t("cashDesks.categories.deactivate")
                            : t("cashDesks.categories.activate")}
                        </button>
                      </ActionForm>
                      <details className="text-sm">
                        <summary className="cursor-pointer text-accent underline">
                          {t("cashDesks.categories.edit")}
                        </summary>
                        <ActionForm
                          action="cash-desk-category-update"
                          className="mt-2 grid gap-2 sm:grid-cols-4"
                        >
                          <input type="hidden" name="clubId" value={clubId} />
                          <input type="hidden" name="categoryId" value={c.id} />
                          {nameFields(c.names)}
                          <label className="space-y-1">
                            <span className="block text-xs text-muted">
                              {t("cashDesks.account")}
                            </span>
                            <input
                              name="accountNumber"
                              inputMode="numeric"
                              maxLength={10}
                              defaultValue={c.accountNumber ?? ""}
                              className={inputClass}
                            />
                          </label>
                          <div className="sm:col-span-4">
                            <button type="submit" className={secondaryButtonClass}>
                              {t("cashDesks.save")}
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
      ))}
      {access.manage ? (
        <section className="space-y-2" aria-labelledby="category-new">
          <h2 id="category-new" className="text-lg font-semibold">
            {t("cashDesks.categories.new")}
          </h2>
          <ActionForm
            action="cash-desk-category-create"
            className="grid max-w-2xl gap-2 sm:grid-cols-4"
          >
            <input type="hidden" name="clubId" value={clubId} />
            <label className="space-y-1">
              <span className="block text-xs text-muted">{t("cashDesks.categories.kind")}</span>
              <select name="kind" className={inputClass}>
                <option value="income">{t(enumKey("cashDesks.kinds", "deposit"))}</option>
                <option value="cost">{t(enumKey("cashDesks.kinds", "cost"))}</option>
              </select>
            </label>
            {nameFields()}
            <label className="space-y-1">
              <span className="block text-xs text-muted">{t("cashDesks.account")}</span>
              <input
                name="accountNumber"
                inputMode="numeric"
                maxLength={10}
                className={inputClass}
              />
            </label>
            <div className="sm:col-span-4">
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
