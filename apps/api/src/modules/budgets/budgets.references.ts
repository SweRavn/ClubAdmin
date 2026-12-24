// SPDX-License-Identifier: AGPL-3.0-only
// Person references of club budgets (P3.10), for merging duplicate people:
// who did what moves to the person kept, also in adopted versions (the
// tables' triggers let these columns through).
import type { PersonReference } from "../../platform/domain/person-references.ts";

export const BUDGET_PERSON_REFERENCES: readonly PersonReference[] = [
  { table: "public.budgets", column: "created_by_person_id", clubScoped: true },
  { table: "public.budget_versions", column: "created_by_person_id", clubScoped: true },
  { table: "public.budget_versions", column: "proposed_by_person_id", clubScoped: true },
  { table: "public.budget_versions", column: "adoption_recorded_by_person_id", clubScoped: true },
  { table: "public.budget_lines", column: "edited_by_person_id", clubScoped: true },
  { table: "public.budget_papers", column: "requested_by_person_id", clubScoped: true },
];
