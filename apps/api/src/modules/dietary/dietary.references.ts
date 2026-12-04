// SPDX-License-Identifier: AGPL-3.0-only
// Person references of this module's tables, for merging duplicate people
// (the seal names the row, not the person, so a moved row stays readable).
import type { PersonReference } from "../../platform/domain/person-references.ts";

export const DIETARY_PERSON_REFERENCES: readonly PersonReference[] = [
  { table: "public.person_dietary_needs", column: "person_id", clubScoped: false },
  { table: "public.person_dietary_needs", column: "consented_by_person_id", clubScoped: false },
];
