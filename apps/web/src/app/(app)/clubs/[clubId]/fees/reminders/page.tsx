// SPDX-License-Identifier: AGPL-3.0-only
// Reminders (P3.7): the overdue invoices that are due their next reminder
// by the club's steps (or the country pack's), with what is left, the
// step, the reminder fee and the new last day to pay; the treasurer picks
// which to send. Nothing is sent until "Skicka påminnelser". For
// club.fees.manage. People only as the API presented them (ADR 0022).
import { PersonName } from "@laganda/ui";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { ActionForm, buttonClass } from "../../../../../../components/action-form.tsx";
import { money } from "../../../../../../components/billing.tsx";
import { date, feeAccess, FeesNav } from "../../../../../../components/fees.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getFeeSettings, getReminderPreview } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("fees.remindersTitle") };
}

export default async function FeeRemindersPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const { club, permissions } = await feeAccess(clubId);
  if (!permissions.includes("club.fees.manage")) notFound();
  const [settings, preview] = await Promise.all([
    getFeeSettings(club.id),
    getReminderPreview(club.id),
  ]);
  const protectedLabel = t("protected.tooltip");
  return (
    <div className="space-y-6" data-testid="fee-reminders">
      <div>
        <PageHeading helpTopic="fees.reminders">{t("fees.remindersTitle")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">
          {t("fees.remindersIntro", { days: settings.reminderSteps.join(", ") })}
        </p>
      </div>
      <FeesNav clubId={club.id} current="reminders" manage />
      <FormError code={query.error ?? (preview.ok ? undefined : preview.code)} />
      {query.sent ? <Notice>{t("fees.remindersSent")}</Notice> : null}
      {preview.ok && preview.value.items.length === 0 ? (
        <p className="text-muted" data-testid="fee-reminders-empty">
          {t("fees.remindersEmpty")}
        </p>
      ) : null}
      {preview.ok && preview.value.items.length > 0 ? (
        <ActionForm action="send-fee-reminders" className="space-y-3" testId="fee-reminders-form">
          <input type="hidden" name="clubId" value={club.id} />
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left">
                  <th className="p-2" />
                  <th className="p-2">{t("fees.number")}</th>
                  <th className="p-2">{t("fees.payer")}</th>
                  <th className="p-2">{t("fees.reminderStep")}</th>
                  <th className="p-2 text-right">{t("fees.balance")}</th>
                  <th className="p-2 text-right">{t("fees.reminderFee")}</th>
                  <th className="p-2">{t("fees.newDueDate")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {preview.value.items.map((i) => (
                  <tr
                    key={i.invoiceId}
                    data-testid="fee-reminder-candidate"
                    data-invoice-id={i.invoiceId}
                  >
                    <td className="p-2">
                      <input
                        type="checkbox"
                        name="invoiceId"
                        value={i.invoiceId}
                        defaultChecked
                        aria-label={t("fees.invoiceTitle", { number: i.number })}
                      />
                    </td>
                    <td className="p-2">
                      <a
                        href={`/clubs/${club.id}/fees/invoices/${i.invoiceId}`}
                        className="underline"
                      >
                        {t("fees.invoiceTitle", { number: i.number })}
                      </a>
                    </td>
                    <td className="p-2">
                      <PersonName person={i.payer} protectedLabel={protectedLabel} />
                    </td>
                    <td className="p-2">{i.step}</td>
                    <td className="p-2 text-right">
                      {money(locale, i.balanceMinor, preview.value.currency)}
                    </td>
                    <td className="p-2 text-right">
                      {i.feeMinor > 0 ? money(locale, i.feeMinor, preview.value.currency) : ""}
                    </td>
                    <td className="p-2">{date(locale, i.dueDate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview.value.more ? (
            <p className="text-sm text-muted">{t("fees.remindersMore")}</p>
          ) : null}
          <button type="submit" className={buttonClass} data-testid="fee-reminders-send">
            {t("fees.remindersSend")}
          </button>
        </ActionForm>
      ) : null}
    </div>
  );
}
