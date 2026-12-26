// SPDX-License-Identifier: AGPL-3.0-only
// Person references of the operators' messages (P3.26 part C), for merging duplicate people.
import type { PersonReference } from "../../platform/domain/person-references.ts";

export const PLATFORM_MESSAGE_PERSON_REFERENCES: readonly PersonReference[] = [
  {
    table: "public.platform_message_receipts",
    column: "person_id",
    clubScoped: true,
    // Where both got it, the duplicate's stays behind.
    open: { where: "true", key: ["message_id"], end: null, restore: [] },
  },
];
