// SPDX-License-Identifier: AGPL-3.0-only
// Person references of the right to the test server (S.4), for merging duplicate people.
import type { PersonReference } from "../../platform/domain/person-references.ts";

export const TEST_SERVER_PERSON_REFERENCES: readonly PersonReference[] = [
  {
    table: "public.test_server_users",
    column: "person_id",
    clubScoped: false,
    open: {
      where: "{a}.valid_to IS NULL",
      key: [],
      end: { valid_to: "now()" },
      restore: ["valid_to"],
    },
  },
];
