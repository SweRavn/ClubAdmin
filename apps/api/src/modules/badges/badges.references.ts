// SPDX-License-Identifier: AGPL-3.0-only
// Person references of this module's tables, for merging duplicate people.
import type { PersonReference } from "../../platform/domain/person-references.ts";

export const BADGES_PERSON_REFERENCES: readonly PersonReference[] = [
  {
    table: "public.badge_awards",
    column: "person_id",
    clubScoped: true,
    // A badge that both have stays with each: a person has it once.
    open: { where: "true", key: ["badge_id"], end: null, restore: [] },
  },
  { table: "public.badge_awards", column: "awarded_by_person_id", clubScoped: true },
];
