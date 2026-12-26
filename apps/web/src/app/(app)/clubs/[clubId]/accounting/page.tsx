// SPDX-License-Identifier: AGPL-3.0-only
// Bookkeeping (P3.5): turning the books on (the country pack's chart, the
// first fiscal year), the years with their status and lock, the lock rule
// and the number of signatures a reopening needs, a new year and importing
// a SIE file. Vouchers and reports have their own pages.
import { enumKey } from "@laganda/i18n";
import {
  ACCOUNTING_METHODS,
  type AccountingSettings,
  type FiscalYear,
  SIE_IMPORT_MAX_BYTES,
  YEAR_LOCK_RULES,
} from "@laganda/shared";
import { PersonName } from "@laganda/ui";
import { getLocale, getTranslations } from "next-intl/server";

import {
  accountingAccess,
  AccountingTabs,
  formatDay,
  yearLabel,
  YearStatus,
} from "../../../../../components/accounting.tsx";
import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { permissionName, roleName } from "../../../../../components/roles.ts";
import {
  currentPath,
  getAccountingSettings,
  getClub,
  getClubRoles,
  getFiscalYears,
  getMyClubs,
  getPermissionHolders,
  requireSession,
} from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("accounting.title") };
}

export default async function AccountingPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const club = await getClub(clubId);
  const access = await accountingAccess(club.id);
  const settings = await getAccountingSettings(club.id, locale);
  const years = settings.page?.enabled === true ? await getFiscalYears(club.id, locale) : null;
  const notice = query.enabled
    ? t("accounting.enabledNotice")
    : query.updated
      ? t("accounting.updatedNotice")
      : query.created
        ? t("accounting.yearCreatedNotice")
        : null;
  const imported =
    typeof query.imported === "string" ? query.imported.split(".").map(Number) : null;

  return (
    <div className="space-y-8" data-testid="accounting-page">
      <div className="space-y-1">
        <PageHeading helpTopic="accounting.overview">{t("accounting.title")}</PageHeading>
        <p className="text-muted">{t("accounting.intro")}</p>
      </div>
      {settings.page?.enabled ? <AccountingTabs clubId={club.id} current="overview" /> : null}
      <FormError code={query.error} />
      {notice ? <Notice>{notice}</Notice> : null}
      {imported && imported.length === 4 ? (
        <p role="status" className="rounded-md bg-accent-soft px-3 py-2" data-testid="sie-result">
          {t(imported[0] === 1 ? "accounting.sie.applied" : "accounting.sie.checked", {
            vouchers: imported[1] ?? 0,
            accounts: imported[2] ?? 0,
            errors: imported[3] ?? 0,
          })}
        </p>
      ) : null}
      {settings.error ? <FormError code={settings.error} /> : null}
      {settings.page && !settings.page.enabled ? (
        <Enable settings={settings.page} clubId={club.id} canManage={access.manage} />
      ) : null}
      {settings.page?.enabled && years?.page ? (
        <>
          <Years years={years.page.items} clubId={club.id} locale={locale} />
          {access.manage ? (
            <NewYear clubId={club.id} years={years.page.items} settings={settings.page} />
          ) : null}
          {access.close ? <Locking settings={settings.page} clubId={club.id} /> : null}
          {access.close && years.page.items.length > 0 ? (
            <SieImport clubId={club.id} years={years.page.items} />
          ) : null}
        </>
      ) : null}
      {years?.error ? <FormError code={years.error} /> : null}
    </div>
  );
}

