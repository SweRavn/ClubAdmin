// SPDX-License-Identifier: AGPL-3.0-only
// Person references of the expense claims (P2.5 part B) and of paying them
// (P3.9), for merging duplicate people. Two accounts in one club: the kept
// person's stays (theirs is the one they know).
import type { PersonReference } from "../../platform/domain/person-references.ts";

export const EXPENSE_PERSON_REFERENCES: readonly PersonReference[] = [
  { table: "public.expense_claims", column: "claimant_person_id", clubScoped: true },
  { table: "public.expense_claims", column: "routed_to_person_id", clubScoped: true },
  { table: "public.expense_claims", column: "decided_by_person_id", clubScoped: true },
  { table: "public.expense_claims", column: "paid_by_person_id", clubScoped: true },
  {
    table: "public.expense_payout_accounts",
    column: "person_id",
    clubScoped: true,
    open: { where: "true", key: ["club_id"], end: null, restore: [] },
  },
  { table: "public.expense_payout_batches", column: "created_by_person_id", clubScoped: true },
  { table: "public.expense_payout_items", column: "person_id", clubScoped: true },
  { table: "public.expense_payout_items", column: "created_by_person_id", clubScoped: true },
];
