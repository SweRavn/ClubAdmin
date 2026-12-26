// SPDX-License-Identifier: AGPL-3.0-only
// What a platform operator did and why (P3.26, ADR 0084 decision 2): in the
// same transaction as the change and its audit event. The reason is for the
// operators; what the club's managers read is the explanation, on the audit
// events of the transaction. IDs only, besides the two typed texts.

import type { AuditAction, OperatorNote } from "@laganda/shared";
import { sql } from "drizzle-orm";

import type { Tx } from "./database.ts";

export interface OperatorActionRecord {
  action: AuditAction;
  resourceType: string;
  resourceId?: string | null;
  /** For the operators only. Missing only from two endpoints older than the console. */
  reason: string | null | undefined;
  /** For the club's managers: everything that touches a club has one. */
  explanation?: string | undefined;
}

/**
 * First in the transaction of an action on a club: every audit event written
 * after it carries the explanation, which the club reads in its log.
 */
async function explain(tx: Tx, note: Pick<OperatorNote, "explanation">): Promise<void> {
  await tx.execute(sql`SELECT set_config('app.explanation', ${note.explanation}, true)`);
}

/** The club and the operator come from the transaction's context, as in audit.record. */
async function record(tx: Tx, entry: OperatorActionRecord): Promise<void> {
  await tx.execute(sql`
    INSERT INTO ops.operator_actions
      (operator_person_id, action, club_id, resource_type, resource_id, reason, explanation)
    VALUES (app.current_person_id(), ${entry.action}, app.current_club_id(),
      ${entry.resourceType}, ${entry.resourceId ?? null}, ${entry.reason ?? null}, ${entry.explanation ?? null})`);
}

export const operatorActions = { explain, record };
