// SPDX-License-Identifier: AGPL-3.0-only
// "Mina betalningar" (P3.6, ADR 0064): my and my wards' payment requests
// across my clubs. Open ones first with "Betala", then the paid ones with
// their receipts, then cancelled and refunded ones; each opens the
// request's page. People only as the API presented them (ADR 0022).
import { isUuid, type PaymentRequest } from "@clubadmin/shared";
import { formatDateTime, PersonName } from "@clubadmin/ui";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { buttonClass, secondaryButtonClass } from "../../../../components/action-form.tsx";
import { money } from "../../../../components/billing.tsx";
import { requestStateText } from "../../../../components/payments.tsx";
import { getMyPayments } from "../../../../server/data.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await getTranslations())("payments.title") };
}

export default async function MyPaymentsPage({ searchParams }: Props) {
  const query = await searchParams;
  const cursor = typeof query.cursor === "string" && isUuid(query.cursor) ? query.cursor : null;
  const [t, page] = await Promise.all([getTranslations(), getMyPayments(cursor)]);
  const open = page.items.filter((r) => r.status === "open");
  const paid = page.items.filter((r) => r.status === "paid");
  const other = page.items.filter((r) => r.status !== "open" && r.status !== "paid");
  return (
    <div className="space-y-6" data-testid="my-payments">
      <div>
        <h1 className="text-2xl font-semibold">{t("payments.title")}</h1>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("payments.intro")}</p>
      </div>
      {page.items.length === 0 ? (
        <p className="text-muted" data-testid="payments-empty">
          {t("payments.empty")}
        </p>
      ) : null}
      <RequestList title={t("payments.openSection")} items={open} testId="payments-open" />
      <RequestList title={t("payments.doneSection")} items={paid} testId="payments-paid" />
      <RequestList title={t("payments.otherSection")} items={other} testId="payments-other" />
      {page.nextCursor ? (
        <a href={`/me/payments?cursor=${page.nextCursor}`} className={secondaryButtonClass}>
          {t("payments.more")}
        </a>
      ) : null}
    </div>
  );
}

async function RequestList({
  title,
  items,
  testId,
}: {
  title: string;
  items: readonly PaymentRequest[];
  testId: string;
}) {
  if (items.length === 0) return null;
  const [t, locale, timeZone] = await Promise.all([getTranslations(), getLocale(), getTimeZone()]);
  const protectedLabel = t("protected.tooltip");
  const states = await Promise.all(items.map((r) => requestStateText(r)));
  return (
    <section className="space-y-2" aria-label={title} data-testid={testId}>
      <h2 className="text-lg font-semibold">{title}</h2>
      <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
        {items.map((r, i) => {
          const href = `/me/payments/${r.clubId}/${r.id}`;
          return (
            <li
              key={r.id}
              className="flex flex-wrap items-center justify-between gap-3 p-3"
              data-testid="payment-request"
              data-request-id={r.id}
            >
              <div className="space-y-0.5">
                <a href={href} className="font-medium underline">
                  {r.description}
                </a>
                <p className="text-sm text-muted">
                  {t("payments.forPerson", { person: "" })}
                  <PersonName person={r.person} protectedLabel={protectedLabel} /> · {r.clubName}
                  {r.status === "open" && r.dueAt
                    ? ` · ${t("payments.due", {
                        date: formatDateTime(r.dueAt, { locale, timeZone, dateStyle: "medium" }),
                      })}`
                    : ""}
                </p>
                <p className="text-sm" data-testid="payment-request-state">
                  {money(locale, r.amountMinor, r.currency)} · {states[i]}
                </p>
              </div>
              {r.canPay ? (
                <a href={href} className={buttonClass} data-testid="payment-request-pay">
                  {t("payments.pay")}
                </a>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
