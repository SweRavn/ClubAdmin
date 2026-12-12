// SPDX-License-Identifier: AGPL-3.0-only
// Person references of the watches' tables (P3.19), for merging duplicate people.
import type { PersonReference } from "../../platform/domain/person-references.ts";

export const WATCH_PERSON_REFERENCES: readonly PersonReference[] = [
  { table: "public.club_watch_subscriptions", column: "created_by_person_id", clubScoped: true },
  { table: "public.club_watch_item_states", column: "read_by_person_id", clubScoped: true },
  { table: "public.club_watch_item_states", column: "handled_by_person_id", clubScoped: true },
];
