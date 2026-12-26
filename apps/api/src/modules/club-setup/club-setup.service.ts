// SPDX-License-Identifier: AGPL-3.0-only
// How far a new club has come in its guide (ADR 0087): shared by its
// administrators, so that the one who was invited goes on where the one who
// created the club stopped.

import { type Database, sql, type TenantContext, type Tx } from "@laganda/db";
import {
  CLUB_SETUP_STEPS,
  type ClubSetup,
  type UpdateClubSetupInput,
  UpdateClubSetupSchema,
} from "@laganda/shared";

import { parseInput } from "../../platform/domain/run.ts";

type Row = { state: Exclude<ClubSetup["state"], "none">; steps_done: string[] };

const toSetup = (row: Row | undefined): ClubSetup => ({
  state: row?.state ?? "none",
  // A step that a later version has taken away is left out.
  done: CLUB_SETUP_STEPS.filter((step) => row?.steps_done.includes(step)),
});

export class ClubSetupService {
  private readonly db: Database;

  constructor(db: Database) {
    this.db = db;
  }

  get(context: TenantContext): Promise<ClubSetup> {
    return this.db.withTenant(context, async (tx) => {
      const { rows } = await tx.execute<Row>(
        sql`SELECT state, steps_done FROM public.club_setups WHERE club_id = ${context.clubId}`,
      );
      return toSetup(rows[0]);
    });
  }

  /** The guide for a club that was just made; `tx` is a tenant transaction for it. */
  async openInTx(tx: Tx, clubId: string): Promise<void> {
    await tx.execute(
      sql`INSERT INTO public.club_setups (club_id) VALUES (${clubId}) ON CONFLICT (club_id) DO NOTHING`,
    );
  }

  /** Marks a step as done, or finishes, dismisses or reopens the guide. Repeating it changes nothing. */
  update(context: TenantContext, input: UpdateClubSetupInput): Promise<ClubSetup> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(UpdateClubSetupSchema, input);
      const step = data.done ?? null;
      const state = data.state ?? null;
      const { rows: before } = await tx.execute<Row>(sql`
        SELECT state, steps_done FROM public.club_setups
         WHERE club_id = ${context.clubId} FOR UPDATE`);
      const current = before[0];
      if (
        current &&
        (step === null || current.steps_done.includes(step)) &&
        (state === null || state === current.state)
      ) {
        return toSetup(current);
      }
      const { rows } = await tx.execute<Row>(sql`
        INSERT INTO public.club_setups AS s (club_id, state, steps_done)
        VALUES (${context.clubId}, coalesce(${state}::text, 'open'),
                array_remove(ARRAY[${step}::text], NULL))
        ON CONFLICT (club_id) DO UPDATE SET
          state = coalesce(${state}::text, s.state),
          steps_done = CASE
            WHEN ${step}::text IS NULL OR ${step}::text = ANY (s.steps_done) THEN s.steps_done
            ELSE array_append(s.steps_done, ${step}::text)
          END
        RETURNING state, steps_done`);
      return toSetup(rows[0]);
    });
  }
}
