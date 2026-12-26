// SPDX-License-Identifier: AGPL-3.0-only
// A voucher's form (P3.5): the series, date, text and counterpart, and its
// lines (an account, debit or credit, a text, a cost centre and a project, and
// optionally the amount in another currency with a rate by hand). New
// vouchers and drafts use it; lines are added without JavaScript too.
import type {
  AccountingObject,
  FiscalYear,
  LedgerAccount,
  Voucher,
  VoucherSeries,
} from "@laganda/shared";
import { openerClass, TextLink } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

import { VOUCHER_FORM_LINES } from "../server/accounting-actions.ts";
import type { FormDraft } from "../server/form-drafts.ts";
import { amountInput, centreTree, objectLabel } from "./accounting.tsx";
import { ActionForm, buttonClass, inputClass, secondaryButtonClass } from "./action-form.tsx";
import { RowList } from "./row-list.tsx";

const LINE_FIELDS = [
  "accountId",
  "debit",
  "credit",
  "costCentreId",
  "projectId",
  "text",
  "currency",
  "foreignAmount",
  "rate",
] as const;
type LineField = (typeof LINE_FIELDS)[number];

export async function VoucherForm({
  clubId,
  year,
  series,
  accounts,
  objects,
  voucher,
  draft,
  asked,
}: {
  clubId: string;
  year: FiscalYear;
  series: readonly VoucherSeries[];
  accounts: readonly LedgerAccount[];
  objects: readonly AccountingObject[];
  /** A draft being changed; none for a new voucher. */
  voucher?: Voucher;
  /** What the form held when it came back (an error, or a line added without JavaScript). */
  draft: FormDraft | null;
  /** Lines asked for without JavaScript (?vrows). */
  asked: number;
}) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const saved = (i: number, f: LineField): string => {
    const line = voucher?.lines[i];
    if (!line) return "";
    switch (f) {
      case "accountId":
        return line.account.id;
      case "debit":
        return amountInput(line.debitMinor, locale);
      case "credit":
        return amountInput(line.creditMinor, locale);
      case "costCentreId":
        return line.costCentreId ?? "";
      case "projectId":
        return line.projectId ?? "";
      case "text":
        return line.text ?? "";
      case "currency":
        return line.foreign?.currency ?? "";
      case "foreignAmount":
        return line.foreign ? amountInput(Math.abs(line.foreign.amountMinor), locale) : "";
      case "rate":
        return line.foreign?.rateSource === "manual" ? line.foreign.rate : "";
    }
  };
  const value = (i: number, f: LineField) =>
    draft ? (draft.get(`line.${i}.${f}`)?.[0] ?? "") : saved(i, f);
  const field = (name: string, fallback: string) =>
    draft ? (draft.get(name)?.[0] ?? "") : fallback;
  let filled = voucher?.lines.length ?? 0;
  if (draft) {
    filled = 0;
    for (let i = 0; i < VOUCHER_FORM_LINES; i++) {
      if (LINE_FIELDS.some((f) => value(i, f))) filled = i + 1;
    }
  }
  const initial = Math.min(
    Math.max(filled + (voucher ? 0 : 1), 2, Number.isFinite(asked) ? asked : 0),
    VOUCHER_FORM_LINES,
  );
  // An inactive one stays while the draft already has it, so saving never drops it.
  const had = new Set(voucher?.lines.flatMap((l) => [l.costCentreId, l.projectId]));
  const offered = objects.filter((o) => o.active || had.has(o.id));
  const centres = centreTree(offered.filter((o) => o.dimension === "cost_centre"));
  const projects = offered.filter((o) => o.dimension === "project");
  const today = new Date().toISOString().slice(0, 10);
  const defaultDate =
    today < year.startsOn ? year.startsOn : today > year.endsOn ? year.endsOn : today;

  const line = (i: number) => (
    <div className="grid gap-2 rounded-md border border-border p-3 sm:grid-cols-6">
      <label className="space-y-1 sm:col-span-2">
        <span className="text-sm">{t("accounting.voucherForm.account")}</span>
        <select
          name={`line.${i}.accountId`}
          defaultValue={value(i, "accountId")}
          className={inputClass}
          data-testid="line-account"
        >
          <option value="" />
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.number} {a.name}
            </option>
          ))}
        </select>
      </label>
      <label className="space-y-1">
        <span className="text-sm">{t("accounting.voucherForm.debit")}</span>
        <input
          name={`line.${i}.debit`}
          inputMode="decimal"
          defaultValue={value(i, "debit")}
          className={inputClass}
          data-testid="line-debit"
        />
      </label>
      <label className="space-y-1">
        <span className="text-sm">{t("accounting.voucherForm.credit")}</span>
        <input
          name={`line.${i}.credit`}
          inputMode="decimal"
          defaultValue={value(i, "credit")}
          className={inputClass}
          data-testid="line-credit"
        />
      </label>
      <label className="space-y-1 sm:col-span-2">
        <span className="text-sm">{t("accounting.voucherForm.lineText")}</span>
        <input
          name={`line.${i}.text`}
          maxLength={200}
          defaultValue={value(i, "text")}
          className={inputClass}
        />
      </label>
      {centres.length > 0 ? (
        <label className="space-y-1 sm:col-span-3">
          <span className="text-sm">{t("accounting.voucherForm.costCentre")}</span>
          <select
            name={`line.${i}.costCentreId`}
            defaultValue={value(i, "costCentreId")}
            className={inputClass}
            data-testid="line-cost-centre"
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
        <label className="space-y-1 sm:col-span-3">
          <span className="text-sm">{t("accounting.voucherForm.project")}</span>
          <select
            name={`line.${i}.projectId`}
            defaultValue={value(i, "projectId")}
            className={inputClass}
            data-testid="line-project"
          >
            <option value="" />
            {projects.map((o) => (
              <option key={o.id} value={o.id}>
                {objectLabel(o)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <details className="sm:col-span-6" open={Boolean(value(i, "currency"))}>
        <summary className={openerClass}>{t("accounting.voucherForm.foreign")}</summary>
        <div className="mt-2 grid gap-2 sm:grid-cols-3">
          <label className="space-y-1">
            <span className="text-sm">{t("accounting.voucherForm.currency")}</span>
            <input
              name={`line.${i}.currency`}
              maxLength={3}
              defaultValue={value(i, "currency")}
              className={inputClass}
            />
          </label>
          <label className="space-y-1">
            <span className="text-sm">{t("accounting.voucherForm.foreignAmount")}</span>
            <input
              name={`line.${i}.foreignAmount`}
              inputMode="decimal"
              defaultValue={value(i, "foreignAmount")}
              className={inputClass}
            />
          </label>
          <label className="space-y-1">
            <span className="text-sm">
              {t("accounting.voucherForm.rate", { currency: year.currency })}
            </span>
            <input
              name={`line.${i}.rate`}
              inputMode="decimal"
              defaultValue={value(i, "rate")}
              className={inputClass}
            />
          </label>
        </div>
        <p className="mt-1 text-sm text-muted">{t("accounting.voucherForm.rateHint")}</p>
      </details>
    </div>
  );

  return (
    <ActionForm
      action={voucher ? "accounting-voucher-update" : "accounting-voucher-create"}
      className="space-y-4"
      testId="voucher-form"
      guard
    >
      <input type="hidden" name="clubId" value={clubId} />
      <input type="hidden" name="fiscalYearId" value={year.id} />
      {voucher ? <input type="hidden" name="voucherId" value={voucher.id} /> : null}
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="space-y-1">
          <span className="text-sm font-medium">{t("accounting.voucherForm.series")}</span>
          <select
            name="seriesId"
            defaultValue={field("seriesId", voucher?.series.id ?? series[0]?.id ?? "")}
            className={inputClass}
          >
            {series.map((s) => (
              <option key={s.id} value={s.id}>
                {s.code} {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="text-sm font-medium">{t("accounting.vouchers.date")}</span>
          <input
            type="date"
            name="date"
            required
            min={year.startsOn}
            max={year.endsOn}
            defaultValue={field("date", voucher?.date ?? defaultDate)}
            className={inputClass}
            data-testid="voucher-date"
          />
        </label>
        <label className="space-y-1">
          <span className="text-sm font-medium">{t("accounting.voucherForm.counterpart")}</span>
          <input
            name="counterpartName"
            maxLength={120}
            defaultValue={field(
              "counterpartName",
              voucher?.counterpart?.kind === "name" ? voucher.counterpart.name : "",
            )}
            className={inputClass}
          />
        </label>
        <label className="space-y-1 sm:col-span-3">
          <span className="text-sm font-medium">{t("accounting.vouchers.text")}</span>
          <input
            name="text"
            required
            maxLength={200}
            defaultValue={field("text", voucher?.text ?? "")}
            className={inputClass}
            data-testid="voucher-text"
          />
        </label>
      </div>
      {centres.length === 0 && projects.length === 0 ? (
        <p className="text-sm" data-testid="voucher-no-objects">
          {t("accounting.voucherForm.noObjects")}
        </p>
      ) : null}
      <p className="text-sm text-muted">
        {t("accounting.voucherForm.missing")}{" "}
        <TextLink href={`/clubs/${clubId}/accounting/accounts`}>
          {t("accounting.voucherForm.toAccounts")}
        </TextLink>
        {" · "}
        <TextLink href={`/clubs/${clubId}/accounting/objects`}>
          {t("accounting.voucherForm.toObjects")}
        </TextLink>
      </p>
      <RowList
        rows={Array.from({ length: VOUCHER_FORM_LINES }, (_, i) => line(i))}
        initial={initial}
        countName="vrows"
        texts={{
          add: t("accounting.voucherForm.addLine"),
          remove: t("accounting.voucherForm.removeLine"),
        }}
        testId="voucher-lines"
        fallback={
          <button type="submit" name="more" value="vrows" className={secondaryButtonClass}>
            {t("accounting.voucherForm.addLine")}
          </button>
        }
      />
      <p className="text-sm text-muted">{t("accounting.voucherForm.balanceHint")}</p>
      <button type="submit" className={buttonClass} data-testid="voucher-save">
        {t("accounting.voucherForm.saveDraft")}
      </button>
    </ActionForm>
  );
}
