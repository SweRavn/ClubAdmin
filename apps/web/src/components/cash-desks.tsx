// SPDX-License-Identifier: AGPL-3.0-only
// Team cash desks on the web (P3.8): who may read or manage the club's
// desks, a category's name in the reader's language, amounts and dates,
// an entry's kind and receipt state in words, and the treasurer's tabs.
// Entries never carry names; people only through PersonName (ADR 0022).
import { enumKey } from "@clubadmin/i18n";
import type { CashDeskCategory, CashDeskEntry } from "@clubadmin/shared";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { getMyClubs } from "../server/data.ts";
import { day, money } from "./billing.tsx";

type Names = { sv: string; en: string; nb: string };

/** The club and what the caller may do with its cash desks (the API decides in the end). */
export async function cashDeskAccess(clubId: string) {
  const mine = await getMyClubs();
  const found = mine.clubs.find((c) => c.club.id === clubId);
  if (!found) notFound();
  const permissions = found.permissions as readonly string[];
  const manage = permissions.includes("club.cash_desks.manage");
  return {
    club: found.club,
    read: manage || permissions.includes("club.cash_desks.read"),
    manage,
  };
}

/** A category's name in the reader's language. */
export function categoryName(names: Names | null, locale: string): string {
  if (!names) return "";
  return names[locale as keyof Names] ?? names.sv;
}

/** An amount in minor units, for the locale. */
export const amount = (locale: string, minor: number, currency: string) =>
  money(locale, minor, currency);

/** A calendar date (YYYY-MM-DD) for the locale. */
export const calendarDate = (locale: string, iso: string) => day(locale, iso, "UTC");

/** Kronor as typed in a form ("1 250,50" → the field's value "1250.50"). */
export const amountInput = (minor: number) => (minor / 100).toFixed(2);

/** The receipt column: attached, explained, not needed or missing. */
export async function ReceiptState({
  entry,
  clubId,
  back,
}: {
  entry: Pick<CashDeskEntry, "receiptStatus" | "receipts" | "deskId" | "id">;
  clubId: string;
  back: string;
}) {
  const t = await getTranslations();
  if (entry.receiptStatus === "attached") {
    return (
      <span className="space-x-2" data-testid="cash-entry-receipt" data-state="attached">
        {entry.receipts.map((r, i) => (
          <a
            key={r.documentId}
            href={`/clubs/${clubId}/cash-desks/${entry.deskId}/receipts/${r.documentId}?back=${encodeURIComponent(back)}`}
            className="text-accent underline"
            data-testid="cash-entry-receipt-link"
          >
            {r.ready
              ? t("cashDesks.receiptLink", { number: i + 1 })
              : t("cashDesks.receiptScanning")}
          </a>
        ))}
      </span>
    );
  }
  return (
    <span
      data-testid="cash-entry-receipt"
      data-state={entry.receiptStatus}
      className={entry.receiptStatus === "missing" ? "rounded bg-protected-soft px-1.5" : ""}
    >
      {t(enumKey("cashDesks.receiptStates", entry.receiptStatus))}
    </span>
  );
}

export async function CashDesksNav({
  clubId,
  current,
}: {
  clubId: string;
  current: "overview" | "categories";
}) {
  const t = await getTranslations();
  const tabs = [
    ["overview", `/clubs/${clubId}/cash-desks`],
    ["categories", `/clubs/${clubId}/cash-desks/categories`],
  ] as const;
  return (
    <nav className="flex flex-wrap gap-2 border-b border-border pb-2 text-sm">
      {tabs.map(([key, href]) => (
        <a
          key={key}
          href={href}
          aria-current={key === current ? "page" : undefined}
          className={
            key === current ? "rounded bg-accent-soft px-2 py-1 font-medium" : "px-2 py-1 underline"
          }
          data-testid={`cash-desks-tab-${key}`}
        >
          {t(`cashDesks.tabs.${key}`)}
        </a>
      ))}
    </nav>
  );
}

/** The active categories of a kind, in their order (for the keepers' choice). */
export function activeCategories(
  categories: readonly CashDeskCategory[],
  kind: "income" | "cost",
): CashDeskCategory[] {
  return categories
    .filter((c) => c.active && c.kind === kind)
    .sort((a, b) => a.sortOrder - b.sortOrder);
}
