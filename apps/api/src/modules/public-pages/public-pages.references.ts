// SPDX-License-Identifier: AGPL-3.0-only
// Person references of this module's tables, for merging duplicate people.
import type { PersonReference } from "../../platform/domain/person-references.ts";

export const PUBLIC_PAGES_PERSON_REFERENCES: readonly PersonReference[] = [
  { table: "public.club_public_sites", column: "turned_on_by_person_id", clubScoped: true },
  { table: "public.public_marks", column: "marked_by_person_id", clubScoped: true },
  { table: "public.public_pictures", column: "uploaded_by_person_id", clubScoped: true },
];
