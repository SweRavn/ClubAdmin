// SPDX-License-Identifier: AGPL-3.0-only
// "Tillgodo" (P3.9, ADR 0065): what the club owes its payers, from
// overpayments and credit notes kept instead of refunded. The next invoice
// run takes it off by itself; the treasurer can record that one was paid
// out instead (a second factor), which is what is left to do for a payer
// who has left. People only as the API presented them (ADR 0022).
import { enumKey } from "@laganda/i18n";
import { formatDateTime, PersonName } from "@laganda/ui";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../components/action-form.tsx";
import { money } from "../../../../../../components/billing.tsx";
import { feeAccess, FeesNav } from "../../../../../../components/fees.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getFeeCredits } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("fees.credits.title") };
}

export default async function FeeCreditsPage({ params, searchParams }: Props) {
  const [{ clubId }, query] = await Promise.all([params, searchParams]);
  const { club, permissions } = await feeAccess(clubId);
  if (!permissions.includes("club.fees.read")) notFound();
  const manage = permissions.includes("club.fees.manage");
  const [t, locale, page] = await Promise.all([
    getTranslations(),
    getLocale(),
    getFeeCredits(club.id, typeof query.cursor === "string" ? query.cursor : null),
  ]);
  const { timeZone } = club;
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone }).format(new Date());
  const base = `/clubs/${club.id}/fees`;
  return (
    <div className="space-y-6" data-testid="fee-credits">
      <div>
        <PageHeading helpTopic="fees.credits">{t("fees.credits.title")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("fees.credits.intro")}</p>
      </div>
      <FeesNav clubId={club.id} current="credits" manage={manage} />
      <FormError code={query.error} />
      {query.refunded ? <Notice>{t("fees.credits.refunded")}</Notice> : null}
      {page.items.length === 0 ? (
        <p className="text-muted" data-testid="fee-credits-empty">
          {t("fees.credits.empty")}
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
          {page.items.map((c) => (
            <li key={c.id} className="space-y-2 p-3" data-testid="fee-credit">
              <p className="flex flex-wrap items-center gap-x-3">
                <span className="font-medium">
                  {c.payer ? (
                    <PersonName person={c.payer} protectedLabel={t("protected.tooltip")} />
                  ) : (
                    t("expenses.hiddenClaimant")
                  )}
                </span>
                <span className="tabular-nums" data-testid="fee-credit-left">
                  {money(locale, c.remainingMinor, c.currency)}
                </span>
              </p>
              <p className="text-sm text-muted">
                {t(enumKey("fees.credits.sources", c.source))} ·{" "}
                <a href={`${base}/invoices/${c.invoiceId}`} className="underline">
                  {t("fees.invoiceTitle", { number: c.invoiceNumber })}
                </a>{" "}
                · {formatDateTime(c.createdAt, { locale, timeZone, dateStyle: "medium" })}
              </p>
              {c.payerLeft ? (
                <p className="rounded bg-protected-soft px-2 py-1 text-sm">
                  {t("fees.credits.payerLeft")}
                </p>
              ) : null}
              {manage ? (
                <details>
                  <summary className="cursor-pointer text-sm underline">
                    {t("fees.credits.refundTitle")}
                  </summary>
                  <ActionForm
                    action="refund-fee-credit"
                    className="mt-2 flex flex-wrap items-end gap-3"
                    testId="fee-credit-refund-form"
                  >
                    <input type="hidden" name="clubId" value={club.id} />
                    <input type="hidden" name="creditId" value={c.id} />
                    <label className="space-y-1">
                      <span className="block text-sm">{t("fees.credits.refundedOn")}</span>
                      <input
                        type="date"
                        name="refundedOn"
                        defaultValue={today}
                        max={today}
                        required
                        className={inputClass}
                      />
                    </label>
                    <button type="submit" className={secondaryButtonClass}>
                      {t("fees.credits.refundSubmit")}
                    </button>
                  </ActionForm>
                </details>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {page.nextCursor ? (
        <a href={`${base}/credits?cursor=${page.nextCursor}`} className={secondaryButtonClass}>
          {t("payments.more")}
        </a>
      ) : null}
    </div>
  );
}
