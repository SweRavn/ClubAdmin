// SPDX-License-Identifier: AGPL-3.0-only
// Person references of this module's tables, for merging duplicate people.
import type { PersonReference } from "../../platform/domain/person-references.ts";

export const SIZES_PERSON_REFERENCES: readonly PersonReference[] = [
  { table: "public.person_clothing_sizes", column: "person_id", clubScoped: false },
  { table: "public.person_clothing_sizes", column: "confirmed_by_person_id", clubScoped: false },
];
