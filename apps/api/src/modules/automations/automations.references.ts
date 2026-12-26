// SPDX-License-Identifier: AGPL-3.0-only
// Person references of the automations' tables (P3.18), for merging duplicate people.
import type { PersonReference } from "../../platform/domain/person-references.ts";

export const AUTOMATION_PERSON_REFERENCES: readonly PersonReference[] = [
  { table: "public.automation_installations", column: "run_as_person_id", clubScoped: true },
  { table: "public.automation_runs", column: "subject_person_id", clubScoped: true },
  { table: "public.automation_runs", column: "confirmed_by_person_id", clubScoped: true },
  { table: "public.automation_messages", column: "about_person_id", clubScoped: true },
  { table: "public.applets", column: "created_by_person_id", clubScoped: false },
  { table: "public.applets", column: "import_reviewed_by_person_id", clubScoped: false },
  { table: "public.applet_versions", column: "created_by_person_id", clubScoped: false },
  { table: "public.applet_versions", column: "reviewed_by_person_id", clubScoped: false },
];
