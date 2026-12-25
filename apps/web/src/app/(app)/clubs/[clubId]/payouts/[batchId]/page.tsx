// SPDX-License-Identifier: AGPL-3.0-only
// One payout batch (P3.9): its payments (one per person, accounts masked)
// and what is left to do, in order: download the payment file, or open the
// list with the full accounts for paying by hand (a second factor and a
// login of the last ten minutes, each time audited), then mark it paid on
// the day the bank paid. An open batch can be cancelled. A payer with a
// claim of their own in it can do none of it, and the page says why.
import { enumKey } from "@laganda/i18n";
import { PersonName, RoleBadge } from "@laganda/ui";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../components/action-form.tsx";
import { money } from "../../../../../../components/billing.tsx";
import { calendarDate } from "../../../../../../components/cash-desks.tsx";
import { ClaimFor } from "../../../../../../components/expenses.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { payoutAccess, PayoutNotes } from "../../../../../../components/payouts.tsx";
import { getPayoutBatch, requireSession } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string; batchId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("payouts.title") };
}

export default async function PayoutBatchPage({ params, searchParams }: Props) {
  const [{ clubId, batchId }, query] = await Promise.all([params, searchParams]);
  const access = await payoutAccess(clubId);
  if (!access.read) notFound();
  const [t, locale, batch, session] = await Promise.all([
    getTranslations(),
    getLocale(),
    getPayoutBatch(clubId, batchId),
    requireSession(),
  ]);
  const protectedLabel = t("protected.tooltip");
  const base = `/clubs/${clubId}/payouts`;
  const here = `${base}/${batch.id}`;
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: access.club.timeZone }).format(
    new Date(),
  );
  const open = batch.status === "draft" || batch.status === "sent";
  const acts = open && batch.canPay;
  // One payment per person: the items that share a payout.
  const payments = new Map<string, typeof batch.items>();
  for (const i of batch.items) payments.set(i.payoutId, [...(payments.get(i.payoutId) ?? []), i]);
  const common = (
    <>
      <input type="hidden" name="clubId" value={clubId} />
      <input type="hidden" name="batchId" value={batch.id} />
    </>
  );
  return (
    <div className="space-y-6" data-testid="payout-batch-page" data-status={batch.status}>
      <div className="space-y-1">
        <a href={base} className="text-sm underline">
          {t("payouts.back")}
        </a>
        <PageHeading helpTopic="payouts.batch">
          {t("payouts.batchTitle", { label: batch.label })}
        </PageHeading>
        <p className="flex flex-wrap items-center gap-2">
          <span className="tabular-nums" data-testid="payout-batch-total">
            {money(locale, batch.totalMinor, batch.currency)}
          </span>
          <RoleBadge
            tone={batch.status === "sent" ? "accent" : "neutral"}
            label={t(enumKey("payouts.statuses", batch.status))}
          />
        </p>
        <p className="text-sm text-muted">
          {t(enumKey("payouts.methods", batch.method))} ·{" "}
          {t("payouts.payments", { count: batch.paymentCount })} ·{" "}
          {batch.paidOn
            ? t("expenses.paidOn", { date: calendarDate(locale, batch.paidOn) })
            : t("payouts.payOn", { date: calendarDate(locale, batch.payOn) })}
          {batch.createdBy ? (
            <>
              {" · "}
              {t("payouts.madeBy")}{" "}
              <PersonName person={batch.createdBy} protectedLabel={protectedLabel} />
            </>
          ) : null}
        </p>
      </div>
      <FormError code={query.error} />
      {query.created ? <Notice>{t("payouts.created")}</Notice> : null}
      {query.payoutPaid ? <Notice>{t("payouts.paidNotice")}</Notice> : null}
      {query.payoutCancelled ? <Notice>{t("payouts.cancelledNotice")}</Notice> : null}

      {open && access.pay && !batch.canPay ? (
        <p className="rounded-md bg-accent-soft px-3 py-2 text-sm" data-testid="payout-own">
          {t("payouts.ownInBatch")}
        </p>
      ) : null}

      {acts ? (
        <section aria-labelledby="payout-pay" className="space-y-4">
          <h2 id="payout-pay" className="text-lg font-semibold">
            {t("payouts.steps")}
          </h2>
          {batch.method === "bank_file" ? (
            <div className="space-y-2">
              <p className="max-w-prose text-sm">{t("payouts.fileHelp")}</p>
              <p
                className="max-w-prose rounded-md bg-accent-soft px-3 py-2 text-sm"
                data-testid="payout-try-first"
              >
                {t("payouts.tryFirst")}
              </p>
              <form method="post" action={`${here}/file`} data-testid="payout-file-form">
                <input type="hidden" name="csrf" value={session.record.csrf} />
                <input type="hidden" name="back" value={here} />
                <button
                  type="submit"
                  className={batch.status === "draft" ? buttonClass : secondaryButtonClass}
                  data-testid="payout-file"
                >
                  {t("payouts.downloadFile")}
                </button>
              </form>
            </div>
          ) : null}
          {batch.method === "swish" ? (
            batch.status === "draft" ? (
              <ActionForm action="payout-start">
                {common}
                <button type="submit" className={buttonClass} data-testid="payout-start">
                  {t("payouts.start")}
                </button>
              </ActionForm>
            ) : (
              <p className="text-sm text-muted">{t("payouts.started")}</p>
            )
          ) : (
            <p className="text-sm">
              <a
                href={`${here}/payments`}
                className={batch.method === "manual" ? buttonClass : "underline"}
                data-testid="payout-list"
              >
                {t("payouts.openList")}
              </a>
            </p>
          )}
          {batch.method !== "swish" ? (
            <div className="space-y-2">
              <p className="max-w-prose text-sm">{t("payouts.paidHelp")}</p>
              <ActionForm
                action="payout-paid"
                className="flex flex-wrap items-end gap-3"
                testId="payout-paid-form"
              >
                {common}
                <label className="space-y-1">
                  <span className="block text-sm font-medium">{t("payouts.paidOnLabel")}</span>
                  <input
                    type="date"
                    name="paidOn"
                    defaultValue={today}
                    max={today}
                    required
                    className={inputClass}
                    data-testid="payout-paid-on"
                  />
                </label>
                <button
                  type="submit"
                  className={batch.status === "sent" ? buttonClass : secondaryButtonClass}
                  data-testid="payout-mark-paid"
                >
                  {t("payouts.markPaid")}
                </button>
              </ActionForm>
            </div>
          ) : null}
        </section>
      ) : null}

      <section aria-labelledby="payout-items" className="space-y-2">
        <h2 id="payout-items" className="text-lg font-semibold">
          {t("payouts.items")}
        </h2>
        <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
          {[...payments].map(([payoutId, items]) => {
            const first = items[0]!;
            const notes = [...new Set(items.flatMap((i) => i.notes))];
            return (
              <li key={payoutId} className="space-y-1 p-3" data-testid="payout-item">
                <p className="flex flex-wrap items-center gap-x-3">
                  <span className="font-medium">
                    {first.claimant ? (
                      <PersonName person={first.claimant} protectedLabel={protectedLabel} />
                    ) : (
                      t("expenses.hiddenClaimant")
                    )}
                  </span>
                  <span className="tabular-nums">
                    {money(
                      locale,
                      items.reduce((sum, i) => sum + i.amountMinor, 0),
                      batch.currency,
                    )}
                  </span>
                  <span className="text-sm text-muted">
                    {first.lastDigits
                      ? t("payouts.account", { digits: first.lastDigits })
                      : t("payouts.noAccount")}
                  </span>
                  <span className="text-sm">
                    {t(enumKey("payouts.itemStatuses", first.status))}
                    {first.errorCode ? ` (${first.errorCode})` : ""}
                  </span>
                </p>
                <ul className="text-sm text-muted">
                  {items.map((i) => (
                    <li key={i.id}>
                      {t(enumKey("expenses.kinds", i.kind))} · <ClaimFor groupName={i.groupName} />{" "}
                      · {money(locale, i.amountMinor, batch.currency)}
                    </li>
                  ))}
                </ul>
                <PayoutNotes notes={notes} />
              </li>
            );
          })}
        </ul>
        {batch.voucherId && access.accounting ? (
          <p>
            <a
              href={`/clubs/${clubId}/accounting/vouchers/${batch.voucherId}`}
              className="underline"
              data-testid="payout-voucher"
            >
              {t("payments.openVoucher")}
            </a>
          </p>
        ) : null}
      </section>

      {open && access.pay && !(batch.method === "swish" && batch.status === "sent") ? (
        <details data-testid="payout-cancel">
          <summary className="cursor-pointer text-sm underline">{t("payouts.cancelTitle")}</summary>
          <p className="mt-2 max-w-prose text-sm text-muted">{t("payouts.cancelHelp")}</p>
          <ActionForm action="payout-cancel" className="mt-2 flex flex-wrap items-end gap-3">
            {common}
            <label className="space-y-1">
              <span className="block text-sm">{t("payouts.cancelReason")}</span>
              <input name="reason" maxLength={200} className={inputClass} />
            </label>
            <button
              type="submit"
              className={secondaryButtonClass}
              data-testid="payout-cancel-submit"
            >
              {t("payouts.cancel")}
            </button>
          </ActionForm>
        </details>
      ) : null}
    </div>
  );
}
