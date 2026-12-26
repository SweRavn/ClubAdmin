// SPDX-License-Identifier: AGPL-3.0-only
// The payment list of a batch (P3.9): each person's full account, amount and
// reference, for paying by hand in the internet bank. The only page that
// shows a full account number: to a payer with a second factor and a login
// of the last ten minutes, and every view is audited. Nothing is cached.
import { enumKey } from "@laganda/i18n";
import { PersonName } from "@laganda/ui";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { money } from "../../../../../../../components/billing.tsx";
import { calendarDate } from "../../../../../../../components/cash-desks.tsx";
import { Copy } from "../../../../../../../components/copy.tsx";
import { FormError } from "../../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import { payoutAccess } from "../../../../../../../components/payouts.tsx";
import { getPayoutPaymentList } from "../../../../../../../server/data.ts";

type Props = { params: Promise<{ clubId: string; batchId: string }> };

export async function generateMetadata() {
  return { title: (await getTranslations())("payouts.listTitle") };
}

export default async function PayoutPaymentListPage({ params }: Props) {
  const { clubId, batchId } = await params;
  const access = await payoutAccess(clubId);
  if (!access.pay) notFound();
  const [t, locale, list] = await Promise.all([
    getTranslations(),
    getLocale(),
    getPayoutPaymentList(clubId, batchId),
  ]);
  const protectedLabel = t("protected.tooltip");
  return (
    <div className="space-y-6" data-testid="payout-list-page">
      <div className="space-y-1">
        <a href={`/clubs/${clubId}/payouts/${batchId}`} className="text-sm underline">
          {t("payouts.backToBatch")}
        </a>
        <PageHeading helpTopic="payouts.batch">{t("payouts.listTitle")}</PageHeading>
        <p className="max-w-prose text-sm text-muted">{t("payouts.listIntro")}</p>
      </div>
      {list.ok ? (
        <>
          <p>
            {list.value.label} ·{" "}
            {t("payouts.payOn", { date: calendarDate(locale, list.value.payOn) })} ·{" "}
            <span className="font-medium">
              {money(locale, list.value.totalMinor, list.value.currency)}
            </span>
          </p>
          <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
            {list.value.payments.map((p) => (
              <li key={p.payoutId} className="p-3" data-testid="payout-list-payment">
                <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
                  <dt className="text-muted">{t("payouts.to")}</dt>
                  <dd className="font-medium">
                    {p.claimant ? (
                      <PersonName person={p.claimant} protectedLabel={protectedLabel} />
                    ) : (
                      t("expenses.hiddenClaimant")
                    )}
                  </dd>
                  {p.account ? (
                    <>
                      <dt className="text-muted">
                        {t(enumKey("expenses.account.kinds", p.account.kind))}
                      </dt>
                      <dd>
                        <span className="font-mono select-all" data-testid="payout-list-number">
                          {p.account.number}
                        </span>{" "}
                        <Copy
                          text={p.account.number}
                          what={t(enumKey("expenses.account.kinds", p.account.kind))}
                        />
                      </dd>
                      <dt className="text-muted">{t("expenses.account.holder")}</dt>
                      <dd>{p.account.holder}</dd>
                    </>
                  ) : (
                    <>
                      <dt className="text-muted">{t("payouts.accountLabel")}</dt>
                      <dd>{t("payouts.notes.no_account")}</dd>
                    </>
                  )}
                  <dt className="text-muted">{t("payments.amount")}</dt>
                  <dd className="tabular-nums">
                    {money(locale, p.amountMinor, list.value.currency)}
                  </dd>
                  <dt className="text-muted">{t("payouts.message")}</dt>
                  <dd>
                    <span className="font-mono select-all">{p.reference}</span>{" "}
                    <Copy text={p.reference} what={t("payouts.message")} />
                  </dd>
                </dl>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <FormError code={list.code} />
      )}
    </div>
  );
}
