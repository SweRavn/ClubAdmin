// SPDX-License-Identifier: AGPL-3.0-only
// Reports of the books (P3.5): the journal, an account's ledger, the trial
// balance, the income statement (with the year before), the balance sheet
// and VAT, for a year or a period and a cost centre or project; each as CSV.
import { enumKey } from "@laganda/i18n";
import {
  ACCOUNTING_REPORTS,
  type AccountingReport,
  type BalanceSheet,
  type IncomeStatement,
  isUuid,
  type Journal,
  type Ledger,
  type TrialBalance,
  type VatReport,
} from "@laganda/shared";
import { getLocale, getTranslations } from "next-intl/server";

import {
  accountingAccess,
  AccountingTabs,
  centreTree,
  defaultYear,
  formatDay,
  formatMinor,
  objectLabel,
  yearLabel,
} from "../../../../../../components/accounting.tsx";
import { inputClass, secondaryButtonClass } from "../../../../../../components/action-form.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import {
  currentPath,
  getAccountingObjects,
  getAccountingReport,
  getClub,
  getFiscalYears,
  getLedgerAccounts,
  requireSession,
} from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("accounting.reports.title") };
}

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

export default async function ReportsPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const club = await getClub(clubId);
  await accountingAccess(club.id);
  const years = await getFiscalYears(club.id, locale);
  const items = years.page?.items ?? [];
  const year = items.find((y) => y.id === one(query.fiscalYearId)) ?? defaultYear(items);
  const report: AccountingReport =
    ACCOUNTING_REPORTS.find((r) => r === one(query.report)) ?? "trial-balance";
  const [accounts, objects] = await Promise.all([
    getLedgerAccounts(club.id),
    getAccountingObjects(club.id),
  ]);
  const filters = {
    from: isDate(one(query.from)) ? one(query.from) : "",
    to: isDate(one(query.to)) ? one(query.to) : "",
    date: isDate(one(query.date)) ? one(query.date) : "",
    costCentreId: isUuid(one(query.costCentreId)) ? one(query.costCentreId) : "",
    projectId: isUuid(one(query.projectId)) ? one(query.projectId) : "",
    accountId: isUuid(one(query.accountId)) ? one(query.accountId) : "",
  };
  const reportQuery = new URLSearchParams();
  if (year) reportQuery.set("fiscalYearId", year.id);
  if (report === "balance-sheet") {
    if (filters.date) reportQuery.set("date", filters.date);
  } else {
    if (filters.from) reportQuery.set("from", filters.from);
    if (filters.to) reportQuery.set("to", filters.to);
  }
  if (["ledger", "trial-balance", "income-statement"].includes(report)) {
    if (filters.costCentreId) reportQuery.set("costCentreId", filters.costCentreId);
    if (filters.projectId) reportQuery.set("projectId", filters.projectId);
  }
  if (report === "ledger") {
    if (filters.accountId) reportQuery.set("accountId", filters.accountId);
  }
  const ready = year !== null && (report !== "ledger" || filters.accountId !== "");
  const result = ready
    ? await getAccountingReport(club.id, report, String(reportQuery), locale)
    : null;
  const money = (minor: number) => formatMinor(minor, year?.currency ?? "SEK", locale);
  const [session, path] = await Promise.all([requireSession(), currentPath()]);
  // Cost centres as a tree (P3.20): a group's under its parent group's; a
  // report on a cost centre totals those below it too.
  const centres = centreTree(objects.items.filter((o) => o.dimension === "cost_centre"));
  const projects = objects.items.filter((o) => o.dimension === "project");
  const chosen = (id: string | null) =>
    id ? (objects.items.find((o) => o.id === id) ?? null) : null;
  const centre = chosen(reportQuery.get("costCentreId"));
  const project = chosen(reportQuery.get("projectId"));
  // From a sum to the lines behind it, for the same period, cost centre and project.
  const ledgerHref = (accountId: string) => {
    const q = new URLSearchParams(reportQuery);
    q.set("report", "ledger");
    q.set("accountId", accountId);
    if (q.has("date")) {
      q.set("to", q.get("date") ?? "");
      q.delete("date");
    }
    return `/clubs/${club.id}/accounting/reports?${q}`;
  };

  return (
    <div className="space-y-6" data-testid="reports-page">
      <PageHeading helpTopic="accounting.reports">{t("accounting.reports.title")}</PageHeading>
      <AccountingTabs clubId={club.id} current="reports" />
      <FormError code={query.error ?? years.error ?? undefined} />
      {year ? (
        <form method="get" className="grid gap-3 sm:grid-cols-4" data-testid="report-form">
          <label className="space-y-1">
            <span className="text-sm font-medium">{t("accounting.reports.report")}</span>
            <select
              name="report"
              defaultValue={report}
              className={inputClass}
              data-testid="report-select"
            >
              {ACCOUNTING_REPORTS.map((r) => (
                <option key={r} value={r}>
                  {t(enumKey("accounting.reports.names", r))}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-sm font-medium">{t("accounting.yearLabel")}</span>
            <select name="fiscalYearId" defaultValue={year.id} className={inputClass}>
              {items.map((y) => (
                <option key={y.id} value={y.id}>
                  {yearLabel(y)}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1">
            <span className="text-sm font-medium">{t("accounting.reports.from")}</span>
            <input type="date" name="from" defaultValue={filters.from} className={inputClass} />
          </label>
          <label className="space-y-1">
            <span className="text-sm font-medium">{t("accounting.reports.to")}</span>
            <input type="date" name="to" defaultValue={filters.to} className={inputClass} />
          </label>
          <label className="space-y-1">
            <span className="text-sm font-medium">{t("accounting.reports.date")}</span>
            <input type="date" name="date" defaultValue={filters.date} className={inputClass} />
          </label>
          <label className="space-y-1">
            <span className="text-sm font-medium">{t("accounting.reports.account")}</span>
            <select name="accountId" defaultValue={filters.accountId} className={inputClass}>
              <option value="" />
              {accounts.items.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.number} {a.name}
                </option>
              ))}
            </select>
          </label>
          {centres.length > 0 ? (
            <label className="space-y-1">
              <span className="text-sm font-medium">{t("accounting.voucherForm.costCentre")}</span>
              <select
                name="costCentreId"
                defaultValue={filters.costCentreId}
                className={inputClass}
              >
                <option value="" />
                {centres.map(({ object: o, level }) => (
                  <option key={o.id} value={o.id}>
                    {"\u00a0\u00a0".repeat(level)}
                    {objectLabel(o)}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          {projects.length > 0 ? (
            <label className="space-y-1">
              <span className="text-sm font-medium">{t("accounting.voucherForm.project")}</span>
              <select name="projectId" defaultValue={filters.projectId} className={inputClass}>
                <option value="" />
                {projects.map((o) => (
                  <option key={o.id} value={o.id}>
                    {objectLabel(o)}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <div className="flex items-end">
            <button type="submit" className={secondaryButtonClass} data-testid="report-show">
              {t("accounting.show")}
            </button>
          </div>
          <p className="text-sm text-muted sm:col-span-4">
            {t("accounting.reports.filtersHint")}{" "}
            <a href={`/clubs/${club.id}/accounting/objects`} className="underline">
              {t("accounting.reports.manageObjects")}
            </a>
          </p>
        </form>
      ) : (
        <p>{t("accounting.noYears")}</p>
      )}
      {year && report === "ledger" && !filters.accountId ? (
        <p>{t("accounting.reports.chooseAccount")}</p>
      ) : null}
      {result?.error ? <FormError code={result.error} /> : null}
      {result?.page && year ? (
        <section className="space-y-3" data-testid="report">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-semibold">
              {t(enumKey("accounting.reports.names", report))} · {yearLabel(year)}
              {centre ? (
                <span className="block text-base font-normal" data-testid="report-cost-centre">
                  {t("accounting.reports.filteredCostCentre", { name: objectLabel(centre) })}
                </span>
              ) : null}
              {project ? (
                <span className="block text-base font-normal" data-testid="report-project">
                  {t("accounting.reports.filteredProject", { name: objectLabel(project) })}
                </span>
              ) : null}
            </h2>
            <form method="post" action={`/clubs/${club.id}/accounting/download`}>
              <input type="hidden" name="csrf" value={session.record.csrf} />
              <input type="hidden" name="back" value={path} />
              <input type="hidden" name="kind" value="report" />
              <input type="hidden" name="report" value={report} />
              {[...reportQuery].map(([k, v]) => (
                <input key={k} type="hidden" name={k} value={v} />
              ))}
              <button type="submit" className={secondaryButtonClass} data-testid="report-csv">
                {t("accounting.reports.csv")}
              </button>
            </form>
          </div>
          <ReportBody
            report={report}
            data={result.page}
            money={money}
            locale={locale}
            clubId={club.id}
            ledgerHref={ledgerHref}
          />
        </section>
      ) : null}
    </div>
  );
}

const th = "py-2 pr-3";
const num = "py-2 pr-3 text-right whitespace-nowrap";

async function ReportBody({
  report,
  data,
  money,
  locale,
  clubId,
  ledgerHref,
}: {
  report: AccountingReport;
  data: unknown;
  money: (minor: number) => string;
  locale: string;
  clubId: string;
  ledgerHref: (accountId: string) => string;
}) {
  const t = await getTranslations();
  const ledgerLink = (a: { id: string; number: string; name: string }) => (
    <a href={ledgerHref(a.id)} className="hover:underline">
      {a.number} {a.name}
    </a>
  );
  const voucherLink = (id: string, label: string) => (
    <a href={`/clubs/${clubId}/accounting/vouchers/${id}`} className="underline">
      {label}
    </a>
  );
  switch (report) {
    case "trial-balance": {
      const tb = data as TrialBalance;
      return (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm" data-testid="trial-balance">
            <thead className="text-muted">
              <tr>
                <th className={th}>{t("accounting.voucherForm.account")}</th>
                <th className={`${th} text-right`}>{t("accounting.reports.opening")}</th>
                <th className={`${th} text-right`}>{t("accounting.voucherForm.debit")}</th>
                <th className={`${th} text-right`}>{t("accounting.voucherForm.credit")}</th>
                <th className={`${th} text-right`}>{t("accounting.reports.closing")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {tb.rows.map((r) => (
                <tr key={r.account.id}>
                  <td className={th}>{ledgerLink(r.account)}</td>
                  <td className={num}>{money(r.openingMinor)}</td>
                  <td className={num}>{money(r.debitMinor)}</td>
                  <td className={num}>{money(r.creditMinor)}</td>
                  <td className={num}>{money(r.closingMinor)}</td>
                </tr>
              ))}
            </tbody>
            <tfoot className="font-medium">
              <tr>
                <td className={th}>{t("accounting.voucher.total")}</td>
                <td />
                <td className={num}>{money(tb.debitMinor)}</td>
                <td className={num}>{money(tb.creditMinor)}</td>
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
      );
    }
    case "income-statement":
    case "balance-sheet": {
      const statement = data as IncomeStatement | BalanceSheet;
      const comparison = "comparison" in statement ? statement.comparison !== null : true;
      return (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm" data-testid={report}>
            <thead className="text-muted">
              <tr>
                <th className={th}>{t("accounting.voucherForm.account")}</th>
                <th className={`${th} text-right`}>{t("accounting.reports.amount")}</th>
                {comparison ? (
                  <th className={`${th} text-right`}>{t("accounting.reports.comparison")}</th>
                ) : null}
              </tr>
            </thead>
            {statement.sections.map((s) => (
              <tbody key={s.key} className="divide-y divide-border">
                <tr>
                  <th className={`${th} pt-4`} colSpan={3}>
                    {s.name}
                  </th>
                </tr>
                {s.accounts.map((a) => (
                  <tr key={a.account.id}>
                    <td className={th}>{ledgerLink(a.account)}</td>
                    <td className={num}>{money(a.amountMinor)}</td>
                    {comparison ? (
                      <td className={num}>
                        {a.comparisonMinor === null ? "" : money(a.comparisonMinor)}
                      </td>
                    ) : null}
                  </tr>
                ))}
                <tr className="font-medium">
                  <td className={th}>{t("accounting.reports.sectionTotal", { name: s.name })}</td>
                  <td className={num}>{money(s.totalMinor)}</td>
                  {comparison ? (
                    <td className={num}>
                      {s.comparisonMinor === null ? "" : money(s.comparisonMinor)}
                    </td>
                  ) : null}
                </tr>
              </tbody>
            ))}
            <tfoot className="font-semibold">
              {"resultMinor" in statement ? (
                <tr>
                  <td className={th}>{t("accounting.reports.result")}</td>
                  <td className={num} data-testid="report-result">
                    {money(statement.resultMinor)}
                  </td>
                  {comparison ? (
                    <td className={num}>
                      {statement.comparisonResultMinor === null
                        ? ""
                        : money(statement.comparisonResultMinor)}
                    </td>
                  ) : null}
                </tr>
              ) : (
                <>
                  <tr>
                    <td className={th}>{t("accounting.reports.yearResult")}</td>
                    <td className={num}>{money(statement.yearResultMinor)}</td>
                  </tr>
                  <tr>
                    <td className={th}>{t("accounting.reports.assets")}</td>
                    <td className={num}>{money(statement.assetsMinor)}</td>
                  </tr>
                  <tr>
                    <td className={th}>{t("accounting.reports.equityLiabilities")}</td>
                    <td className={num}>{money(statement.equityLiabilitiesMinor)}</td>
                  </tr>
                </>
              )}
            </tfoot>
          </table>
        </div>
      );
    }
    case "journal": {
      const journal = data as Journal;
      return (
        <ul className="divide-y divide-border" data-testid="journal">
          {journal.items.map((v) => (
            <li key={v.voucherId} className="space-y-1 py-2">
              <p className="font-medium">
                {voucherLink(v.voucherId, `${v.series}${v.number}`)} · {formatDay(v.date, locale)} ·{" "}
                {v.text}
              </p>
              <ul className="text-sm">
                {v.lines.map((l, i) => (
                  <li key={i} className="flex flex-wrap gap-3">
                    <span>
                      {l.account.number} {l.account.name}
                    </span>
                    <span>{l.debitMinor ? money(l.debitMinor) : `−${money(l.creditMinor)}`}</span>
                    {l.costCentre || l.project || l.text ? (
                      <span className="text-muted">
                        {[l.costCentre, l.project, l.text].filter(Boolean).join(" · ")}
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
      );
    }
    case "ledger": {
      const ledger = data as Ledger;
      return (
        <div className="overflow-x-auto">
          <p className="text-sm">
            {ledger.account.number} {ledger.account.name} · {t("accounting.reports.opening")}{" "}
            {money(ledger.openingMinor)}
          </p>
          <table className="w-full text-left text-sm" data-testid="ledger">
            <thead className="text-muted">
              <tr>
                <th className={th}>{t("accounting.vouchers.number")}</th>
                <th className={th}>{t("accounting.vouchers.date")}</th>
                <th className={th}>{t("accounting.vouchers.text")}</th>
                <th className={`${th} text-right`}>{t("accounting.voucherForm.debit")}</th>
                <th className={`${th} text-right`}>{t("accounting.voucherForm.credit")}</th>
                <th className={`${th} text-right`}>{t("accounting.reports.balance")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {ledger.items.map((l) => (
                <tr key={l.lineId}>
                  <td className={th}>{voucherLink(l.voucherId, `${l.series}${l.number}`)}</td>
                  <td className={th}>{formatDay(l.date, locale)}</td>
                  <td className={th}>{l.text}</td>
                  <td className={num}>{l.debitMinor ? money(l.debitMinor) : ""}</td>
                  <td className={num}>{l.creditMinor ? money(l.creditMinor) : ""}</td>
                  <td className={num}>{money(l.balanceMinor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    }
    case "vat": {
      const vat = data as VatReport;
      return (
        <div className="space-y-3" data-testid="vat">
          <table className="w-full text-left text-sm">
            <thead className="text-muted">
              <tr>
                <th className={th}>{t("accounting.reports.vatCode")}</th>
                <th className={`${th} text-right`}>{t("accounting.reports.vatBase")}</th>
                <th className={`${th} text-right`}>{t("accounting.reports.vat")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {vat.codes.map((c) => (
                <tr key={c.code}>
                  <td className={th}>
                    {c.code} {c.name}
                  </td>
                  <td className={num}>{money(c.baseMinor)}</td>
                  <td className={num}>{money(c.vatMinor)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="font-medium">
            {t("accounting.reports.vatNet", { amount: money(vat.netMinor) })}
          </p>
        </div>
      );
    }
  }
}
