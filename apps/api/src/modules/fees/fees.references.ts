// SPDX-License-Identifier: AGPL-3.0-only
// Person references of member fees (P3.7), for merging duplicate people: a
// plan's exemption, the chosen payer, invoices, lines and payments move to
// the person kept. Rows the kept person already has (one payer per person,
// one exemption per plan and period, one line per plan and period) stay
// with the duplicate.
import type { PersonReference } from "../../platform/domain/person-references.ts";

export const FEES_PERSON_REFERENCES: readonly PersonReference[] = [
  {
    table: "public.fee_exemptions",
    column: "person_id",
    clubScoped: true,
    open: { where: "true", key: ["plan_id", "period_start"], end: null, restore: [] },
  },
  { table: "public.fee_exemptions", column: "by_person_id", clubScoped: true },
  {
    table: "public.fee_payers",
    column: "person_id",
    clubScoped: true,
    open: { where: "true", key: ["club_id"], end: null, restore: [] },
  },
  { table: "public.fee_payers", column: "payer_person_id", clubScoped: true },
  { table: "public.fee_payers", column: "chosen_by_person_id", clubScoped: true },
  { table: "public.fee_invoice_runs", column: "by_person_id", clubScoped: true },
  { table: "public.fee_run_drafts", column: "payer_person_id", clubScoped: true },
  { table: "public.fee_invoices", column: "payer_person_id", clubScoped: true },
  {
    table: "public.fee_invoice_lines",
    column: "person_id",
    clubScoped: true,
    open: {
      where: "{a}.credits_line_id IS NULL AND {a}.credited_minor < {a}.amount_minor",
      key: ["plan_id", "period_start", "period_end"],
      end: null,
      restore: [],
    },
  },
  { table: "public.fee_invoice_payments", column: "by_person_id", clubScoped: true },
  { table: "public.fee_payer_credits", column: "payer_person_id", clubScoped: true },
  { table: "public.fee_payer_credits", column: "by_person_id", clubScoped: true },
  { table: "public.fee_invoice_reminders", column: "by_person_id", clubScoped: true },
];
