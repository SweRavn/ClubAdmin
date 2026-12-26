// SPDX-License-Identifier: AGPL-3.0-only
// Person references of the support cases (P3.26 part D), for merging
// duplicate people: the club's side. An operator has one login, and what
// they did stays with it.
import type { PersonReference } from "../../platform/domain/person-references.ts";

export const SUPPORT_PERSON_REFERENCES: readonly PersonReference[] = [
  { table: "public.support_cases", column: "created_by_person_id", clubScoped: true },
  { table: "public.support_case_messages", column: "author_person_id", clubScoped: true },
];
