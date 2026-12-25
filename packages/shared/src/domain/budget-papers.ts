// SPDX-License-Identifier: AGPL-3.0-only
// What a budget paper says (P3.10, ADR 0076): the API puts the figures
// together when the paper is asked for and keeps them; the worker only
// lays them out. Amounts and names of groups, accounts and categories,
// never people.
import { z } from "../zod.ts";
import { BUDGET_PAPER_KINDS } from "./budgets.ts";

/** Message keys under `budgetPapers`, a name in every language, or a name as it is. */
const LabelSchema = z.union([
  z.object({
    key: z.enum([
      "wholeClub",
      "clubItself",
      "income",
      "costs",
      "incomeTotal",
      "costsTotal",
      "result",
      "assets",
      "equityAndLiabilities",
      "resultForYear",
      "assetsTotal",
      "equityAndLiabilitiesTotal",
      "unassigned",
    ]),
  }),
  z.object({ names: z.object({ sv: z.string(), en: z.string(), nb: z.string() }) }),
  z.object({ text: z.string() }),
]);
export type BudgetPaperLabel = z.infer<typeof LabelSchema>;

export const BUDGET_PAPER_COLUMNS = [
  "budget",
  "outcome",
  "difference",
  "current",
  "previous",
  "opening",
  "closing",
] as const;

export const BudgetPaperContentSchema = z.object({
  kind: z.enum(BUDGET_PAPER_KINDS),
  /** The budget's name; none for the books' reports. */
  title: z.string().nullable(),
  versionNumber: z.number().int().nullable(),
  from: z.iso.date(),
  to: z.iso.date(),
  /** The outcome's last day, when it is not the period's. */
  through: z.iso.date().nullable(),
  currency: z.string(),
  columns: z.array(z.enum(BUDGET_PAPER_COLUMNS)).min(1).max(3),
  sections: z.array(
    z.object({
      heading: LabelSchema,
      rows: z.array(
        z.object({
          label: LabelSchema,
          style: z.enum(["heading", "row", "total"]),
          /** Per column; null: not known. */
          values: z.array(z.number().int().nullable()),
        }),
      ),
    }),
  ),
});
export type BudgetPaperContent = z.infer<typeof BudgetPaperContentSchema>;
