// SPDX-License-Identifier: AGPL-3.0-only
// Team cash desks (P3.8): a participant who leaves the group (or the club)
// before paying a contribution has their open share cancelled. The outbox
// handler enqueues `cash_desks:left` for the API process (ADR 0033), which
// cancels the payment requests through the payments service, only when the
// person has an open share in the club (the shares' person index).

import { type OutboxHandler, sql } from "@clubadmin/db";
import { DOMAIN_EVENTS } from "@clubadmin/shared";

import { useClub } from "../notifications/recipients.ts";

const JOB = "cash_desks:left";

export function cashDesksHandler(): OutboxHandler {
  return {
    name: "cash-desks",
    types: ["membership.changed", "membership.left"],
    async handle(event, tx) {
      const { clubId, personId } = DOMAIN_EVENTS[
        event.type as "membership.changed" | "membership.left"
      ].parse(event.payload);
      await useClub(tx, clubId);
      const { rows } = await tx.execute<{ open: boolean }>(sql`
        SELECT EXISTS (
          SELECT 1 FROM public.cash_desk_contribution_shares
          WHERE person_id = ${personId}::uuid AND status = 'open') AS open`);
      if (!rows[0]?.open) return;
      await tx.execute(sql`
        SELECT graphile_worker.add_job(${JOB}, ${JSON.stringify({ clubId, personId })}::json,
          job_key := ${`${JOB}:${clubId}:${personId}`}, max_attempts := 10)`);
    },
  };
}
