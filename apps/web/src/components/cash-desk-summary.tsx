// SPDX-License-Identifier: AGPL-3.0-only
// The families' view of a team cash desk (P3.8, question 5): the balance
// and the period's totals per category, when the desk shares them; no
// names, no receipts, no per-person lines. Nothing at all otherwise.
import { getLocale, getTranslations } from "next-intl/server";

import { getCashDeskSummary } from "../server/data.ts";
import { amount, calendarDate, categoryName } from "./cash-desks.tsx";

export async function CashDeskSummary({ clubId, groupId }: { clubId: string; groupId: string }) {
  const summary = await getCashDeskSummary(clubId, groupId);
  if (!summary) return null;
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const m = (minor: number) => amount(locale, minor, summary.currency);
  const income = summary.totals.filter((x) => x.kind === "income");
  const costs = summary.totals.filter((x) => x.kind === "cost");
  return (
    <section
      aria-labelledby="cash-desk-summary"
      className="space-y-2 rounded-lg border border-border p-4"
      data-testid="cash-desk-summary"
    >
      <h2 id="cash-desk-summary" className="text-lg font-semibold">
        {t("cashDesks.groupTitle")}
      </h2>
      <p>
        {t("cashDesks.balance")}:{" "}
        <span className="font-semibold" data-testid="cash-desk-summary-balance">
          {m(summary.balanceMinor)}
        </span>
      </p>
      <p className="text-sm text-muted">
        {t("cashDesks.periodTitle", {
          from: calendarDate(locale, summary.period.from),
          to: calendarDate(locale, summary.period.to),
        })}
      </p>
      <div className="grid gap-4 text-sm sm:grid-cols-2">
        {(
          [
            ["income", income],
            ["costs", costs],
          ] as const
        ).map(([key, list]) => (
          <div key={key}>
            <h3 className="font-medium">{t(`cashDesks.${key}`)}</h3>
            {list.length === 0 ? (
              <p className="text-muted">{t("cashDesks.none")}</p>
            ) : (
              <ul>
                {list.map((x) => (
                  <li key={x.categoryId ?? "none"} className="flex justify-between gap-3">
                    <span>{categoryName(x.names, locale)}</span>
                    <span>{m(x.totalMinor)}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
