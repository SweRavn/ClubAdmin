// SPDX-License-Identifier: AGPL-3.0-only
// "Avgifter och betalningar" (P3.6, ADR 0064; P3.7 decision 6): my and my
// wards' invoices (member and training fees) and payment requests (event
// fees) across my clubs. Invoices first, those to pay before the others,
// then the open requests with "Betala", the paid ones with their receipts,
// then cancelled and refunded ones. An invoice's own request is paid from
// the invoice, so it is not listed twice. People only as the API presented
// them (ADR 0022).
import { type FeeInvoiceSummary, isUuid, type PaymentRequest } from "@laganda/shared";
import { formatDateTime, PersonName } from "@laganda/ui";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { buttonClass, secondaryButtonClass } from "../../../../components/action-form.tsx";
import { money } from "../../../../components/billing.tsx";
import { date, invoiceStateText, payable } from "../../../../components/fees.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { requestStateText, requestTitle } from "../../../../components/payments.tsx";
import { getMe, getMyFees, getMyPayments } from "../../../../server/data.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await getTranslations())("payments.title") };
}

export default async function MyPaymentsPage({ searchParams }: Props) {
  const query = await searchParams;
  const cursor = typeof query.cursor === "string" && isUuid(query.cursor) ? query.cursor : null;
  const feeCursor =
    typeof query.feeCursor === "string" && isUuid(query.feeCursor) ? query.feeCursor : null;
  const [t, locale, me, all, fees] = await Promise.all([
    getTranslations(),
    getLocale(),
    getMe(),
    getMyPayments(cursor),
    getMyFees(feeCursor),
  ]);
  const page = { ...all, items: all.items.filter((r) => r.purpose !== "invoice") };
  const toPay = fees.items.filter(payable);
  const settled = fees.items.filter((i) => !payable(i));
  const open = page.items.filter((r) => r.status === "open");
  const paid = page.items.filter((r) => r.status === "paid");
  const other = page.items.filter((r) => r.status !== "open" && r.status !== "paid");
  return (
    <div className="space-y-6" data-testid="my-payments">
      <div>
        <PageHeading helpTopic="payments.mine">{t("payments.title")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("payments.intro")}</p>
      </div>
      {page.items.length === 0 && fees.items.length === 0 && fees.credits.length === 0 ? (
        <p className="text-muted" data-testid="payments-empty">
          {t("payments.empty")}
        </p>
      ) : null}
      {/* What a club owes the payer (P3.9): taken off the next invoice. */}
      {fees.credits.length > 0 ? (
        <section className="space-y-1" aria-labelledby="my-credits" data-testid="my-credits">
          <h2 id="my-credits" className="text-lg font-semibold">
            {t("fees.credits.title")}
          </h2>
          <ul className="space-y-1">
            {fees.credits.map((c) => (
              <li key={`${c.clubId}:${c.payer.id}`} data-testid="my-credit">
                <span className="font-medium">{money(locale, c.amountMinor, c.currency)}</span> ·{" "}
                {c.clubName}
                {c.payer.id !== me.person.id ? (
                  <>
                    {" · "}
                    <PersonName person={c.payer} protectedLabel={t("protected.tooltip")} />
                  </>
                ) : null}
              </li>
            ))}
          </ul>
          <p className="max-w-prose text-sm text-muted">{t("fees.credits.mineHint")}</p>
        </section>
      ) : null}
      <InvoiceList title={t("fees.toPaySection")} items={toPay} testId="fees-to-pay" />
      <RequestList title={t("payments.openSection")} items={open} testId="payments-open" />
      <RequestList title={t("payments.doneSection")} items={paid} testId="payments-paid" />
      <RequestList title={t("payments.otherSection")} items={other} testId="payments-other" />
      <InvoiceList title={t("fees.settledSection")} items={settled} testId="fees-settled" />
      {fees.nextCursor ? (
        <a href={`/me/payments?feeCursor=${fees.nextCursor}`} className={secondaryButtonClass}>
          {t("fees.more")}
        </a>
      ) : null}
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
                  {requestTitle(t, r)}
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

async function InvoiceList({
  title,
  items,
  testId,
}: {
  title: string;
  items: readonly FeeInvoiceSummary[];
  testId: string;
}) {
  if (items.length === 0) return null;
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const protectedLabel = t("protected.tooltip");
  const states = await Promise.all(items.map((i) => invoiceStateText(i)));
  return (
    <section className="space-y-2" aria-label={title} data-testid={testId}>
      <h2 className="text-lg font-semibold">{title}</h2>
      <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
        {items.map((i, n) => {
          const href = `/me/fees/${i.clubId}/${i.id}`;
          return (
            <li
              key={i.id}
              className="flex flex-wrap items-center justify-between gap-3 p-3"
              data-testid="fee-invoice"
              data-invoice-id={i.id}
            >
              <div className="space-y-0.5">
                <a href={href} className="font-medium underline">
                  {t(i.kind === "invoice" ? "fees.invoiceTitle" : "fees.creditNoteTitle", {
                    number: i.number,
                  })}
                </a>
                <p className="text-sm text-muted">
                  {t("payments.forPerson", { person: "" })}
                  {i.people.map((p, k) => (
                    <span key={p.id}>
                      {k > 0 ? ", " : ""}
                      <PersonName person={p} protectedLabel={protectedLabel} />
                    </span>
                  ))}{" "}
                  · {i.clubName}
                  {payable(i) ? ` · ${t("payments.due", { date: date(locale, i.dueDate) })}` : ""}
                </p>
                <p className="text-sm" data-testid="fee-invoice-state">
                  {money(locale, payable(i) ? i.balanceMinor : i.totalMinor, i.currency)} ·{" "}
                  {states[n]}
                </p>
              </div>
              {payable(i) ? (
                <a href={href} className={buttonClass} data-testid="fee-invoice-open">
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
