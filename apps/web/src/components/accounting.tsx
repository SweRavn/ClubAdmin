// SPDX-License-Identifier: AGPL-3.0-only
// Shared parts of the bookkeeping pages (P3.5): amounts in minor units
// formatted in the page's language, the section's tabs and the year's
// status.
import { enumKey } from "@clubadmin/i18n";
import type { FiscalYear } from "@clubadmin/shared";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { getMyClubs } from "../server/data.ts";

/** An amount in minor units (two decimals) in the book currency. */
export function formatMinor(minor: number, currency: string, locale: string): string {
  return new Intl.NumberFormat(locale, {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(minor / 100);
}

/** An amount for an input field ("1234,50" in Swedish), empty for zero. */
export function amountInput(minor: number, locale: string): string {
  if (!minor) return "";
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
    useGrouping: false,
  }).format(minor / 100);
}

/** A date (YYYY-MM-DD) as written in the page's language. */
export function formatDay(day: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
    new Date(`${day}T12:00:00Z`),
  );
}

export function yearLabel(year: Pick<FiscalYear, "startsOn" | "endsOn">): string {
  const [from, to] = [year.startsOn.slice(0, 4), year.endsOn.slice(0, 4)];
  return from === to ? from : `${from}/${to}`;
}

/** The year the pages open by default: the latest open year, else the latest. */
export function defaultYear<Y extends Pick<FiscalYear, "status" | "startsOn">>(
  years: readonly Y[],
): Y | null {
  const sorted = [...years].sort((a, b) => b.startsOn.localeCompare(a.startsOn));
  return sorted.find((y) => y.status === "open") ?? sorted[0] ?? null;
}

const TABS = ["overview", "vouchers", "reports"] as const;

export async function AccountingTabs({
  clubId,
  current,
}: {
  clubId: string;
  current: (typeof TABS)[number];
}) {
  const t = await getTranslations();
  const href = (tab: (typeof TABS)[number]) =>
    `/clubs/${clubId}/accounting${tab === "overview" ? "" : `/${tab}`}`;
  return (
    <nav aria-label={t("accounting.title")} className="flex flex-wrap gap-4 border-b border-border">
      {TABS.map((tab) => (
        <a
          key={tab}
          href={href(tab)}
          aria-current={tab === current ? "page" : undefined}
          className={
            tab === current
              ? "border-b-2 border-accent pb-2 font-medium"
              : "pb-2 text-muted hover:text-fg"
          }
        >
          {t(enumKey("accounting.tabs", tab))}
        </a>
      ))}
    </nav>
  );
}

export async function YearStatus({ year }: { year: FiscalYear }) {
  const t = await getTranslations();
  return (
    <span className="rounded-full bg-surface px-2 py-0.5 text-sm" data-testid="year-status">
      {t(enumKey("accounting.yearStatuses", year.status))}
    </span>
  );
}

/** The permissions of the bookkeeping pages (a signer only signs reopenings). */
export async function accountingAccess(clubId: string) {
  const mine = await getMyClubs();
  const permissions = mine.clubs.find((c) => c.club.id === clubId)?.permissions ?? [];
  const read = permissions.includes("club.accounting.read");
  const sign = permissions.includes("club.accounting.sign_reopening");
  if (!read && !sign) forbidden();
  return {
    read,
    sign,
    manage: permissions.includes("club.accounting.manage"),
    close: permissions.includes("club.accounting.close"),
  };
}
