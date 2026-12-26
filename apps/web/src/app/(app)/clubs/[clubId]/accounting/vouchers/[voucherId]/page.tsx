// SPDX-License-Identifier: AGPL-3.0-only
// A voucher (P3.5): its lines and totals, who registered and posted it
// (through the PersonPresenter), its receipts; a draft is changed, posted
// or deleted, a posted voucher is corrected by a reversal. A receipt is
// uploaded to a folder of the file archive and attached in one step.
import { enumKey } from "@laganda/i18n";
import { DOCUMENT_MAX_BYTES } from "@laganda/shared";
import { formatDateTime, PersonName } from "@laganda/ui";
import { getLocale, getTranslations } from "next-intl/server";

import {
  accountingAccess,
  formatDay,
  formatMinor,
  objectLabel,
} from "../../../../../../../components/accounting.tsx";
import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import { VoucherForm } from "../../../../../../../components/voucher-form.tsx";
import {
  currentPath,
  formDraft,
  getAccountingObjects,
  getClub,
  getClubFolders,
  getFiscalYears,
  getLedgerAccounts,
  getVoucher,
  getVoucherSeries,
  requireSession,
} from "../../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string; voucherId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("accounting.voucher.title") };
}

export default async function VoucherPage({ params, searchParams }: Props) {
  const [{ clubId, voucherId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const club = await getClub(clubId);
  const access = await accountingAccess(club.id);
  const [voucher, years, objects] = await Promise.all([
    getVoucher(club.id, voucherId),
    getFiscalYears(club.id, locale),
    getAccountingObjects(club.id),
  ]);
  const year = years.page?.items.find((y) => y.id === voucher.fiscalYearId);
  const currency = year?.currency ?? "SEK";
  const money = (minor: number) => formatMinor(minor, currency, locale);
  const editable = access.manage && voucher.status === "draft" && year?.status === "open";
  const protectedLabel = t("protected.tooltip");
  const [series, accounts, draft] = editable
    ? await Promise.all([
        getVoucherSeries(club.id, voucher.fiscalYearId),
        getLedgerAccounts(club.id),
        formDraft("accounting-voucher-update", query),
      ])
    : [null, null, null];
  const objectsById = new Map(objects.items.map((o) => [o.id, o]));
  // What a line's cost centre or project brought in and cost in the voucher's year.
  const objectReport = (o: { id: string; dimension: string }) =>
    `/clubs/${club.id}/accounting/reports?${new URLSearchParams({
      report: "income-statement",
      fiscalYearId: voucher.fiscalYearId,
      [o.dimension === "project" ? "projectId" : "costCentreId"]: o.id,
    })}`;
  // A cash desk's voucher leads to its entry (P3.9): the desk is the group's
  // whose cost centre the voucher carries; otherwise to the club's desks.
  const deskGroupId = voucher.lines
    .map((l) => (l.costCentreId ? objectsById.get(l.costCentreId)?.groupId : null))
    .find(Boolean);
  const deskEntry = ["cash_desk_entry", "cash_desk_reversal"].includes(voucher.source ?? "")
    ? `?entry=${voucher.sourceId}`
    : "";
  const deskHref = deskGroupId
    ? `/groups/${deskGroupId}/cash-desk${deskEntry}`
    : `/clubs/${clubId}/cash-desks`;
  const notice = query.posted
    ? t("accounting.voucher.postedNotice")
    : query.saved
      ? t("accounting.voucher.savedNotice")
      : query.reversal
        ? t("accounting.voucher.reversalNotice")
        : query.uploaded
          ? t("accounting.voucher.receiptNotice")
          : null;
  const number =
    voucher.number === null
      ? t("accounting.voucher.draftNumber", { series: voucher.series.code })
      : `${voucher.series.code}${voucher.number}`;

  return (
    <div className="max-w-4xl space-y-6" data-testid="voucher-page">
      <p className="text-sm text-muted">
        <a
          href={`/clubs/${club.id}/accounting/vouchers?fiscalYearId=${voucher.fiscalYearId}`}
          className="underline"
        >
          {t("accounting.vouchers.title")}
        </a>
      </p>
      <div className="space-y-1">
        <PageHeading helpTopic="accounting.vouchers">
          {number} · {voucher.text}
        </PageHeading>
        <p className="text-muted">
          {formatDay(voucher.date, locale)} ·{" "}
          <span data-testid="voucher-status">
            {t(enumKey("accounting.voucherStatuses", voucher.status))}
          </span>
          {voucher.counterpart?.kind === "name" ? ` · ${voucher.counterpart.name}` : null}
        </p>
        {voucher.counterpart?.kind === "person" && voucher.counterpart.person ? (
          <p className="text-sm">
            {t("accounting.voucher.counterpart")}{" "}
            <PersonName person={voucher.counterpart.person} protectedLabel={protectedLabel} />
          </p>
        ) : null}
      </div>
      <FormError code={query.error} />
      {notice ? <Notice>{notice}</Notice> : null}
      {voucher.reversesVoucherId ? (
        <p className="text-sm">
          <a
            href={`/clubs/${club.id}/accounting/vouchers/${voucher.reversesVoucherId}`}
            className="underline"
          >
            {t("accounting.voucher.reverses")}
          </a>
        </p>
      ) : null}
      {voucher.reversedByVoucherId ? (
        <p className="text-sm" data-testid="voucher-reversed">
          <a
            href={`/clubs/${club.id}/accounting/vouchers/${voucher.reversedByVoucherId}`}
            className="underline"
          >
            {t("accounting.voucher.reversedBy")}
          </a>
        </p>
      ) : null}

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm" data-testid="voucher-lines-table">
          <thead className="text-muted">
            <tr>
              <th className="py-2 pr-3">{t("accounting.voucherForm.account")}</th>
              <th className="py-2 pr-3">{t("accounting.voucherForm.lineText")}</th>
              <th className="py-2 pr-3 text-right">{t("accounting.voucherForm.debit")}</th>
              <th className="py-2 pr-3 text-right">{t("accounting.voucherForm.credit")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {voucher.lines.map((l) => {
              const dims = [l.costCentreId, l.projectId].flatMap((id) => {
                const object = id ? objectsById.get(id) : undefined;
                return object ? [object] : [];
              });
              return (
                <tr key={l.id}>
                  <td className="py-2 pr-3">
                    {l.account.number} {l.account.name}
                  </td>
                  <td className="py-2 pr-3">
                    {l.text}
                    {dims.map((o) => (
                      <span key={o.id} className="block text-muted" data-testid="line-object">
                        {t(
                          o.dimension === "project"
                            ? "accounting.reports.filteredProject"
                            : "accounting.reports.filteredCostCentre",
                          { name: objectLabel(o) },
                        )}{" "}
                        <a href={objectReport(o)} className="underline">
                          {t("accounting.objects.report")}
                        </a>
                      </span>
                    ))}
                    {l.foreign ? (
                      <span className="block text-muted">
                        {t("accounting.voucher.foreign", {
                          amount: formatMinor(
                            Math.abs(l.foreign.amountMinor),
                            l.foreign.currency,
                            locale,
                          ),
                          rate: l.foreign.rate,
                          date: formatDay(l.foreign.rateDate, locale),
                          source: t(enumKey("accounting.rateSources", l.foreign.rateSource)),
                        })}
                      </span>
                    ) : null}
                  </td>
                  <td className="py-2 pr-3 text-right whitespace-nowrap">
                    {l.debitMinor ? money(l.debitMinor) : ""}
                  </td>
                  <td className="py-2 pr-3 text-right whitespace-nowrap">
                    {l.creditMinor ? money(l.creditMinor) : ""}
                  </td>
                </tr>
              );
            })}
          </tbody>
          <tfoot className="font-medium">
            <tr>
              <td className="py-2 pr-3" colSpan={2}>
                {voucher.balanced
                  ? t("accounting.voucher.total")
                  : t("accounting.voucher.unbalanced")}
              </td>
              <td className="py-2 pr-3 text-right" colSpan={2} data-testid="voucher-total">
                {money(voucher.totalMinor)}
              </td>
            </tr>
          </tfoot>
        </table>
      </div>

      <p className="text-sm text-muted">
        {voucher.registeredBy ? (
          <>
            {t("accounting.voucher.registeredBy")}{" "}
            <PersonName person={voucher.registeredBy} protectedLabel={protectedLabel} />{" "}
          </>
        ) : null}
        {formatDateTime(voucher.registeredAt, { locale, timeZone: club.timeZone })}
        {voucher.postedAt ? (
          <>
            {" · "}
            {t("accounting.voucher.postedBy")}{" "}
            {voucher.postedBy ? (
              <PersonName person={voucher.postedBy} protectedLabel={protectedLabel} />
            ) : null}{" "}
            {formatDateTime(voucher.postedAt, { locale, timeZone: club.timeZone })}
          </>
        ) : null}
        {voucher.source ? ` · ${t("accounting.voucher.source", { source: voucher.source })}` : null}
        {voucher.source?.startsWith("cash_desk") ? (
          <>
            {" · "}
            <a href={deskHref} className="underline" data-testid="voucher-cash-desk">
              {t("cashDesks.fromCashDesk")}
            </a>
          </>
        ) : null}
      </p>

      <Receipts
        clubId={club.id}
        voucherId={voucher.id}
        attachments={voucher.attachments}
        canAttach={access.manage}
        canDetach={access.manage && voucher.status === "draft"}
      />

      {editable ? (
        <div className="flex flex-wrap gap-3">
          <ActionForm action="accounting-voucher-post" testId="voucher-post-form">
            <input type="hidden" name="clubId" value={club.id} />
            <input type="hidden" name="voucherId" value={voucher.id} />
            <button type="submit" className={buttonClass} data-testid="voucher-post">
              {t("accounting.voucher.post")}
            </button>
          </ActionForm>
          <ActionForm action="accounting-voucher-delete">
            <input type="hidden" name="clubId" value={club.id} />
            <input type="hidden" name="voucherId" value={voucher.id} />
            <input type="hidden" name="fiscalYearId" value={voucher.fiscalYearId} />
            <button type="submit" className={secondaryButtonClass}>
              {t("accounting.voucher.delete")}
            </button>
          </ActionForm>
        </div>
      ) : null}
      {access.manage &&
      voucher.status === "posted" &&
      !voucher.reversedByVoucherId &&
      !voucher.reversesVoucherId &&
      year?.status === "open" ? (
        <details>
          <summary className="cursor-pointer font-medium">
            {t("accounting.voucher.reverse")}
          </summary>
          <p className="mt-2 text-sm text-muted">{t("accounting.voucher.reverseHint")}</p>
          <ActionForm
            action="accounting-voucher-reverse"
            className="mt-2 flex flex-wrap items-end gap-3"
            testId="voucher-reverse-form"
          >
            <input type="hidden" name="clubId" value={club.id} />
            <input type="hidden" name="voucherId" value={voucher.id} />
            <label className="space-y-1">
              <span className="text-sm">{t("accounting.vouchers.date")}</span>
              <input
                type="date"
                name="date"
                min={year.startsOn}
                max={year.endsOn}
                className={inputClass}
              />
            </label>
            <button type="submit" className={secondaryButtonClass} data-testid="voucher-reverse">
              {t("accounting.voucher.reverseSubmit")}
            </button>
          </ActionForm>
        </details>
      ) : null}
      {editable && year && series && accounts && objects ? (
        <details open={Boolean(draft)}>
          <summary className="cursor-pointer font-medium">{t("accounting.voucher.edit")}</summary>
          <div className="mt-3">
            <VoucherForm
              clubId={club.id}
              year={year}
              series={series.items}
              accounts={accounts.items}
              objects={objects.items}
              voucher={voucher}
              draft={draft}
              asked={Number(query.vrows)}
            />
          </div>
        </details>
      ) : null}
    </div>
  );
}

async function Receipts({
  clubId,
  voucherId,
  attachments,
  canAttach,
  canDetach,
}: {
  clubId: string;
  voucherId: string;
  attachments: readonly { documentId: string; name: string }[];
  canAttach: boolean;
  canDetach: boolean;
}) {
  const [t, session, path] = await Promise.all([
    getTranslations(),
    requireSession(),
    currentPath(),
  ]);
  const folders = canAttach ? await getClubFolders(clubId) : null;
  const back = new URL(path, "https://internal.invalid");
  for (const key of ["error", "uploaded"]) back.searchParams.delete(key);
  return (
    <section className="space-y-3" aria-labelledby="voucher-receipts">
      <h2 id="voucher-receipts" className="text-lg font-semibold">
        {t("accounting.voucher.receipts")}
      </h2>
      {attachments.length === 0 ? (
        <p className="text-sm text-muted">{t("accounting.voucher.noReceipts")}</p>
      ) : (
        <ul className="space-y-1" data-testid="voucher-receipts">
          {attachments.map((a) => (
            <li key={a.documentId} className="flex flex-wrap items-center gap-3">
              <a href={`/clubs/${clubId}/documents/${a.documentId}`} className="underline">
                {a.name}
              </a>
              {canDetach ? (
                <ActionForm action="accounting-voucher-detach">
                  <input type="hidden" name="clubId" value={clubId} />
                  <input type="hidden" name="voucherId" value={voucherId} />
                  <input type="hidden" name="documentId" value={a.documentId} />
                  <button type="submit" className="text-sm underline">
                    {t("accounting.voucher.detach")}
                  </button>
                </ActionForm>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {folders && folders.items.length === 0 ? (
        <p className="text-sm">
          {t("accounting.voucher.noFolder")}{" "}
          <a href={`/clubs/${clubId}/documents`} className="underline">
            {t("accounting.voucher.toDocuments")}
          </a>
        </p>
      ) : null}
      {folders && folders.items.length > 0 ? (
        <form
          method="post"
          action={`/clubs/${clubId}/documents/upload`}
          encType="multipart/form-data"
          className="flex flex-wrap items-end gap-3"
          data-testid="receipt-form"
        >
          <input type="hidden" name="csrf" value={session.record.csrf} />
          <input type="hidden" name="back" value={`${back.pathname}${back.search}`} />
          <input type="hidden" name="target" value="voucher" />
          <input type="hidden" name="targetId" value={voucherId} />
          <label className="space-y-1">
            <span className="text-sm">{t("accounting.voucher.folder")}</span>
            <select name="folderId" className={inputClass}>
              {folders.items.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          </label>
          <input
            type="file"
            name="file"
            required
            data-testid="receipt-file"
            data-max-bytes={DOCUMENT_MAX_BYTES}
          />
          <button type="submit" className={secondaryButtonClass} data-testid="receipt-upload">
            {t("accounting.voucher.attach")}
          </button>
        </form>
      ) : null}
    </section>
  );
}
