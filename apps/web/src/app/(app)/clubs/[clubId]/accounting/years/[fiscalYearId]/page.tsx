// SPDX-License-Identifier: AGPL-3.0-only
// A fiscal year (P3.5): locking periods, closing the year, recording the
// adopting body's decision (the annual meeting adopts the balance sheet,
// which locks the year), and reopening a locked year by a request that
// several people sign (each with a recent second factor). Signers see the
// request and sign or refuse it here; "Väntar på min signatur" links here.
import { enumKey } from "@laganda/i18n";
import {
  ADOPTION_BODIES,
  DISCHARGE_DECISIONS,
  type FiscalYear,
  type FiscalYearAdoption,
  type Reopening,
  type ReopeningSignerList,
} from "@laganda/shared";
import { formatDateTime, PersonName } from "@laganda/ui";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  accountingAccess,
  formatDay,
  yearLabel,
  YearStatus,
} from "../../../../../../../components/accounting.tsx";
import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import {
  currentPath,
  getAccountingSettings,
  getClub,
  getFiscalYears,
  getMe,
  getReopeningSigners,
  getYearAdoptions,
  getYearReopenings,
  requireSession,
} from "../../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string; fiscalYearId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("accounting.yearPage.title") };
}

const NOTICES = ["locked", "closed", "reopened", "adopted", "requested", "withdrawn"] as const;