async function Enable({
  settings,
  clubId,
  canManage,
}: {
  settings: AccountingSettings;
  clubId: string;
  canManage: boolean;
}) {
  const t = await getTranslations();
  if (!canManage) return <NotOn clubId={clubId} />;
  const year = new Date().getUTCFullYear();
  const { country } = settings;
  return (
    <section className="space-y-3" aria-labelledby="accounting-enable">
      <h2 id="accounting-enable" className="text-lg font-semibold">
        {t("accounting.enable.title")}
      </h2>
      <p className="text-sm text-muted">{t("accounting.enable.intro")}</p>
      <ActionForm
        action="accounting-enable"
        className="grid gap-3 sm:grid-cols-2"
        testId="accounting-enable-form"
      >
        <input type="hidden" name="clubId" value={clubId} />
        <label className="space-y-1 sm:col-span-2">
          <span className="text-sm font-medium">{t("accounting.enable.template")}</span>
          <select
            name="template"
            className={inputClass}
            defaultValue={country.templates[0]?.key ?? ""}
          >
            {country.templates.map((tpl) => (
              <option key={tpl.key} value={tpl.key}>
                {t("accounting.enable.templateOption", { name: tpl.name, accounts: tpl.accounts })}
              </option>
            ))}
            <option value="">{t("accounting.enable.emptyChart")}</option>
          </select>
        </label>
        <YearFields
          startsOn={`${year}-01-01`}
          endsOn={`${year}-12-31`}
          currencies={country.bookCurrencies}
          method={country.defaultMethod}
        />
        <div className="sm:col-span-2">
          <button type="submit" className={buttonClass} data-testid="accounting-enable">
            {t("accounting.enable.submit")}
          </button>
        </div>
      </ActionForm>
    </section>
  );
}

