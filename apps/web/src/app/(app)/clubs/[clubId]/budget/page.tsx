// SPDX-License-Identifier: AGPL-3.0-only
// The club's budgets (P3.10, ADR 0076): each with its versions, to open,
// follow up and compare; the treasurer makes a new one (from last year's
// outcome, an earlier version or empty) and says who adopts it.
import { enumKey } from "@laganda/i18n";
import { ADOPTION_BODIES } from "@laganda/shared";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { formatDay } from "../../../../../components/accounting.tsx";
import { ActionForm, buttonClass, inputClass } from "../../../../../components/action-form.tsx";
import { budgetAccess, BudgetTabs, VersionStatus } from "../../../../../components/budgets.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { TapChoice } from "../../../../../components/tap-choice.tsx";
import { getBudgets, getBudgetSettings, getFiscalYears } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("budgets.title") };
}

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);

export default async function BudgetsPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const access = await budgetAccess(clubId);
  if (!access.read) forbidden();
  const page = await getBudgets(clubId, one(query.cursor));
  if (!page) {
    return (
      <div className="space-y-4" data-testid="budgets-page">
        <PageHeading helpTopic="budgets.club">{t("budgets.title")}</PageHeading>
        <p className="text-muted">{t("budgets.unavailable")}</p>
      </div>
    );
  }
  const [settings, years] = await Promise.all([
    getBudgetSettings(clubId),
    access.manage && access.permissions.includes("club.accounting.read")
      ? getFiscalYears(clubId, locale)
      : Promise.resolve(null),
  ]);
  const books = (years?.page?.items.length ?? 0) > 0;
  const base = `/clubs/${clubId}/budget`;
  const start = [
    ["outcome", t("budgets.create.fromOutcome")],
    ["empty", t("budgets.create.fromEmpty")],
    ...page.items.flatMap((b) =>
      b.versions
        .slice(0, 1)
        .map((v) => [v.id, t("budgets.create.fromVersion", { name: b.name, number: v.number })]),
    ),
  ] as [string, string][];
  return (
    <div className="space-y-6" data-testid="budgets-page">
      <div className="space-y-1">
        <PageHeading helpTopic="budgets.club">{t("budgets.title")}</PageHeading>
        <p className="max-w-prose text-sm text-muted">{t("budgets.intro")}</p>
      </div>
      <BudgetTabs clubId={clubId} current="overview" />
      <FormError code={query.error} />
      {query.saved ? <Notice>{t("budgets.saved")}</Notice> : null}
      {query.deleted ? <Notice>{t("budgets.deleted")}</Notice> : null}
      {page.items.length === 0 ? (
        <p className="text-muted" data-testid="budgets-empty">
          {t("budgets.empty")}
        </p>
      ) : (
        <ul className="space-y-3">
          {page.items.map((b) => {
            const followed = b.versions.find((v) => v.status === "adopted");
            const [latest, previous] = b.versions;
            return (
              <li
                key={b.id}
                className="space-y-2 rounded-lg border border-border p-3"
                data-testid="budget"
              >
                <h2 className="text-lg font-semibold">{b.name}</h2>
                <p className="text-sm text-muted">
                  {formatDay(b.startsOn, locale)} – {formatDay(b.endsOn, locale)}
                </p>
                <ul className="flex flex-wrap gap-2">
                  {b.versions.map((v) => (
                    <li key={v.id}>
                      <a
                        href={`${base}/versions/${v.id}`}
                        className="inline-block py-1 underline"
                        data-testid="budget-version"
                      >
                        <VersionStatus version={v} />
                      </a>
                    </li>
                  ))}
                </ul>
                <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  {followed ? (
                    <a
                      href={`${base}/versions/${followed.id}/follow-up`}
                      className="text-accent underline"
                      data-testid="budget-follow-up"
                    >
                      {t("budgets.followUp")}
                    </a>
                  ) : null}
                  {latest && previous ? (
                    <a
                      href={`${base}/compare?a=${previous.id}&b=${latest.id}`}
                      className="text-accent underline"
                    >
                      {t("budgets.compare.link")}
                    </a>
                  ) : null}
                </p>
              </li>
            );
          })}
        </ul>
      )}
      {page.nextCursor ? (
        <a href={`${base}?cursor=${page.nextCursor}`} className="text-accent underline">
          {t("budgets.more")}
        </a>
      ) : null}
      {access.manage ? (
        <section className="space-y-3" aria-labelledby="budget-new">
          <h2 id="budget-new" className="text-lg font-semibold">
            {t("budgets.create.title")}
          </h2>
          <p className="max-w-prose text-sm text-muted">{t("budgets.create.intro")}</p>
          <ActionForm action="budget-create" className="max-w-lg space-y-3" testId="budget-create">
            <input type="hidden" name="clubId" value={clubId} />
            <label className="block space-y-1">
              <span className="text-sm font-medium">{t("budgets.create.startFrom")}</span>
              <select name="startFrom" className={inputClass}>
                {start.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <details>
              <summary className="cursor-pointer py-1 text-sm text-accent underline">
                {t("budgets.create.more")}
              </summary>
              <div className="mt-2 space-y-3">
                <label className="block space-y-1">
                  <span className="text-sm font-medium">{t("budgets.create.name")}</span>
                  <input name="name" maxLength={100} className={inputClass} />
                </label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="text-sm font-medium">{t("budgets.create.startsOn")}</span>
                    <input type="date" name="startsOn" className={inputClass} />
                  </label>
                  <label className="space-y-1">
                    <span className="text-sm font-medium">{t("budgets.create.endsOn")}</span>
                    <input type="date" name="endsOn" className={inputClass} />
                  </label>
                </div>
                <p className="text-xs text-muted">{t("budgets.create.periodHelp")}</p>
                {books ? (
                  <label className="flex min-h-9 items-center gap-2 text-sm">
                    <input type="checkbox" name="byCategory" value="true" />
                    {t("budgets.create.byCategory")}
                  </label>
                ) : (
                  <label className="block space-y-1">
                    <span className="text-sm font-medium">{t("budgets.create.method")}</span>
                    <select name="method" className={inputClass}>
                      <option value="cash">{t("budgets.methods.cash")}</option>
                      <option value="accrual">{t("budgets.methods.accrual")}</option>
                    </select>
                  </label>
                )}
              </div>
            </details>
            <button type="submit" className={buttonClass}>
              {t("budgets.create.submit")}
            </button>
          </ActionForm>
        </section>
      ) : null}
      <section className="space-y-2" aria-labelledby="budget-body">
        <h2 id="budget-body" className="text-lg font-semibold">
          {t("budgets.settings.title")}
        </h2>
        {access.manage ? (
          <ActionForm
            action="budget-settings"
            className="flex flex-wrap gap-2"
            testId="budget-settings"
          >
            <input type="hidden" name="clubId" value={clubId} />
            {ADOPTION_BODIES.map((b) => (
              <TapChoice
                key={b}
                name="adoptingBody"
                value={b}
                chosen={settings.adoptingBody === b}
                testId={`adopting-body-${b}`}
              >
                {t(enumKey("budgets.bodies", b))}
              </TapChoice>
            ))}
          </ActionForm>
        ) : (
          <p>{t(enumKey("budgets.bodies", settings.adoptingBody))}</p>
        )}
      </section>
    </div>
  );
}
