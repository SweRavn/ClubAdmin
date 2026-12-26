// SPDX-License-Identifier: AGPL-3.0-only
// Invoicing (P3.7, P3.10): choose the fees, the day whose periods are
// invoiced and how invoices are put together (decision 3); the server works
// out the invoices and the run's own page shows them before they are sent.
// A run only adds what is missing, so it can be run again for those who
// joined. The runs under way and those sent below. For club.fees.manage.
import { enumKey } from "@laganda/i18n";
import { FEE_INVOICE_GROUPINGS } from "@laganda/shared";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass } from "../../../../../../components/action-form.tsx";
import { money } from "../../../../../../components/billing.tsx";
import { date, feeAccess, FeesNav } from "../../../../../../components/fees.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getFeePlans, getFeeRuns, getOpenFeeRuns } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("fees.runsTitle") };
}

export default async function FeeRunsPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const { club, permissions } = await feeAccess(clubId);
  if (!permissions.includes("club.fees.manage")) notFound();
  const [plans, runs, open] = await Promise.all([
    getFeePlans(club.id),
    getFeeRuns(club.id),
    getOpenFeeRuns(club.id),
  ]);
  const active = plans.items.filter((p) => p.active);
  const today = new Date().toISOString().slice(0, 10);
  const base = `/clubs/${club.id}/fees/runs`;
  return (
    <div className="space-y-6" data-testid="fee-runs">
      <PageHeading helpTopic="fees.runs">{t("fees.runsTitle")}</PageHeading>
      <FeesNav clubId={club.id} current="runs" manage />
      <FormError code={query.error} />
      {query.cancelled ? <Notice>{t("fees.runCancelled")}</Notice> : null}

      {active.length === 0 ? (
        <p className="text-muted">{t("fees.runNoPlans")}</p>
      ) : (
        <ActionForm action="create-fee-run" className="space-y-3" testId="fee-run-form">
          <input type="hidden" name="clubId" value={club.id} />
          <label className="block max-w-md space-y-1">
            <span className="block text-sm font-medium">{t("fees.runName")}</span>
            <input
              name="name"
              required
              maxLength={100}
              className={inputClass}
              data-testid="fee-run-name"
            />
          </label>
          <fieldset className="space-y-1">
            <legend className="text-sm font-medium">{t("fees.runPlans")}</legend>
            {active.map((p) => (
              <label key={p.id} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="planId"
                  value={p.id}
                  data-testid="fee-run-plan"
                  data-plan-name={p.name}
                />
                {p.name} · {money(locale, p.amountMinor, p.currency)}
              </label>
            ))}
          </fieldset>
          <div className="flex flex-wrap items-end gap-3">
            <label className="space-y-1">
              <span className="block text-sm font-medium">{t("fees.runOnDate")}</span>
              <input name="onDate" type="date" defaultValue={today} className={inputClass} />
            </label>
            <label className="space-y-1">
              <span className="block text-sm font-medium">{t("fees.grouping")}</span>
              <select name="grouping" defaultValue="per_payer" className={inputClass}>
                {FEE_INVOICE_GROUPINGS.map((g) => (
                  <option key={g} value={g}>
                    {t(enumKey("fees.groupings", g))}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className={buttonClass} data-testid="fee-run-start">
              {t("fees.runStart")}
            </button>
          </div>
          <p className="text-sm text-muted">{t("fees.runStartHint")}</p>
        </ActionForm>
      )}

      {open.items.length > 0 ? (
        <section className="space-y-2" aria-labelledby="fee-runs-open">
          <h2 id="fee-runs-open" className="text-lg font-semibold">
            {t("fees.runsOpen")}
          </h2>
          <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
            {open.items.map((r) => (
              <li
                key={r.id}
                className="p-3 text-sm"
                data-testid="fee-run-open"
                data-status={r.status}
              >
                <a href={`${base}/${r.id}`} className="font-medium underline">
                  {r.name}
                </a>{" "}
                · {date(locale, r.onDate)} · {t(enumKey("fees.runStatus", r.status))}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="space-y-2" aria-labelledby="fee-runs-sent">
        <h2 id="fee-runs-sent" className="text-lg font-semibold">
          {t("fees.runsSent")}
        </h2>
        {runs.items.length === 0 ? (
          <p className="text-sm text-muted">{t("fees.runsEmpty")}</p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
            {runs.items.map((r) => (
              <li key={r.id} className="p-3 text-sm" data-testid="fee-run">
                <a
                  href={`/clubs/${club.id}/fees/invoices?runId=${r.id}`}
                  className="font-medium underline"
                >
                  {r.name}
                </a>{" "}
                · {date(locale, r.onDate)} ·{" "}
                {t("fees.runSummary", {
                  invoices: r.invoiceCount,
                  total: money(locale, r.totalMinor, r.currency),
                })}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
