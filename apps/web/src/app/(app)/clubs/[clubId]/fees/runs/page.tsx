// SPDX-License-Identifier: AGPL-3.0-only
// Invoicing (P3.7): choose the fees, the day whose periods are invoiced and
// how invoices are put together (decision 3), see the preview (nothing is
// written: who gets what, the discounts, what was invoiced already and who
// has nobody to pay), then send. A run only adds what is missing, so it
// can be run again for those who joined. The runs sent so far below. For
// club.fees.manage. People only as the API presented them (ADR 0022).
import { enumKey } from "@laganda/i18n";
import { FEE_INVOICE_GROUPINGS, isUuid } from "@laganda/shared";
import { PersonName } from "@laganda/ui";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../components/action-form.tsx";
import { money } from "../../../../../../components/billing.tsx";
import { date, feeAccess, FeesNav } from "../../../../../../components/fees.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getFeePlans, getFeeRunPreview, getFeeRuns } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("fees.runsTitle") };
}

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
const many = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []);

export default async function FeeRunsPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const { club, permissions } = await feeAccess(clubId);
  if (!permissions.includes("club.fees.manage")) notFound();
  const [plans, runs] = await Promise.all([getFeePlans(club.id), getFeeRuns(club.id)]);
  const active = plans.items.filter((p) => p.active);
  const today = new Date().toISOString().slice(0, 10);
  const chosen = many(query.planId).filter((id) => isUuid(id));
  const onDate = /^\d{4}-\d{2}-\d{2}$/.test(one(query.onDate)) ? one(query.onDate) : today;
  const grouping = FEE_INVOICE_GROUPINGS.find((g) => g === one(query.grouping)) ?? "per_payer";
  const name = one(query.name).slice(0, 100);
  const preview =
    one(query.preview) === "1" && chosen.length > 0 && name !== ""
      ? await getFeeRunPreview(club.id, { name, planIds: chosen, onDate, grouping })
      : null;
  const planName = new Map(plans.items.map((p) => [p.id, p.name]));
  const protectedLabel = t("protected.tooltip");
  const base = `/clubs/${club.id}/fees/runs`;
  return (
    <div className="space-y-6" data-testid="fee-runs">
      <PageHeading helpTopic="fees.runs">{t("fees.runsTitle")}</PageHeading>
      <FeesNav clubId={club.id} current="runs" manage />
      <FormError code={query.error ?? (preview && !preview.ok ? preview.code : undefined)} />
      {query.sent ? <Notice>{t("fees.runSent")}</Notice> : null}

      {active.length === 0 ? (
        <p className="text-muted">{t("fees.runNoPlans")}</p>
      ) : (
        <form method="get" action={base} className="space-y-3" data-testid="fee-run-form">
          <input type="hidden" name="preview" value="1" />
          <label className="block max-w-md space-y-1">
            <span className="block text-sm font-medium">{t("fees.runName")}</span>
            <input
              name="name"
              required
              maxLength={100}
              defaultValue={name}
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
                  defaultChecked={chosen.includes(p.id)}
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
              <input name="onDate" type="date" defaultValue={onDate} className={inputClass} />
            </label>
            <label className="space-y-1">
              <span className="block text-sm font-medium">{t("fees.grouping")}</span>
              <select name="grouping" defaultValue={grouping} className={inputClass}>
                {FEE_INVOICE_GROUPINGS.map((g) => (
                  <option key={g} value={g}>
                    {t(enumKey("fees.groupings", g))}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className={secondaryButtonClass} data-testid="fee-run-preview">
              {t("fees.runPreview")}
            </button>
          </div>
        </form>
      )}

      {preview?.ok ? (
        <section
          className="space-y-3"
          aria-labelledby="fee-run-result"
          data-testid="fee-run-result"
        >
          <h2 id="fee-run-result" className="text-lg font-semibold">
            {t("fees.runPreviewTitle")}
          </h2>
          <p data-testid="fee-run-counts">
            {t("fees.runCounts", {
              invoices: preview.value.invoiceCount,
              lines: preview.value.lineCount,
              total: money(locale, preview.value.totalMinor, preview.value.currency),
            })}
            {preview.value.alreadyInvoiced > 0
              ? ` ${t("fees.runAlready", { count: preview.value.alreadyInvoiced })}`
              : ""}
            {preview.value.exempted > 0
              ? ` ${t("fees.runExempted", { count: preview.value.exempted })}`
              : ""}
          </p>
          {preview.value.withoutPayer.length > 0 ? (
            <div
              className="space-y-1 rounded-md bg-protected-soft px-3 py-2"
              data-testid="fee-run-without-payer"
            >
              <p className="font-medium">
                {t("fees.runWithoutPayer", { count: preview.value.withoutPayer.length })}
              </p>
              <ul className="text-sm">
                {preview.value.withoutPayer.slice(0, 50).map((w) => (
                  <li key={`${w.person.id}:${w.planId}`}>
                    <PersonName person={w.person} protectedLabel={protectedLabel} /> ·{" "}
                    {planName.get(w.planId) ?? ""}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {preview.value.invoices.length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm" data-testid="fee-run-invoices">
                <thead>
                  <tr className="text-left">
                    <th className="p-2">{t("fees.payer")}</th>
                    <th className="p-2">{t("fees.line.description")}</th>
                    <th className="p-2">{t("fees.dueDate")}</th>
                    <th className="p-2 text-right">{t("fees.total")}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {preview.value.invoices.map((i, n) => (
                    <tr key={`${i.payer.id}:${n}`} data-testid="fee-run-invoice">
                      <td className="p-2">
                        <PersonName person={i.payer} protectedLabel={protectedLabel} />
                      </td>
                      <td className="p-2">
                        {i.lines.map((l, k) => (
                          <span key={k} className="block">
                            <PersonName person={l.person} protectedLabel={protectedLabel} />:{" "}
                            {l.description} · {money(locale, l.amountMinor, preview.value.currency)}
                            {l.discountMinor > 0
                              ? ` (${l.discounts.map((d) => t(enumKey("fees.discounts", d))).join(", ")} −${money(locale, l.discountMinor, preview.value.currency)})`
                              : ""}
                          </span>
                        ))}
                      </td>
                      <td className="p-2">{date(locale, i.dueDate)}</td>
                      <td className="p-2 text-right">
                        {money(locale, i.totalMinor, preview.value.currency)}
                        {i.creditMinor > 0 ? (
                          <span className="block text-muted" data-testid="fee-run-credit">
                            {t("fees.credits.used", {
                              amount: money(locale, i.creditMinor, preview.value.currency),
                            })}
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {preview.value.truncated ? (
                <p className="text-sm text-muted">{t("fees.runTruncated")}</p>
              ) : null}
            </div>
          ) : null}
          {preview.value.invoiceCount > 0 ? (
            <ActionForm action="confirm-fee-run" testId="fee-run-confirm">
              <input type="hidden" name="clubId" value={club.id} />
              <input type="hidden" name="name" value={name} />
              <input type="hidden" name="onDate" value={onDate} />
              <input type="hidden" name="grouping" value={grouping} />
              {chosen.map((id) => (
                <input key={id} type="hidden" name="planId" value={id} />
              ))}
              <button type="submit" className={buttonClass} data-testid="fee-run-send">
                {t("fees.runSend", { count: preview.value.invoiceCount })}
              </button>
            </ActionForm>
          ) : (
            <p className="text-muted" data-testid="fee-run-nothing">
              {t("fees.runNothing")}
            </p>
          )}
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
