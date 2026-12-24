// SPDX-License-Identifier: AGPL-3.0-only
// Person references of this module's tables, for merging duplicate people.
import type { PersonReference } from "../../platform/domain/person-references.ts";

export const BOOKINGS_PERSON_REFERENCES: readonly PersonReference[] = [
  { table: "public.booking_requests", column: "renter_person_id", clubScoped: true },
  { table: "public.booking_requests", column: "requested_by_person_id", clubScoped: true },
  { table: "public.booking_requests", column: "decided_by_person_id", clubScoped: true },
  { table: "public.bookings", column: "cancelled_by_person_id", clubScoped: true },
];
