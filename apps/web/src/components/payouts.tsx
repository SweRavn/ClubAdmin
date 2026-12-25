// SPDX-License-Identifier: AGPL-3.0-only
// Shared parts of the payout pages (P3.9): what the caller may do in the
// club, and what the treasurer should see before paying someone (no
// account, an account changed since the claim was approved, a mileage rate
// above the tax-free one).
import { enumKey } from "@laganda/i18n";
import type { PayoutNote } from "@laganda/shared";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { getMyClubs } from "../server/data.ts";

/** The club and what the caller may do with its payouts (the API decides in the end). */
export async function payoutAccess(clubId: string) {
  const mine = await getMyClubs();
  const found = mine.clubs.find((c) => c.club.id === clubId);
  if (!found) notFound();
  const permissions = found.permissions as readonly string[];
  return {
    club: found.club,
    read: permissions.includes("club.payout_batches.read"),
    pay: permissions.includes("club.expenses.pay"),
    expenses: permissions.includes("club.expenses.read"),
    accounting: permissions.includes("club.accounting.read"),
  };
}

export async function PayoutNotes({ notes }: { notes: readonly PayoutNote[] }) {
  if (notes.length === 0) return null;
  const t = await getTranslations();
  return (
    <ul className="space-y-1 text-sm" data-testid="payout-notes">
      {notes.map((n) => (
        <li key={n} className="rounded bg-protected-soft px-2 py-1" data-note={n}>
          {t(enumKey("payouts.notes", n))}
        </li>
      ))}
    </ul>
  );
}
