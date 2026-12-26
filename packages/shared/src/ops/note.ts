// SPDX-License-Identifier: AGPL-3.0-only
// Why an operator does something (P3.26, ADR 0084 decision 2): the internal
// reason and, for everything that touches a club, an explanation to the club.
import { z } from "../zod.ts";

/** Why an operator does something. For the other operators; the form asks for no names. */
export const OperatorReasonSchema = z.string().trim().min(5).max(1000);

/**
 * What the club's managers read about an operator's action on their club, in
 * the club's log (ADR 0084 decision 2). Never the internal reason: two fields,
 * both required, and the form says who reads which.
 */
export const OperatorExplanationSchema = z.string().trim().min(5).max(500);

/** Both, for every action that touches a club. */
export const operatorNoteFields = {
  reason: OperatorReasonSchema,
  explanation: OperatorExplanationSchema,
};
export interface OperatorNote {
  reason: string;
  explanation: string;
}