export default async function FiscalYearPage({ params, searchParams }: Props) {
  const [{ clubId, fiscalYearId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const club = await getClub(clubId);
  const access = await accountingAccess(club.id);
  const [years, settings, me] = await Promise.all([
    getFiscalYears(club.id, locale),
    getAccountingSettings(club.id, locale),
    getMe(),
  ]);
  const year = years.page?.items.find((y) => y.id === fiscalYearId);
  if (!year) notFound();
  const [adoptions, reopenings, signers] = await Promise.all([
    getYearAdoptions(club.id, year.id),
    getYearReopenings(club.id, year.id),
    access.close ? getReopeningSigners(club.id) : Promise.resolve(null),
  ]);
  const lockRule = settings.page?.lockRule ?? "adoption";
  const locked = year.status === "adopted" || (year.status === "closed" && lockRule === "closing");
  const pending = reopenings.items.find((r) => r.status === "pending") ?? null;
  const notice = NOTICES.find((n) => query[n]);
  const signed = typeof query.signed === "string" ? query.signed : null;

  return (
    <div className="max-w-4xl space-y-8" data-testid="year-page">
      <p className="text-sm text-muted">
        <a href={`/clubs/${club.id}/accounting`} className="underline">
          {t("accounting.title")}
        </a>
      </p>
      <div className="space-y-1">
        <PageHeading
          helpTopic="accounting.year"
          className="flex flex-wrap items-center gap-3 text-2xl font-semibold"
        >
          {t("accounting.yearPage.heading", { year: yearLabel(year) })} <YearStatus year={year} />
        </PageHeading>
        <p className="text-muted">
          {formatDay(year.startsOn, locale)} – {formatDay(year.endsOn, locale)} · {year.currency}
          {year.lockedThrough && year.status === "open"
            ? ` · ${t("accounting.lockedThrough", { date: formatDay(year.lockedThrough, locale) })}`
            : null}
        </p>
        <p className="text-sm">{t(enumKey("accounting.yearPage.explain", year.status))}</p>
        {access.read ? (
          <p className="flex flex-wrap gap-4 text-sm">
            <a
              href={`/clubs/${club.id}/accounting/vouchers?fiscalYearId=${year.id}`}
              className="underline"
            >
              {t("accounting.tabs.vouchers")}
            </a>
            <a
              href={`/clubs/${club.id}/accounting/reports?fiscalYearId=${year.id}`}
              className="underline"
            >
              {t("accounting.tabs.reports")}
            </a>
          </p>
        ) : null}
      </div>
      <FormError code={query.error} />
      {notice ? <Notice>{t(enumKey("accounting.yearPage.notices", notice))}</Notice> : null}
      {signed ? (
        <Notice>
          {t(
            signed === "refuse"
              ? "accounting.reopening.refusedNotice"
              : "accounting.reopening.signedNotice",
          )}
        </Notice>
      ) : null}

      {access.close && year.status === "open" ? <Locking year={year} clubId={club.id} /> : null}
      {access.close && year.status === "open" ? (
        <section className="space-y-2" aria-labelledby="year-close">
          <h2 id="year-close" className="text-lg font-semibold">
            {t("accounting.yearPage.closeTitle")}
          </h2>
          <p className="text-sm text-muted">
            {t(enumKey("accounting.yearPage.closeHint", lockRule))}
          </p>
          <ActionForm action="accounting-close" testId="year-close-form">
            <input type="hidden" name="clubId" value={club.id} />
            <input type="hidden" name="fiscalYearId" value={year.id} />
            <button type="submit" className={buttonClass} data-testid="year-close">
              {t("accounting.yearPage.close")}
            </button>
          </ActionForm>
        </section>
      ) : null}
      {access.close && year.status === "closed" && lockRule === "adoption" ? (
        <Adopt year={year} clubId={club.id} />
      ) : null}
      {access.close && year.status === "closed" && lockRule === "adoption" ? (
        <ActionForm action="accounting-reopen" testId="year-reopen-form">
          <input type="hidden" name="clubId" value={club.id} />
          <input type="hidden" name="fiscalYearId" value={year.id} />
          <p className="mb-2 text-sm text-muted">{t("accounting.yearPage.reopenHint")}</p>
          <button type="submit" className={secondaryButtonClass} data-testid="year-reopen">
            {t("accounting.yearPage.reopen")}
          </button>
        </ActionForm>
      ) : null}

      <Adoptions adoptions={adoptions.items} locale={locale} timeZone={club.timeZone} />
      <Reopenings
        reopenings={reopenings.items}
        clubId={club.id}
        canWithdraw={access.close}
        locale={locale}
        timeZone={club.timeZone}
      />
      {access.close && locked && !pending && signers ? (
        <RequestReopening year={year} clubId={club.id} signers={signers} me={me.person.id} />
      ) : null}
      {access.close ? <SieExport year={year} clubId={club.id} /> : null}
    </div>
  );
}

async function Locking({ year, clubId }: { year: FiscalYear; clubId: string }) {
  const t = await getTranslations();
  return (
    <section className="space-y-2" aria-labelledby="year-lock">
      <h2 id="year-lock" className="text-lg font-semibold">
        {t("accounting.yearPage.lockTitle")}
      </h2>
      <p className="text-sm text-muted">{t("accounting.yearPage.lockHint")}</p>
      <ActionForm
        action="accounting-lock"
        className="flex flex-wrap items-end gap-3"
        testId="year-lock-form"
      >
        <input type="hidden" name="clubId" value={clubId} />
        <input type="hidden" name="fiscalYearId" value={year.id} />
        <label className="space-y-1">
          <span className="text-sm">{t("accounting.yearPage.lockThrough")}</span>
          <input
            type="date"
            name="through"
            min={year.startsOn}
            max={year.endsOn}
            defaultValue={year.lockedThrough ?? ""}
            className={inputClass}
          />
        </label>
        <button type="submit" className={secondaryButtonClass} data-testid="year-lock">
          {t("accounting.yearPage.lock")}
        </button>
      </ActionForm>
    </section>
  );
}

async function Adopt({ year, clubId }: { year: FiscalYear; clubId: string }) {
  const t = await getTranslations();
  return (
    <section className="space-y-2" aria-labelledby="year-adopt">
      <h2 id="year-adopt" className="text-lg font-semibold">
        {t("accounting.adoption.title")}
      </h2>
      <p className="text-sm text-muted">{t("accounting.adoption.intro")}</p>
      <ActionForm
        action="accounting-adopt"
        className="grid gap-3 sm:grid-cols-3"
        testId="year-adopt-form"
      >
        <input type="hidden" name="clubId" value={clubId} />
        <input type="hidden" name="fiscalYearId" value={year.id} />
        <label className="space-y-1">
          <span className="text-sm">{t("accounting.adoption.body")}</span>
          <select name="body" className={inputClass} defaultValue="annual_meeting">
            {ADOPTION_BODIES.map((b) => (
              <option key={b} value={b}>
                {t(enumKey("accounting.adoption.bodies", b))}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-sm">{t("accounting.adoption.adoptedOn")}</span>
          <input type="date" name="adoptedOn" required min={year.endsOn} className={inputClass} />
        </label>
        <label className="space-y-1">
          <span className="text-sm">{t("accounting.adoption.discharge")}</span>
          <select name="discharge" className={inputClass} defaultValue="">
            <option value="">{t("accounting.adoption.noDischarge")}</option>
            {DISCHARGE_DECISIONS.map((d) => (
              <option key={d} value={d}>
                {t(enumKey("accounting.adoption.discharges", d))}
              </option>
            ))}
          </select>
        </label>
        <div className="sm:col-span-3">
          <button type="submit" className={buttonClass} data-testid="year-adopt">
            {t("accounting.adoption.submit")}
          </button>
        </div>
      </ActionForm>
    </section>
  );
}

async function Adoptions({
  adoptions,
  locale,
  timeZone,
}: {
  adoptions: readonly FiscalYearAdoption[];
  locale: string;
  timeZone: string;
}) {
  const t = await getTranslations();
  if (adoptions.length === 0) return null;
  const protectedLabel = t("protected.tooltip");
  return (
    <section className="space-y-2" aria-labelledby="year-adoptions">
      <h2 id="year-adoptions" className="text-lg font-semibold">
        {t("accounting.adoption.history")}
      </h2>
      <ul className="divide-y divide-border" data-testid="adoptions">
        {adoptions.map((a) => (
          <li key={a.id} className="py-2" data-testid="adoption">
            <span className="font-medium">
              {t("accounting.adoption.adoptedBy", {
                body: t(enumKey("accounting.adoption.bodies", a.body)),
                date: formatDay(a.adoptedOn, locale),
              })}
            </span>
            {a.discharge ? (
              <span className="text-sm text-muted">
                {" · "}
                {t(enumKey("accounting.adoption.dischargeResult", a.discharge))}
              </span>
            ) : null}
            {a.decisionId ? (
              <span className="text-sm text-muted">
                {" "}
                · {t("accounting.adoption.decisionLinked")}
              </span>
            ) : null}
            <span className="block text-sm text-muted">
              {a.recordedBy ? (
                <>
                  {t("accounting.adoption.recordedBy")}{" "}
                  <PersonName person={a.recordedBy} protectedLabel={protectedLabel} />{" "}
                </>
              ) : null}
              {formatDateTime(a.recordedAt, { locale, timeZone })}
              {a.supersededAt
                ? ` · ${t("accounting.adoption.superseded", {
                    when: formatDateTime(a.supersededAt, { locale, timeZone }),
                  })}`
                : null}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

async function Reopenings({
  reopenings,
  clubId,
  canWithdraw,
  locale,
  timeZone,
}: {
  reopenings: readonly Reopening[];
  clubId: string;
  canWithdraw: boolean;
  locale: string;
  timeZone: string;
}) {
  const t = await getTranslations();
  if (reopenings.length === 0) return null;
  const protectedLabel = t("protected.tooltip");
  return (
    <section className="space-y-3" aria-labelledby="year-reopenings">
      <h2 id="year-reopenings" className="text-lg font-semibold">
        {t("accounting.reopening.title")}
      </h2>
      {reopenings.map((r) => (
        <article
          key={r.id}
          className="space-y-2 rounded-md border border-border p-3"
          data-testid="reopening"
        >
          <p className="flex flex-wrap items-center gap-2">
            <span
              className="rounded-full bg-surface px-2 py-0.5 text-sm"
              data-testid="reopening-status"
            >
              {t(enumKey("accounting.reopening.statuses", r.status))}
            </span>
            <span className="text-sm text-muted">
              {r.requestedBy ? (
                <>
                  {t("accounting.reopening.requestedBy")}{" "}
                  <PersonName person={r.requestedBy} protectedLabel={protectedLabel} />{" "}
                </>
              ) : null}
              {formatDateTime(r.createdAt, { locale, timeZone })}
            </span>
          </p>
          <p className="whitespace-pre-line">{r.reason}</p>
          <p className="text-sm" data-testid="reopening-progress">
            {t("accounting.reopening.progress", {
              approvals: r.approvals,
              required: r.requiredSignatures,
            })}
            {r.requiresAuditor ? ` ${t("accounting.reopening.needsAuditor")}` : null}
            {r.status === "pending"
              ? ` ${t("accounting.reopening.expires", { when: formatDateTime(r.expiresAt, { locale, timeZone }) })}`
              : null}
          </p>
          <ul className="space-y-1 text-sm" data-testid="reopening-signatures">
            {r.signatures.map((s, i) => (
              <li key={s.person?.id ?? `hidden-${i}`}>
                {s.person ? (
                  <PersonName person={s.person} protectedLabel={protectedLabel} />
                ) : (
                  t("accounting.reopening.hiddenSigner")
                )}{" "}
                <span className="text-muted">({t(enumKey("accounting.signerRoles", s.role))})</span>{" "}
                {s.decision
                  ? t(enumKey("accounting.reopening.decisions", s.decision), {
                      when: s.signedAt ? formatDateTime(s.signedAt, { locale, timeZone }) : "",
                    })
                  : t("accounting.reopening.waiting")}
              </li>
            ))}
          </ul>
          <p className="text-xs break-all text-muted">
            {t("accounting.reopening.hash", { sha256: r.sha256 })}
          </p>
          {r.canSign ? (
            <div className="flex flex-wrap gap-3">
              <ActionForm action="accounting-reopening-sign" testId="reopening-approve-form">
                <input type="hidden" name="clubId" value={clubId} />
                <input type="hidden" name="reopeningId" value={r.id} />
                <input type="hidden" name="decision" value="approve" />
                <button type="submit" className={buttonClass} data-testid="reopening-approve">
                  {t("accounting.reopening.approve")}
                </button>
              </ActionForm>
              <ActionForm action="accounting-reopening-sign">
                <input type="hidden" name="clubId" value={clubId} />
                <input type="hidden" name="reopeningId" value={r.id} />
                <input type="hidden" name="decision" value="refuse" />
                <button
                  type="submit"
                  className={secondaryButtonClass}
                  data-testid="reopening-refuse"
                >
                  {t("accounting.reopening.refuse")}
                </button>
              </ActionForm>
            </div>
          ) : null}
          {canWithdraw && r.status === "pending" ? (
            <ActionForm action="accounting-reopening-withdraw">
              <input type="hidden" name="clubId" value={clubId} />
              <input type="hidden" name="reopeningId" value={r.id} />
              <button type="submit" className="text-sm underline" data-testid="reopening-withdraw">
                {t("accounting.reopening.withdraw")}
              </button>
            </ActionForm>
          ) : null}
        </article>
      ))}
    </section>
  );
}

async function RequestReopening({
  year,
  clubId,
  signers,
  me,
}: {
  year: FiscalYear;
  clubId: string;
  signers: ReopeningSignerList;
  me: string;
}) {
  const t = await getTranslations();
  const others = signers.items.filter((s) => s.person.id !== me);
  const protectedLabel = t("protected.tooltip");
  return (
    <section className="space-y-2" aria-labelledby="year-request-reopening">
      <h2 id="year-request-reopening" className="text-lg font-semibold">
        {t("accounting.reopening.requestTitle")}
      </h2>
      <p className="text-sm text-muted">
        {t("accounting.reopening.requestIntro", { required: signers.requiredSignatures })}
        {signers.requiresAuditor ? ` ${t("accounting.reopening.needsAuditor")}` : null}
      </p>
      <ActionForm
        action="accounting-reopening-request"
        className="space-y-3"
        testId="reopening-request-form"
      >
        <input type="hidden" name="clubId" value={clubId} />
        <input type="hidden" name="fiscalYearId" value={year.id} />
        <label className="block space-y-1">
          <span className="text-sm font-medium">{t("accounting.reopening.reason")}</span>
          <textarea
            name="reason"
            required
            minLength={10}
            maxLength={2000}
            rows={3}
            className={inputClass}
            data-testid="reopening-reason"
          />
        </label>
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium">{t("accounting.reopening.signers")}</legend>
          {others.length === 0 ? (
            <p className="text-sm text-muted">{t("accounting.reopening.noSigners")}</p>
          ) : (
            others.map((s) => (
              <label key={s.person.id} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  name="signer"
                  value={s.person.id}
                  data-testid="reopening-signer"
                />
                <PersonName person={s.person} protectedLabel={protectedLabel} />
                <span className="text-sm text-muted">
                  ({t(enumKey("accounting.signerRoles", s.role))})
                </span>
              </label>
            ))
          )}
        </fieldset>
        <button type="submit" className={buttonClass} data-testid="reopening-request">
          {t("accounting.reopening.request")}
        </button>
      </ActionForm>
    </section>
  );
}

async function SieExport({ year, clubId }: { year: FiscalYear; clubId: string }) {
  const [t, session, path] = await Promise.all([
    getTranslations(),
    requireSession(),
    currentPath(),
  ]);
  return (
    <section className="space-y-2" aria-labelledby="year-sie">
      <h2 id="year-sie" className="text-lg font-semibold">
        {t("accounting.sie.exportTitle")}
      </h2>
      <p className="text-sm text-muted">{t("accounting.sie.exportIntro")}</p>
      <form
        method="post"
        action={`/clubs/${clubId}/accounting/download`}
        data-testid="sie-export-form"
      >
        <input type="hidden" name="csrf" value={session.record.csrf} />
        <input type="hidden" name="back" value={path} />
        <input type="hidden" name="kind" value="sie" />
        <input type="hidden" name="fiscalYearId" value={year.id} />
        <button type="submit" className={secondaryButtonClass} data-testid="sie-export">
          {t("accounting.sie.export")}
        </button>
      </form>
    </section>
  );
}
