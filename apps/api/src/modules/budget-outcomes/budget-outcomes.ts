// SPDX-License-Identifier: AGPL-3.0-only
// The outcome of a period without books (P3.10, ADR 0076 decision 6): each
// module with money registers the sources it reports, once, when it starts;
// the budgets module asks them all and puts each source in the one category
// that collects it. The contract that keeps every amount counted once:
// - A source has one provider (registering it twice throws), and an amount
//   belongs to one source: money that passes through two modules is
//   reported by the one whose record it ends in. An invoice paid through
//   Swish is a fee, not a payment; a contribution to a team cash desk is
//   the desk's entry.
// - Moving money between the club's own pockets (a transfer between desks,
//   an opening balance) is neither income nor cost and is never reported.
// - Amounts follow the source's direction: income received and cost spent
//   are positive; a refund, a credit note or a reversal is negative, in the
//   month it was made.
// - A row belongs to one group, the one whose money it is, never also to
//   its parents (the budget adds up the tree), or to none: the club itself.

import type { Tx } from "@laganda/db";
import type { BudgetMethod, BudgetSource } from "@laganda/shared";
import { Injectable } from "@nestjs/common";

export interface OutcomeQuery {
  /** Whole months: the first day of the first, the last day of the last. */
  from: string;
  to: string;
  /** Only these groups' rows; null: the whole club, rows without a group too. */
  groupIds: readonly string[] | null;
  /** Fees when paid (cash) or when invoiced (accrual). */
  method: BudgetMethod;
  /** Rows in other currencies are left out. */
  currency: string;
  /** The club's, for the months of points in time. */
  timeZone: string;
}

export interface OutcomeRow {
  source: BudgetSource;
  groupId: string | null;
  /** The first day of the month. */
  month: string;
  amountMinor: number;
}

export interface OutcomeProvider {
  sources: readonly BudgetSource[];
  /** At most one row per (source, group, month), in the caller's tenant transaction. */
  outcome(tx: Tx, query: OutcomeQuery): Promise<OutcomeRow[]>;
}

@Injectable()
export class BudgetOutcomes {
  private readonly providers: OutcomeProvider[] = [];
  private readonly taken = new Set<BudgetSource>();

  register(provider: OutcomeProvider): void {
    for (const source of provider.sources) {
      if (this.taken.has(source)) throw new Error(`budget outcome ${source} is already registered`);
      this.taken.add(source);
    }
    this.providers.push(provider);
  }

  /** Whether any module reports the source (none yet: the outcome is unknown, not zero). */
  knows(source: BudgetSource): boolean {
    return this.taken.has(source);
  }

  async outcome(tx: Tx, query: OutcomeQuery): Promise<OutcomeRow[]> {
    if (query.groupIds?.length === 0) return [];
    const rows: OutcomeRow[] = [];
    // One connection: one after the other.
    for (const provider of this.providers) {
      for (const row of await provider.outcome(tx, query)) {
        if (!provider.sources.includes(row.source)) {
          throw new Error(`budget outcome ${row.source} is reported by another module`);
        }
        rows.push(row);
      }
    }
    return rows;
  }
}
