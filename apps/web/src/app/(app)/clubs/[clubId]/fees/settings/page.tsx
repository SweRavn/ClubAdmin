// SPDX-License-Identifier: AGPL-3.0-only
// Fee settings (P3.7): the account invoices are paid into (checked by the
// country pack), the fee terms, a reminder fee (off by default, capped by
// the pack, only with terms), the reminder steps (days after the due
// date; empty: the pack's), the friendly notice before the due date and
// whether leaders see if their players have paid. For club.fees.manage.
import { enumKey } from "@laganda/i18n";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass } from "../../../../../../components/action-form.tsx";
import { money } from "../../../../../../components/billing.tsx";
import { feeAccess, FeesNav } from "../../../../../../components/fees.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getFeeSettings } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("fees.settingsTitle") };
}

const typed = (minor: number) => (minor / 100).toFixed(2).replace(".", ",").replace(",00", "");

export default async function FeeSettingsPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const { club, permissions } = await feeAccess(clubId);
  if (!permissions.includes("club.fees.manage")) notFound();
  const s = await getFeeSettings(club.id);
  return (
    <div className="space-y-6" data-testid="fee-settings">
      <PageHeading helpTopic="fees.settings">{t("fees.settingsTitle")}</PageHeading>
      <FeesNav clubId={club.id} current="settings" manage />
      <FormError code={query.error} />
      {query.saved ? <Notice>{t("fees.settingsSaved")}</Notice> : null}
      {!s.available ? <p className="text-muted">{t("fees.notAvailable")}</p> : null}
      <ActionForm
        action="save-fee-settings"
        className="max-w-xl space-y-4"
        testId="fee-settings-form"
      >
        <input type="hidden" name="clubId" value={club.id} />
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">{t("fees.bankAccount")}</legend>
          <div className="flex flex-wrap items-end gap-3">
            <select
              name="bankKind"
              defaultValue={s.bankAccount?.kind ?? s.bankAccountKinds[0]}
              className={inputClass}
            >
              {s.bankAccountKinds.map((k) => (
                <option key={k} value={k}>
                  {t(enumKey("fees.pdf.accountKinds", k))}
                </option>
              ))}
            </select>
            <input
              name="bankNumber"
              defaultValue={s.bankAccount?.display ?? ""}
              maxLength={40}
              className={inputClass}
              aria-label={t("fees.bankNumber")}
              data-testid="fee-settings-bank"
            />
          </div>
          {s.referenceKind ? (
            <p className="text-sm text-muted">
              {t(enumKey("fees.referenceKinds", s.referenceKind))}
            </p>
          ) : null}
        </fieldset>
        <label className="block space-y-1">
          <span className="block text-sm font-medium">{t("fees.terms")}</span>
          <textarea
            name="terms"
            rows={4}
            maxLength={4000}
            defaultValue={s.terms ?? ""}
            className={inputClass}
          />
        </label>
        <label className="block space-y-1">
          <span className="block text-sm font-medium">
            {t("fees.reminderFeeLabel", { currency: s.currency })}
          </span>
          <input
            name="reminderFee"
            inputMode="decimal"
            defaultValue={s.reminderFeeMinor ? typed(s.reminderFeeMinor) : ""}
            className={inputClass}
          />
          <span className="block text-sm text-muted">
            {s.maxReminderFeeMinor !== null
              ? t("fees.reminderFeeHint", { max: money(locale, s.maxReminderFeeMinor, s.currency) })
              : t("fees.reminderFeeNone")}
          </span>
        </label>
        <label className="block space-y-1">
          <span className="block text-sm font-medium">{t("fees.reminderDays")}</span>
          <input
            name="reminderDays"
            defaultValue={s.reminderDays?.join(", ") ?? ""}
            placeholder={s.reminderSteps.join(", ")}
            className={inputClass}
          />
          <span className="block text-sm text-muted">{t("fees.reminderDaysHint")}</span>
        </label>
        <label className="block space-y-1">
          <span className="block text-sm font-medium">{t("fees.dueNoticeDays")}</span>
          <input
            name="dueNoticeDays"
            inputMode="numeric"
            defaultValue={s.dueNoticeDays ?? ""}
            className={inputClass}
          />
          <span className="block text-sm text-muted">{t("fees.dueNoticeHint")}</span>
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" name="leaderView" defaultChecked={s.leaderView} />
          {t("fees.leaderView")}
        </label>
        <button type="submit" className={buttonClass} data-testid="fee-settings-submit">
          {t("fees.save")}
        </button>
      </ActionForm>
    </div>
  );
}
