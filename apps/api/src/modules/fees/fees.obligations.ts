// SPDX-License-Identifier: AGPL-3.0-only
// Open member fee invoices as money owed to the club (P3.7, ADR 0041): a
// payer cannot leave the club or delete the account while an invoice they
// pay is neither paid nor credited. A count and whom to ask, never amounts
// (app.open_fee_invoice_count, migration 0074).
import { sql, type Tx } from "@clubadmin/db";

import type { OutstandingObligationsProvider } from "../privacy/index.ts";

export const FEE_OBLIGATIONS: OutstandingObligationsProvider = {
  async forPerson(tx: Tx, clubId: string, personId: string) {
    const { rows } = await tx.execute<{ n: number }>(sql`
      SELECT app.open_fee_invoice_count(${clubId}::uuid, ${personId}::uuid) AS n`);
    const count = rows[0]?.n ?? 0;
    // eslint-disable-next-line clubadmin/no-role-names -- a label ("ask the treasurer"), not a decision
    return count > 0 ? { count, contactRole: "treasurer" } : null;
  },
};
