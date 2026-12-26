// SPDX-License-Identifier: AGPL-3.0-only
// The chart of accounts (ADR 0063, amendment of 2026-12-26): the club's
// accounts in number order with their type, VAT code and what is posted to
// them automatically. Those who keep the books add accounts, rename them,
// make them inactive and delete one that was never used; readers see the list.
import { enumKey } from "@laganda/i18n";
import {
  ACCOUNT_KINDS,
  type AccountingSettings,
  isPostingRole,
  isUuid,
  type LedgerAccount,
} from "@laganda/shared";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  accountingAccess,
  AccountingTabs,
  DimensionsExplained,
} from "../../../../../../components/accounting.tsx";
import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import {
  getAccountingSettings,
  getChartOfAccounts,
  getClub,
} from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("accounting.chart.title") };
}

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

export default async function ChartOfAccountsPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const club = await getClub(clubId);
  const access = await accountingAccess(club.id);
  if (!access.read) forbidden();
  const settings = await getAccountingSettings(club.id, locale);
  const on = settings.page?.enabled === true ? settings.page : null;
  const q = one(query.q).trim();
  const cursor = one(query.cursor);
  const chart = on
    ? await getChartOfAccounts(club.id, q, isUuid(cursor) ? cursor : null)
    : { items: [], nextCursor: null };
  const base = `/clubs/${club.id}/accounting/accounts`;
  const notice = (["added", "saved", "deleted"] as const).find((key) => query[key]);
  const errorsInAdd = one(query.fields) !== "" || query.error !== undefined;

  return (
    <div className="space-y-6" data-testid="chart-page">
      <div className="space-y-1">
        <PageHeading helpTopic="accounting.accounts">{t("accounting.chart.title")}</PageHeading>
        <p className="max-w-prose text-muted">{t("accounting.chart.intro")}</p>
      </div>
      {on ? <AccountingTabs clubId={club.id} current="accounts" /> : null}
      <FormError code={query.error ?? settings.error ?? undefined} />
      {notice ? <Notice>{t(enumKey("accounting.chart.notices", notice))}</Notice> : null}
      {settings.page && !on ? (
        // The overview says what it gives and who turns it on.
        <p>
          <a href={`/clubs/${club.id}/accounting`} className="text-accent underline">
            {t("accounting.off.title")}
          </a>
        </p>
      ) : null}
      {on ? (
        <>
          <DimensionsExplained />
          {access.manage ? (
            <AddAccount clubId={club.id} settings={on} open={errorsInAdd && !query.edit} />
          ) : null}
          <form method="get" action={base} className="flex flex-wrap items-end gap-3">
            <label className="min-w-0 flex-1 space-y-1 sm:max-w-sm">
              <span className="text-sm font-medium">{t("accounting.chart.search")}</span>
              <input
                type="search"
                name="q"
                maxLength={100}
                defaultValue={q}
                className={inputClass}
                data-testid="account-search"
              />
            </label>
            <button type="submit" className={secondaryButtonClass}>
              {t("accounting.chart.searchSubmit")}
            </button>
            {q ? (
              <a href={base} className="py-1.5 text-sm underline">
                {t("accounting.chart.clear")}
              </a>
            ) : null}
          </form>
          {chart.items.length === 0 ? (
            <p data-testid="accounts-empty">{t("accounting.chart.none")}</p>
          ) : (
            <ul
              className="divide-y divide-border rounded-lg border border-border"
              data-testid="accounts"
            >
              {chart.items.map((account) => (
                <Account
                  key={account.id}
                  account={account}
                  clubId={club.id}
                  settings={on}
                  canManage={access.manage}
                  editing={query.edit === account.id}
                  href={(edit) => {
                    const next = new URLSearchParams({
                      ...(q ? { q } : {}),
                      ...(isUuid(cursor) ? { cursor } : {}),
                      ...(edit ? { edit: account.id } : {}),
                    });
                    return `${base}?${next}#account-${account.number}`;
                  }}
                />
              ))}
            </ul>
          )}
          {chart.nextCursor ? (
            <a
              href={`${base}?${new URLSearchParams({ ...(q ? { q } : {}), cursor: chart.nextCursor })}`}
              className="underline"
            >
              {t("common.loadMore")}
            </a>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

async function VatCodeField({
  settings,
  value,
}: {
  settings: AccountingSettings;
  value: string | null;
}) {
  if (!settings.vatEnabled) return null;
  const t = await getTranslations("accounting.chart");
  return (
    <label className="space-y-1">
      <span className="text-sm font-medium">{t("vatCode")}</span>
      <select name="vatCode" defaultValue={value ?? ""} className={inputClass}>
        <option value="">{t("noVatCode")}</option>
        {settings.country.vatCodes.map((v) => (
          <option key={v.code} value={v.code}>
            {v.name}
          </option>
        ))}
      </select>
    </label>
  );
}

async function AddAccount({
  clubId,
  settings,
  open,
}: {
  clubId: string;
  settings: AccountingSettings;
  open: boolean;
}) {
  const t = await getTranslations();
  return (
    <details open={open} data-testid="add-account">
      <summary className="cursor-pointer font-medium text-accent">
        {t("accounting.chart.add")}
      </summary>
      <ActionForm
        action="accounting-account-create"
        className="mt-3 grid max-w-2xl gap-3 sm:grid-cols-2"
        testId="add-account-form"
      >
        <input type="hidden" name="clubId" value={clubId} />
        <label className="space-y-1">
          <span className="text-sm font-medium">{t("accounting.chart.number")}</span>
          <input
            name="number"
            required
            inputMode="numeric"
            maxLength={10}
            autoComplete="off"
            className={inputClass}
          />
        </label>
        <label className="space-y-1">
          <span className="text-sm font-medium">{t("accounting.chart.name")}</span>
          <input name="name" required maxLength={100} autoComplete="off" className={inputClass} />
        </label>
        <label className="space-y-1">
          <span className="text-sm font-medium">{t("accounting.chart.kind")}</span>
          <select name="kind" className={inputClass}>
            <option value="">{t("accounting.chart.kindFromNumber")}</option>
            {ACCOUNT_KINDS.map((k) => (
              <option key={k} value={k}>
                {t(enumKey("accounting.accountKinds", k))}
              </option>
            ))}
          </select>
        </label>
        <VatCodeField settings={settings} value={null} />
        {settings.country.code === "SE" || settings.country.code === "NO" ? (
          <p className="text-sm text-muted sm:col-span-2">
            {t(enumKey("accounting.chart.kindHint", settings.country.code))}
          </p>
        ) : null}
        <div className="sm:col-span-2">
          <button type="submit" className={buttonClass} data-testid="add-account-submit">
            {t("accounting.chart.addSubmit")}
          </button>
        </div>
      </ActionForm>
    </details>
  );
}

async function Account({
  account,
  clubId,
  settings,
  canManage,
  editing,
  href,
}: {
  account: LedgerAccount;
  clubId: string;
  settings: AccountingSettings;
  canManage: boolean;
  editing: boolean;
  href: (edit: boolean) => string;
}) {
  const t = await getTranslations();
  // What the system posts here by itself: it needs the account (ADR 0063 decision 7).
  const roles = Object.entries(settings.postingRules).flatMap(([role, number]) =>
    number === account.number && isPostingRole(role) ? [role] : [],
  );
  const vat = settings.country.vatCodes.find((v) => v.code === account.vatCode);
  const facts = [
    t(enumKey("accounting.accountKinds", account.kind)),
    vat ? t("accounting.chart.vatTag", { name: vat.name }) : null,
    account.currency ? t("accounting.chart.currencyTag", { currency: account.currency }) : null,
  ].filter(Boolean);
  const ids = (
    <>
      <input type="hidden" name="clubId" value={clubId} />
      <input type="hidden" name="accountId" value={account.id} />
    </>
  );
  return (
    <li
      id={`account-${account.number}`}
      className="scroll-mt-24 space-y-3 p-3"
      data-testid="account"
      data-number={account.number}
      data-active={account.active}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 basis-56">
          <p className={account.active ? "font-medium" : "font-medium text-muted"}>
            <span className="tabular-nums">{account.number}</span> {account.name}
            {account.active ? null : (
              <span className="ml-2 rounded-full bg-surface px-2 py-0.5 text-sm font-normal">
                {t("accounting.chart.inactive")}
              </span>
            )}
          </p>
          <p className="text-sm text-muted">{facts.join(" · ")}</p>
          {roles.length > 0 ? (
            <p className="text-sm text-muted" data-testid="account-roles">
              {t("accounting.chart.roles", {
                roles: roles.map((r) => t(enumKey("accounting.postingRoles", r))).join(", "),
              })}
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          {account.used ? (
            <a
              href={`/clubs/${clubId}/accounting/reports?${new URLSearchParams({
                report: "ledger",
                accountId: account.id,
              })}`}
              className="underline"
            >
              {t("accounting.chart.ledger")}
            </a>
          ) : null}
          {canManage ? (
            <a
              href={href(!editing)}
              className="text-accent underline"
              aria-label={t("accounting.chart.editName", { number: account.number })}
              aria-expanded={editing}
              data-testid="account-edit"
            >
              {t("accounting.chart.edit")}
            </a>
          ) : null}
          {canManage && (roles.length === 0 || !account.active) ? (
            <ActionForm action="accounting-account-active">
              {ids}
              <input type="hidden" name="active" value={account.active ? "false" : "true"} />
              <button type="submit" className={secondaryButtonClass} data-testid="account-toggle">
                {t(account.active ? "accounting.chart.deactivate" : "accounting.chart.activate")}
              </button>
            </ActionForm>
          ) : null}
        </div>
      </div>
      {canManage && editing ? (
        <div className="space-y-3 rounded-md bg-surface p-3" data-testid="account-editing">
          <ActionForm
            action="accounting-account-update"
            className="grid max-w-2xl gap-3 sm:grid-cols-2"
          >
            {ids}
            <label className="space-y-1">
              <span className="text-sm font-medium">{t("accounting.chart.name")}</span>
              <input
                name="name"
                required
                maxLength={100}
                defaultValue={account.name}
                className={inputClass}
              />
            </label>
            {account.used ? null : (
              <label className="space-y-1">
                <span className="text-sm font-medium">{t("accounting.chart.kind")}</span>
                <select name="kind" defaultValue={account.kind} className={inputClass}>
                  {ACCOUNT_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {t(enumKey("accounting.accountKinds", k))}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <VatCodeField settings={settings} value={account.vatCode} />
            <div className="sm:col-span-2">
              <button type="submit" className={secondaryButtonClass} data-testid="account-save">
                {t("accounting.chart.save")}
              </button>
            </div>
          </ActionForm>
          <p className="max-w-prose text-sm text-muted">
            {t(
              roles.length > 0
                ? "accounting.chart.roleHint"
                : account.used
                  ? "accounting.chart.usedHint"
                  : "accounting.chart.deleteHint",
            )}
          </p>
          {roles.length === 0 && !account.used ? (
            <ActionForm action="accounting-account-delete" back={href(false).split("#")[0] ?? ""}>
              {ids}
              <button type="submit" className={secondaryButtonClass} data-testid="account-delete">
                {t("accounting.chart.delete")}
              </button>
            </ActionForm>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
