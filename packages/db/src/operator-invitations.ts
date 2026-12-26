// SPDX-License-Identifier: AGPL-3.0-only
// An operator's invitation to become manager of a club that still has one
// waits (P3.26, ADR 0084): an operator must not be able to open a club's
// members to an address of their choice before the club has had time to say
// no. The API (accepting, looking up) and the worker (the emails) ask here.

import { OPERATOR_INVITATION_WAIT_DAYS } from "@laganda/shared";
import { sql } from "drizzle-orm";

import type { Tx } from "./database.ts";

export interface OperatorInvitationWait {
  /** The first day it can be accepted, in the club's time zone (YYYY-MM-DD). */
  from: string;
  /** That day has come. */
  open: boolean;
}

/**
 * Null when nothing waits: not an operator's invitation, or nobody
 * administers the club now. Counted in whole days of the club, so the first
 * day comes when at least OPERATOR_INVITATION_WAIT_DAYS have passed. Run it in
 * the club's transaction (club_role_assignments_role_idx).
 */
export async function operatorInvitationWait(
  tx: Tx,
  invitationId: string,
): Promise<OperatorInvitationWait | null> {
  const { rows } = await tx.execute<{ from: string; open: boolean }>(sql`
    SELECT w.day::text AS "from", (now() AT TIME ZONE c.time_zone)::date >= w.day AS open
    FROM public.invitations i
    JOIN public.clubs c ON c.id = i.club_id
    CROSS JOIN LATERAL (SELECT (i.created_at AT TIME ZONE c.time_zone)::date
      + ${OPERATOR_INVITATION_WAIT_DAYS + 1}::int AS day) w
    WHERE i.id = ${invitationId} AND i.by_operator AND EXISTS (
      SELECT 1 FROM public.club_role_assignments r
      JOIN public.role_permissions rp ON rp.club_id = r.club_id AND rp.role_id = r.role_id
      WHERE r.club_id = i.club_id AND r.valid_to IS NULL AND rp.permission = 'club.roles.manage')`);
  return rows[0] ?? null;
}
