// SPDX-License-Identifier: AGPL-3.0-only
// Lagkassor (P3.8): the treasurer's overview of every team cash desk —
// balance, the period's income and costs, money held in the club's account
// for the desk ("att föra över"), costs without a receipt or an
// explanation, the last reconciliation — with the club's sums per
// currency, the CSV export of the period, and for club.cash_desks.manage
// creating a desk and recording a transfer (both with a second factor).
// Each desk's name opens its ledger (the group's cash desk page).
import { enumKey } from "@laganda/i18n";
import { isUuid } from "@laganda/shared";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import {
  amount,
  calendarDate,
  cashDeskAccess,
  CashDesksNav,
} from "../../../../../components/cash-desks.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getCashDeskOverview, getClubGroups } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("cashDesks.title") };
}

const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : "");
const dateOrNull = (value: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null);

export default async function CashDesksPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const access = await cashDeskAccess(clubId);
  if (!access.read) notFound();
  const from = dateOrNull(one(query.from));
  const to = dateOrNull(one(query.to));
  const cursor = isUuid(one(query.cursor)) ? one(query.cursor) : null;
  const [overview, groups] = await Promise.all([
    getCashDeskOverview(clubId, from, to, cursor),
    access.manage ? getClubGroups(clubId) : Promise.resolve([]),
  ]);
  if (overview === null) {
    return (
      <div className="space-y-4">
        <PageHeading helpTopic="cash-desks.club">{t("cashDesks.title")}</PageHeading>
        <p className="text-muted" data-testid="cash-desks-unavailable">
          {t("cashDesks.unavailable")}
        </p>
      </div>
    );
  }
  const withDesk = new Set(overview.items.map((r) => r.desk.groupId));
  const free = groups.filter((g) => !withDesk.has(g.id) && !g.archived);
  const active = overview.items.filter((r) => r.desk.status === "active");
  const base = `/clubs/${clubId}/cash-desks`;
  const period = overview.period;
  const exportHref = `${base}/export?from=${period.from}&to=${period.to}`;
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-6" data-testid="cash-desks">
      <div>
        <PageHeading helpTopic="cash-desks.club">{t("cashDesks.title")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("cashDesks.intro")}</p>
      </div>
      <CashDesksNav clubId={clubId} current="overview" />
      <FormError code={query.error} />
      {one(query.created) ? <Notice>{t("cashDesks.created")}</Notice> : null}
      {one(query.saved) ? <Notice>{t("cashDesks.saved")}</Notice> : null}

      <form
        method="get"
        className="flex flex-wrap items-end gap-3 text-sm"
        data-testid="cash-desks-period"
      >
        <label className="space-y-1">
          <span className="block">{t("cashDesks.from")}</span>
          <input type="date" name="from" defaultValue={period.from} className={inputClass} />
        </label>
        <label className="space-y-1">
          <span className="block">{t("cashDesks.to")}</span>
          <input type="date" name="to" defaultValue={period.to} className={inputClass} />
        </label>
        <button type="submit" className={secondaryButtonClass}>
          {t("cashDesks.showPeriod")}
        </button>
        <a href={exportHref} className="text-accent underline" data-testid="cash-desks-export">
          {t("cashDesks.export")}
        </a>
      </form>

      {overview.totals.length > 0 ? (
        <ul className="flex flex-wrap gap-4 text-sm" data-testid="cash-desks-totals">
          {overview.totals.map((x) => (
            <li key={x.currency} className="rounded-lg border border-border p-3">
              <p className="text-muted">{t("cashDesks.totalDesks", { count: x.desks })}</p>
              <p className="text-lg font-semibold">{amount(locale, x.balanceMinor, x.currency)}</p>
              {x.heldMinor !== 0 ? (
                <p>
                  {t("cashDesks.heldTotal", { amount: amount(locale, x.heldMinor, x.currency) })}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {overview.items.length === 0 ? (
        <p className="text-muted" data-testid="cash-desks-empty">
          {t("cashDesks.empty")}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="cash-desks-table">
            <thead>
              <tr className="text-left">
                <th className="p-2">{t("cashDesks.desk")}</th>
                <th className="p-2">{t("cashDesks.holding")}</th>
                <th className="p-2 text-right">{t("cashDesks.balance")}</th>
                <th className="p-2 text-right">{t("cashDesks.income")}</th>
                <th className="p-2 text-right">{t("cashDesks.costs")}</th>
                <th className="p-2 text-right">{t("cashDesks.held")}</th>
                <th className="p-2 text-right">{t("cashDesks.missingReceipts")}</th>
                <th className="p-2">{t("cashDesks.reconciled")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {overview.items.map((row) => {
                const d = row.desk;
                return (
                  <tr key={d.id} data-testid="cash-desk-row" data-desk-id={d.id}>
                    <td className="p-2">
                      <a href={`/groups/${d.groupId}/cash-desk`} className="text-accent underline">
                        {d.name}
                      </a>
                      {d.status === "closed" ? (
                        <span className="ml-2 text-xs text-muted">{t("cashDesks.closedDesk")}</span>
                      ) : null}
                    </td>
                    <td className="p-2">{t(enumKey("cashDesks.holdings", d.holding))}</td>
                    <td className="p-2 text-right" data-testid="cash-desk-balance">
                      {amount(locale, d.balanceMinor, d.currency)}
                    </td>
                    <td className="p-2 text-right">
                      {amount(locale, row.incomeMinor, d.currency)}
                    </td>
                    <td className="p-2 text-right">{amount(locale, row.costsMinor, d.currency)}</td>
                    <td className="p-2 text-right" data-testid="cash-desk-held">
                      {d.heldMinor !== 0 ? amount(locale, d.heldMinor, d.currency) : ""}
                    </td>
                    <td className="p-2 text-right" data-testid="cash-desk-missing">
                      {row.missingReceipts > 0 ? row.missingReceipts : ""}
                    </td>
                    <td className="p-2" data-testid="cash-desk-reconciled">
                      {row.lastReconciliation
                        ? t("cashDesks.reconciledThrough", {
                            date: calendarDate(locale, row.lastReconciliation.throughDate),
                            difference: amount(
                              locale,
                              row.lastReconciliation.differenceMinor,
                              d.currency,
                            ),
                          })
                        : t("cashDesks.notReconciled")}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {overview.nextCursor ? (
        <a
          href={`${base}?${new URLSearchParams({ from: period.from, to: period.to, cursor: overview.nextCursor })}`}
          className="text-sm text-accent underline"
        >
          {t("cashDesks.more")}
        </a>
      ) : null}

      {access.manage ? (
        <section className="space-y-3" aria-labelledby="cash-desk-transfer">
          <h2 id="cash-desk-transfer" className="text-lg font-semibold">
            {t("cashDesks.transfer.title")}
          </h2>
          <p className="max-w-prose text-sm text-muted">{t("cashDesks.transfer.intro")}</p>
          <ActionForm
            action="cash-desk-transfer"
            className="grid max-w-xl gap-3 sm:grid-cols-2"
            testId="cash-desk-transfer-form"
          >
            <input type="hidden" name="clubId" value={clubId} />
            <label className="space-y-1">
              <span className="block text-sm">{t("cashDesks.transfer.from")}</span>
              <select
                name="from"
                className={inputClass}
                defaultValue="club"
                data-testid="transfer-from"
              >
                <option value="club">{t("cashDesks.transfer.club")}</option>
                {active.map((r) => (
                  <option key={r.desk.id} value={r.desk.id}>
                    {r.desk.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-sm">{t("cashDesks.transfer.to")}</span>
              <select name="to" className={inputClass} data-testid="transfer-to">
                <option value="club">{t("cashDesks.transfer.club")}</option>
                {active.map((r) => (
                  <option key={r.desk.id} value={r.desk.id}>
                    {r.desk.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-sm">{t("cashDesks.amount")}</span>
              <input
                name="amount"
                inputMode="decimal"
                required
                className={inputClass}
                data-testid="transfer-amount"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-sm">{t("cashDesks.date")}</span>
              <input type="date" name="date" defaultValue={today} required className={inputClass} />
            </label>
            <label className="space-y-1 sm:col-span-2">
              <span className="block text-sm">{t("cashDesks.text")}</span>
              <input
                name="text"
                required
                maxLength={200}
                className={inputClass}
                data-testid="transfer-text"
              />
            </label>
            <label className="flex items-center gap-2 text-sm sm:col-span-2">
              <input type="checkbox" name="held" value="true" data-testid="transfer-held" />
              {t("cashDesks.transfer.held")}
            </label>
            <div className="sm:col-span-2">
              <button type="submit" className={buttonClass} data-testid="transfer-submit">
                {t("cashDesks.transfer.submit")}
              </button>
            </div>
          </ActionForm>
        </section>
      ) : null}

      {access.manage ? (
        <section className="space-y-3" aria-labelledby="cash-desk-create">
          <h2 id="cash-desk-create" className="text-lg font-semibold">
            {t("cashDesks.create.title")}
          </h2>
          <p className="max-w-prose text-sm text-muted">{t("cashDesks.create.intro")}</p>
          {free.length === 0 ? (
            <p className="text-sm text-muted">{t("cashDesks.create.noGroups")}</p>
          ) : (
            <ActionForm
              action="cash-desk-create"
              className="grid max-w-xl gap-3 sm:grid-cols-2"
              testId="cash-desk-create-form"
            >
              <input type="hidden" name="clubId" value={clubId} />
              <label className="space-y-1 sm:col-span-2">
                <span className="block text-sm">{t("cashDesks.create.group")}</span>
                <select name="groupId" required className={inputClass} data-testid="create-group">
                  {free.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="block text-sm">{t("cashDesks.holding")}</span>
                <select name="holding" className={inputClass} data-testid="create-holding">
                  {(["club_account", "own_account", "cash"] as const).map((h) => (
                    <option key={h} value={h}>
                      {t(enumKey("cashDesks.holdings", h))}
                    </option>
                  ))}
                </select>
              </label>
              <label className="space-y-1">
                <span className="block text-sm">{t("cashDesks.account")}</span>
                <input
                  name="assetAccountNumber"
                  inputMode="numeric"
                  maxLength={10}
                  className={inputClass}
                />
                <span className="block text-xs text-muted">{t("cashDesks.accountHelp")}</span>
              </label>
              <label className="space-y-1">
                <span className="block text-sm">{t("cashDesks.create.opening")}</span>
                <input
                  name="openingBalance"
                  inputMode="decimal"
                  className={inputClass}
                  data-testid="create-opening"
                />
              </label>
              <label className="space-y-1">
                <span className="block text-sm">{t("cashDesks.create.openingDate")}</span>
                <input type="date" name="openingDate" defaultValue={today} className={inputClass} />
              </label>
              <label className="flex items-center gap-2 text-sm sm:col-span-2">
                <input type="checkbox" name="sharesSummary" value="true" />
                {t("cashDesks.shareSummary")}
              </label>
              <div className="sm:col-span-2">
                <button type="submit" className={buttonClass} data-testid="create-submit">
                  {t("cashDesks.create.submit")}
                </button>
              </div>
            </ActionForm>
          )}
        </section>
      ) : null}
    </div>
  );
}
