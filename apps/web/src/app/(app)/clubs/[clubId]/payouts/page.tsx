// SPDX-License-Identifier: AGPL-3.0-only
// "Utbetalningar" (P3.9, ADR 0048): the club's payout batches, newest first,
// with their status, date and total, and "Ny utbetalning" for those who pay.
// Those who attest for the club and those who read its books see the same,
// accounts masked.
import { enumKey } from "@laganda/i18n";
import { RoleBadge } from "@laganda/ui";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { buttonClass } from "../../../../../components/action-form.tsx";
import { money } from "../../../../../components/billing.tsx";
import { calendarDate } from "../../../../../components/cash-desks.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { payoutAccess } from "../../../../../components/payouts.tsx";
import { getPayoutBatches } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("payouts.title") };
}

export default async function PayoutsPage({ params, searchParams }: Props) {
  const [{ clubId }, query] = await Promise.all([params, searchParams]);
  const access = await payoutAccess(clubId);
  if (!access.read) notFound();
  const cursor = typeof query.cursor === "string" ? query.cursor : null;
  const [t, locale, page] = await Promise.all([
    getTranslations(),
    getLocale(),
    getPayoutBatches(clubId, cursor),
  ]);
  const base = `/clubs/${clubId}/payouts`;
  return (
    <div className="space-y-6" data-testid="payouts">
      <div>
        <PageHeading helpTopic="payouts.club">{t("payouts.title")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("payouts.intro")}</p>
      </div>
      <FormError code={query.error} />
      {!page ? (
        <p className="text-muted">{t("expenses.notInPlan")}</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-4">
            {access.pay ? (
              <a href={`${base}/new`} className={buttonClass} data-testid="payout-new">
                {t("payouts.new")}
              </a>
            ) : null}
            {access.expenses ? (
              <a href={`/clubs/${clubId}/expenses?status=approved`} className="text-sm underline">
                {t("payouts.approvedClaims")}
              </a>
            ) : null}
          </div>
          {page.items.length === 0 ? (
            <p className="text-muted" data-testid="payouts-empty">
              {t("payouts.empty")}
            </p>
          ) : (
            <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
              {page.items.map((b) => (
                <li key={b.id} className="space-y-1 p-3" data-testid="payout-batch">
                  <p className="flex flex-wrap items-center gap-2">
                    <a href={`${base}/${b.id}`} className="font-medium underline">
                      {b.label}
                    </a>
                    <span className="tabular-nums">{money(locale, b.totalMinor, b.currency)}</span>
                    <RoleBadge
                      tone={b.status === "sent" ? "accent" : "neutral"}
                      label={t(enumKey("payouts.statuses", b.status))}
                    />
                  </p>
                  <p className="text-sm text-muted">
                    {t(enumKey("payouts.methods", b.method))} ·{" "}
                    {t("payouts.payments", { count: b.paymentCount })} ·{" "}
                    {b.paidOn
                      ? t("expenses.paidOn", { date: calendarDate(locale, b.paidOn) })
                      : t("payouts.payOn", { date: calendarDate(locale, b.payOn) })}
                  </p>
                </li>
              ))}
            </ul>
          )}
          {page.nextCursor ? (
            <a href={`${base}?cursor=${page.nextCursor}`} className="text-sm underline">
              {t("announcements.more")}
            </a>
          ) : null}
        </>
      )}
    </div>
  );
}
