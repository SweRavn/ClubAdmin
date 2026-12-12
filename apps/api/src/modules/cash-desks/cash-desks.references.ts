// SPDX-License-Identifier: AGPL-3.0-only
// Person references of team cash desks (P3.8), for merging duplicate people:
// shares, entries and who did what move to the person kept. A share the
// kept person already has in the same contribution stays with the duplicate.
import type { PersonReference } from "../../platform/domain/person-references.ts";

export const CASH_DESK_PERSON_REFERENCES: readonly PersonReference[] = [
  { table: "public.cash_desks", column: "created_by_person_id", clubScoped: true },
  { table: "public.cash_desk_contributions", column: "created_by_person_id", clubScoped: true },
  { table: "public.cash_desk_contributions", column: "cancelled_by_person_id", clubScoped: true },
  {
    table: "public.cash_desk_contribution_shares",
    column: "person_id",
    clubScoped: true,
    open: { where: "true", key: ["contribution_id"], end: null, restore: [] },
  },
  {
    table: "public.cash_desk_contribution_shares",
    column: "cancelled_by_person_id",
    clubScoped: true,
  },
  { table: "public.cash_desk_entries", column: "person_id", clubScoped: true },
  { table: "public.cash_desk_entries", column: "recorded_by_person_id", clubScoped: true },
  { table: "public.cash_desk_entry_receipts", column: "added_by_person_id", clubScoped: true },
  { table: "public.cash_desk_transfers", column: "by_person_id", clubScoped: true },
  { table: "public.cash_desk_reconciliations", column: "by_person_id", clubScoped: true },
];
