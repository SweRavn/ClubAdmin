// SPDX-License-Identifier: AGPL-3.0-only
// How payers' credits are spent on new invoices (P3.9, #31): the oldest
// credit first, on the invoices in their order, never more than an
// invoice's total. Pure, so a run (here, or in a job) previews and books
// the same deductions.

export interface CreditLeft {
  id: string;
  payerPersonId: string;
  remainingMinor: number;
}

export interface CreditUse {
  /** The invoice's place in the run. */
  index: number;
  creditId: string;
  amountMinor: number;
}

/** What each credit pays: `credits` oldest first, one or more uses per invoice. */
export function spendCredits(
  invoices: readonly { payerPersonId: string; totalMinor: number }[],
  credits: readonly CreditLeft[],
): CreditUse[] {
  const byPayer = new Map<string, { id: string; left: number }[]>();
  for (const c of credits) {
    const list = byPayer.get(c.payerPersonId) ?? [];
    list.push({ id: c.id, left: c.remainingMinor });
    byPayer.set(c.payerPersonId, list);
  }
  const uses: CreditUse[] = [];
  invoices.forEach((invoice, index) => {
    let due = invoice.totalMinor;
    for (const credit of byPayer.get(invoice.payerPersonId) ?? []) {
      const amountMinor = Math.min(due, credit.left);
      if (amountMinor <= 0) continue;
      credit.left -= amountMinor;
      due -= amountMinor;
      uses.push({ index, creditId: credit.id, amountMinor });
    }
  });
  return uses;
}

/** The deductions per invoice of the run (its place). */
export function creditPerInvoice(uses: readonly CreditUse[]): Map<number, number> {
  const sums = new Map<number, number>();
  for (const u of uses) sums.set(u.index, (sums.get(u.index) ?? 0) + u.amountMinor);
  return sums;
}
