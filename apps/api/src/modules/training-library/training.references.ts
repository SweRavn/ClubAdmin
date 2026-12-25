// SPDX-License-Identifier: AGPL-3.0-only
// Person references of this module's tables, for merging duplicate people.
import type { PersonReference } from "../../platform/domain/person-references.ts";

export const TRAINING_PERSON_REFERENCES: readonly PersonReference[] = [
  { table: "public.training_items", column: "created_by_person_id", clubScoped: true },
  { table: "public.training_item_versions", column: "created_by_person_id", clubScoped: true },
  { table: "public.training_pictures", column: "uploaded_by_person_id", clubScoped: true },
];
