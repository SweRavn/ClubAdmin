// SPDX-License-Identifier: AGPL-3.0-only
// The club's "Betalningar" (P3.6, ADR 0064): its payments, newest first, a
// page at a time, filtered by status and method; each opens the payment
// with its refunds and voucher. For treasurers and club managers
// (club.payments.read). People only as the API presented them (ADR 0022).
import { enumKey } from "@laganda/i18n";
import { isUuid, MEMBER_PAYMENT_METHODS, MEMBER_PAYMENT_STATUSES } from "@laganda/shared";
import { formatDateTime, PersonName } from "@laganda/ui";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { inputClass, secondaryButtonClass } from "../../../../../components/action-form.tsx";
import { money } from "../../../../../components/billing.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getClub, getClubPayments } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("payments.clubTitle") };
}

const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");

export default async function ClubPaymentsPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale, timeZone] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
    getTimeZone(),
  ]);
  const club = await getClub(clubId);
  const status = MEMBER_PAYMENT_STATUSES.find((s) => s === one(query.status)) ?? null;
  const method = MEMBER_PAYMENT_METHODS.find((m) => m === one(query.method)) ?? null;
  const cursor = isUuid(one(query.cursor)) ? one(query.cursor) : null;
  const filters = new URLSearchParams({
    ...(status ? { status } : {}),
    ...(method ? { method } : {}),
  });
  const page = await getClubPayments(
    club.id,
    `${filters.toString()}${cursor ? `&cursor=${cursor}` : ""}&limit=50`,
  );
  const base = `/clubs/${club.id}/payments`;
  const protectedLabel = t("protected.tooltip");
  return (
    <div className="space-y-6" data-testid="club-payments">
      <div>
        <PageHeading helpTopic="payments.club">{t("payments.clubTitle")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("payments.clubIntro")}</p>
      </div>
      <FormError code={query.error} />
      <form method="get" action={base} className="flex flex-wrap items-end gap-3">
        <label className="space-y-1">
          <span className="block text-sm font-medium">{t("payments.statusLabel")}</span>
          <select name="status" defaultValue={status ?? ""} className={inputClass}>
            <option value="">{t("payments.all")}</option>
            {MEMBER_PAYMENT_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(enumKey("payments.attempt", s))}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1">
          <span className="block text-sm font-medium">{t("payments.methodLabel")}</span>
          <select name="method" defaultValue={method ?? ""} className={inputClass}>
            <option value="">{t("payments.all")}</option>
            {MEMBER_PAYMENT_METHODS.map((m) => (
              <option key={m} value={m}>
                {t(enumKey("payments.methods", m))}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className={secondaryButtonClass}>
          {t("payments.filter")}
        </button>
      </form>
      {page.items.length === 0 ? (
        <p className="text-muted" data-testid="club-payments-empty">
          {t("payments.clubEmpty")}
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm" data-testid="club-payments-table">
            <thead>
              <tr className="text-left">
                <th className="p-2">{t("payments.startedAt")}</th>
                <th className="p-2">{t("payments.description")}</th>
                <th className="p-2">{t("payments.person")}</th>
                <th className="p-2">{t("payments.amount")}</th>
                <th className="p-2">{t("payments.methodLabel")}</th>
                <th className="p-2">{t("payments.paidColumn")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {page.items.map((p) => (
                <tr key={p.id} data-testid="club-payment" data-payment-id={p.id}>
                  <td className="p-2">
                    <a href={`${base}/${p.id}`} className="underline">
                      {formatDateTime(p.createdAt, {
                        locale,
                        timeZone,
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </a>
                  </td>
                  <td className="p-2">{p.description}</td>
                  <td className="p-2">
                    <PersonName person={p.person} protectedLabel={protectedLabel} />
                  </td>
                  <td className="p-2">
                    {money(locale, p.amountMinor, p.currency)}
                    {p.refundedMinor > 0 ? (
                      <span className="block text-muted">
                        {t("payments.refundedAmount", {
                          amount: money(locale, p.refundedMinor, p.currency),
                        })}
                      </span>
                    ) : null}
                  </td>
                  <td className="p-2">{t(enumKey("payments.methods", p.method))}</td>
                  <td className="p-2" data-testid="club-payment-status">
                    {t(enumKey("payments.attempt", p.status))}
                    {p.needsAttention || p.refunds.some((r) => r.needsAttention) ? (
                      <span className="block font-medium" data-testid="club-payment-attention">
                        {t("payments.attention.title")}
                      </span>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {page.nextCursor ? (
        <a
          href={`${base}?${filters.toString()}&cursor=${page.nextCursor}`}
          className={secondaryButtonClass}
        >
          {t("payments.more")}
        </a>
      ) : null}
    </div>
  );
}
