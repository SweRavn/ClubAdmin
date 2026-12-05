// SPDX-License-Identifier: AGPL-3.0-only
// Person references of payments (P3.6), for merging duplicate people: a
// request, an attempt or a refund moves to the person kept.
import type { PersonReference } from "../../platform/domain/person-references.ts";

export const PAYMENT_PERSON_REFERENCES: readonly PersonReference[] = [
  { table: "public.payment_requests", column: "person_id", clubScoped: true },
  { table: "public.payment_requests", column: "payer_person_id", clubScoped: true },
  { table: "public.payments", column: "started_by_person_id", clubScoped: true },
  { table: "public.payments", column: "paid_by_person_id", clubScoped: true },
  { table: "public.payment_refunds", column: "by_person_id", clubScoped: true },
];
