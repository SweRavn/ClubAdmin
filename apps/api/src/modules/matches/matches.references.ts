// SPDX-License-Identifier: AGPL-3.0-only
// Person references of match documentation (P3.22), for merging duplicate
// people. The events name a row of match_people, never a person, so moving
// that row moves everything they say; two rows of a match may then be the
// same person. Minutes the kept person already has in the match stay as they
// are until the match's next event recomputes them.
import type { PersonReference } from "../../platform/domain/person-references.ts";

export const MATCH_PERSON_REFERENCES: readonly PersonReference[] = [
  { table: "public.match_people", column: "person_id", clubScoped: true },
  { table: "public.match_notes", column: "author_person_id", clubScoped: true },
  {
    table: "public.match_playing_times",
    column: "person_id",
    clubScoped: true,
    open: { where: "true", key: ["match_record_id"], end: null, restore: [] },
  },
];