/** What bookkeeping here is, who turns it on, and how somebody gets to; for those who may not. */
async function NotOn({ clubId }: { clubId: string }) {
  const permission = "club.accounting.manage";
  const [t, locale, mine] = await Promise.all([getTranslations(), getLocale(), getMyClubs()]);
  const permissions = mine.clubs.find((c) => c.club.id === clubId)?.permissions ?? [];
  const givesRoles = permissions.includes("club.roles.manage");
  // Who holds it is for those who read the club's roles.
  const [holders, roles] = permissions.includes("club.roles.read")
    ? await Promise.all([getPermissionHolders(clubId, permission, null), getClubRoles(clubId)])
    : [null, null];
  const giving = (roles?.items ?? []).filter(
    (r) => r.scope === "club" && r.permissions.includes(permission),
  );
  const link = "inline-block text-accent underline";
  return (
    <section
      className="max-w-prose space-y-3"
      aria-labelledby="accounting-off"
      data-testid="accounting-off"
    >
      <h2 id="accounting-off" className="text-lg font-semibold">
        {t("accounting.off.title")}
      </h2>
      <p>{t("accounting.off.gives")}</p>
      <p>{t("accounting.off.who", { permission: permissionName(t, permission) })}</p>
      {holders && holders.items.length > 0 ? (
        <div className="space-y-1">
          <p>{t("accounting.off.holders")}</p>
          <ul className="list-inside list-disc" data-testid="accounting-holders">
            {holders.items.map((h) => (
              <li key={h.person.id}>
                <PersonName
                  person={h.person}
                  href={`/people/${h.person.id}?clubId=${clubId}`}
                  protectedLabel={t("protected.tooltip")}
                />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {holders?.items.length === 0 && giving.every((r) => r.holderCount === 0) ? (
        <p data-testid="accounting-nobody">{t("accounting.off.nobody")}</p>
      ) : null}
      {roles ? (
        <p data-testid="accounting-roles">
          {giving.length > 0
            ? t("accounting.off.roles", {
                roles: giving.map((r) => roleName(t, locale, r)).join(", "),
              })
            : t("accounting.off.noRole")}
        </p>
      ) : null}
      {givesRoles ? (
        <>
          {giving.length > 0 ? <p>{t("accounting.off.self")}</p> : null}
          <a
            href={`/clubs/${clubId}/roles${giving.length > 0 ? "/matrix" : ""}`}
            className={link}
            data-testid="accounting-give-role"
          >
            {t(giving.length > 0 ? "accounting.off.give" : "accounting.off.openRoles")}
          </a>
        </>
      ) : (
        <p>{t("accounting.off.ask")}</p>
      )}
    </section>
  );
}

async function YearFields({
  startsOn,
  endsOn,
  currencies,
  method,
}: {
  startsOn: string;
  endsOn: string;
  currencies: readonly string[];
  method: string;
}) {
  const t = await getTranslations();
  return (
    <>
      <label className="space-y-1">
        <span className="text-sm font-medium">{t("accounting.year.startsOn")}</span>
        <input
          type="date"
          name="startsOn"
          required
          defaultValue={startsOn}
          className={inputClass}
        />
      </label>
      <label className="space-y-1">
        <span className="text-sm font-medium">{t("accounting.year.endsOn")}</span>
        <input type="date" name="endsOn" required defaultValue={endsOn} className={inputClass} />
      </label>
      <label className="space-y-1">
        <span className="text-sm font-medium">{t("accounting.year.currency")}</span>
        <select name="currency" className={inputClass} defaultValue={currencies[0]}>
          {currencies.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      </label>
      <label className="space-y-1">
        <span className="text-sm font-medium">{t("accounting.year.method")}</span>
        <select name="method" className={inputClass} defaultValue={method}>
          {ACCOUNTING_METHODS.map((m) => (
            <option key={m} value={m}>
              {t(enumKey("accounting.methods", m))}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

async function Years({
  years,
  clubId,
  locale,
}: {
  years: readonly FiscalYear[];
  clubId: string;
  locale: string;
}) {
  const t = await getTranslations();
  const sorted = [...years].sort((a, b) => b.startsOn.localeCompare(a.startsOn));
  return (
    <section className="space-y-3" aria-labelledby="accounting-years">
      <h2 id="accounting-years" className="text-lg font-semibold">
        {t("accounting.years")}
      </h2>
      <ul className="divide-y divide-border" data-testid="fiscal-years">
        {sorted.map((y) => (
          <li
            key={y.id}
            className="flex flex-wrap items-center gap-3 py-2"
            data-testid="fiscal-year"
          >
            <a
              href={`/clubs/${clubId}/accounting/years/${y.id}`}
              className="font-medium text-accent underline"
            >
              {yearLabel(y)}
            </a>
            <span className="text-sm text-muted">
              {formatDay(y.startsOn, locale)} – {formatDay(y.endsOn, locale)} · {y.currency} ·{" "}
              {t(enumKey("accounting.methods", y.method))}
            </span>
            <YearStatus year={y} />
            {y.lockedThrough && y.status === "open" ? (
              <span className="text-sm text-muted">
                {t("accounting.lockedThrough", { date: formatDay(y.lockedThrough, locale) })}
              </span>
            ) : null}
            <a
              href={`/clubs/${clubId}/accounting/vouchers?fiscalYearId=${y.id}`}
              className="text-sm underline"
            >
              {t("accounting.tabs.vouchers")}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

async function NewYear({
  clubId,
  years,
  settings,
}: {
  clubId: string;
  years: readonly FiscalYear[];
  settings: AccountingSettings;
}) {
  const t = await getTranslations();
  const latest = [...years].sort((a, b) => b.endsOn.localeCompare(a.endsOn))[0];
  const next = (day: string, years_: number) =>
    `${Number(day.slice(0, 4)) + years_}${day.slice(4)}`;
  return (
    <details className="space-y-3">
      <summary className="cursor-pointer font-medium">{t("accounting.newYear")}</summary>
      <ActionForm
        action="accounting-create-year"
        className="grid gap-3 sm:grid-cols-2"
        testId="new-year-form"
      >
        <input type="hidden" name="clubId" value={clubId} />
        <YearFields
          startsOn={latest ? next(latest.startsOn, 1) : `${new Date().getUTCFullYear()}-01-01`}
          endsOn={latest ? next(latest.endsOn, 1) : `${new Date().getUTCFullYear()}-12-31`}
          currencies={
            latest
              ? [
                  latest.currency,
                  ...settings.country.bookCurrencies.filter((c) => c !== latest.currency),
                ]
              : settings.country.bookCurrencies
          }
          method={latest?.method ?? settings.country.defaultMethod}
        />
        <div className="sm:col-span-2">
          <button type="submit" className={secondaryButtonClass}>
            {t("accounting.createYear")}
          </button>
        </div>
      </ActionForm>
    </details>
  );
}

async function Locking({ settings, clubId }: { settings: AccountingSettings; clubId: string }) {
  const t = await getTranslations();
  return (
    <section className="space-y-3" aria-labelledby="accounting-locking">
      <h2 id="accounting-locking" className="text-lg font-semibold">
        {t("accounting.locking.title")}
      </h2>
      <p className="text-sm text-muted">
        {t(enumKey("accounting.locking.countryDefault", settings.country.defaultLockRule))}
      </p>
      <ActionForm action="accounting-locking" className="space-y-3" testId="locking-form">
        <input type="hidden" name="clubId" value={clubId} />
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium">{t("accounting.locking.rule")}</legend>
          {YEAR_LOCK_RULES.map((rule) => (
            <label key={rule} className="flex items-start gap-2">
              <input
                type="radio"
                name="lockRule"
                value={rule}
                defaultChecked={settings.lockRule === rule}
                className="mt-1"
              />
              <span>{t(enumKey("accounting.locking.rules", rule))}</span>
            </label>
          ))}
        </fieldset>
        <label className="block max-w-xs space-y-1">
          <span className="text-sm font-medium">{t("accounting.locking.signatures")}</span>
          <input
            type="number"
            name="reopenSignatures"
            min={2}
            max={5}
            defaultValue={settings.reopenSignatures}
            className={inputClass}
          />
        </label>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            name="reopenRequiresAuditor"
            value="true"
            defaultChecked={settings.reopenRequiresAuditor}
          />
          <span>{t("accounting.locking.auditor")}</span>
        </label>
        <button type="submit" className={secondaryButtonClass}>
          {t("common.save")}
        </button>
      </ActionForm>
    </section>
  );
}

async function SieImport({ clubId, years }: { clubId: string; years: readonly FiscalYear[] }) {
  const [t, session, path] = await Promise.all([
    getTranslations(),
    requireSession(),
    currentPath(),
  ]);
  const open = years.filter((y) => y.status === "open");
  if (open.length === 0) return null;
  return (
    <details className="space-y-3">
      <summary className="cursor-pointer font-medium">{t("accounting.sie.importTitle")}</summary>
      <p className="text-sm text-muted">
        {t("accounting.sie.importIntro", { size: Math.round(SIE_IMPORT_MAX_BYTES / 1000) })}
      </p>
      <form
        method="post"
        action={`/clubs/${clubId}/accounting/sie-import`}
        encType="multipart/form-data"
        className="space-y-3"
        data-testid="sie-import-form"
      >
        <input type="hidden" name="csrf" value={session.record.csrf} />
        <input type="hidden" name="back" value={path} />
        <label className="block space-y-1">
          <span className="text-sm font-medium">{t("accounting.sie.year")}</span>
          <select name="fiscalYearId" className={inputClass}>
            {open.map((y) => (
              <option key={y.id} value={y.id}>
                {yearLabel(y)}
              </option>
            ))}
          </select>
        </label>
        <input type="file" name="file" accept=".se,.si,.sie,text/plain" required />
        <label className="flex items-center gap-2">
          <input type="checkbox" name="openingBalances" value="true" defaultChecked />
          <span>{t("accounting.sie.openingBalances")}</span>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="vouchers" value="true" defaultChecked />
          <span>{t("accounting.sie.vouchers")}</span>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="apply" value="true" />
          <span>{t("accounting.sie.apply")}</span>
        </label>
        <button type="submit" className={secondaryButtonClass} data-testid="sie-import">
          {t("accounting.sie.import")}
        </button>
      </form>
    </details>
  );
}
