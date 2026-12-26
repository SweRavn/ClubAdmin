// SPDX-License-Identifier: AGPL-3.0-only
// Suspensions that wait for an operator (P3.26, ADR 0084): clubs with two
// administrators or fewer, and never one the operator is part of. IDs and
// codes from the database function, never who it is about.
import { sql, type Tx } from "@laganda/db";
import type { OpsSuspensionList, SuspensionReason } from "@laganda/shared";

/** How many wait (the console's first page); 0 for operators without `clubs`. */
export const suspensionsToConfirm = sql`(SELECT count(*)::int FROM ops.suspensions_to_confirm())`;
export const suspensionsInClub = (clubId: string) =>
  sql`(SELECT count(*)::int FROM ops.suspensions_to_confirm() s WHERE s.club_id = ${clubId}::uuid)`;

export async function suspensionsForOperators(tx: Tx): Promise<OpsSuspensionList["items"]> {
  const { rows } = await tx.execute<{
    id: string;
    club_id: string;
    club_name: string;
    reason: SuspensionReason;
    demote: boolean;
    created_at: string;
    expires_at: string;
  }>(sql`SELECT * FROM ops.suspensions_to_confirm()`);
  return rows.map((r) => ({
    id: r.id,
    clubId: r.club_id,
    clubName: r.club_name,
    reason: r.reason,
    demote: r.demote,
    requestedAt: new Date(r.created_at).toISOString(),
    expiresAt: new Date(r.expires_at).toISOString(),
  }));
}
