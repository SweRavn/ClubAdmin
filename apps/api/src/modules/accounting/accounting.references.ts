// SPDX-License-Identifier: AGPL-3.0-only
// Person references of the books (P3.5), for merging duplicate people: the
// people columns of posted vouchers may move (the trigger allows it).
import type { PersonReference } from "../../platform/domain/person-references.ts";

export const ACCOUNTING_PERSON_REFERENCES: readonly PersonReference[] = [
  { table: "public.accounting_settings", column: "enabled_by_person_id", clubScoped: true },
  { table: "public.accounting_fiscal_years", column: "closed_by_person_id", clubScoped: true },
  { table: "public.accounting_vouchers", column: "counterpart_person_id", clubScoped: true },
  { table: "public.accounting_vouchers", column: "registered_by_person_id", clubScoped: true },
  { table: "public.accounting_vouchers", column: "posted_by_person_id", clubScoped: true },
  {
    table: "public.accounting_voucher_attachments",
    column: "added_by_person_id",
    clubScoped: true,
  },
  { table: "public.accounting_year_adoptions", column: "recorded_by_person_id", clubScoped: true },
  {
    table: "public.accounting_year_reopenings",
    column: "requested_by_person_id",
    clubScoped: true,
  },
  {
    table: "public.accounting_year_reopening_signatures",
    column: "signer_person_id",
    clubScoped: true,
  },
];
