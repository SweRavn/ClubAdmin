// SPDX-License-Identifier: AGPL-3.0-only
// Club budgets (P3.10, ADR 0076): who adopts the budget by default, and the
// budget categories a club without books starts with. Each category says
// which of the modules' figures it collects (each source in one category
// only) and which accounts of the pack's chart it stands for once the club
// keeps books. The treasurer may rename, add and deactivate categories.

/** What the modules know of a period's income and costs (shared: BUDGET_SOURCES). */
export type BudgetCategorySource =
  | "fees_membership"
  | "fees_training"
  | "fees_other"
  | "event_fees"
  | "cash_desk_income"
  | "cash_desk_costs"
  | "claims"
  | "buyouts";

export interface BudgetCategoryDefault {
  /** Stable within the pack (the seeded row keeps it). */
  key: string;
  kind: "income" | "cost";
  names: { sv: string; en: string; nb: string };
  /** None: no module knows its outcome; followed in the books or by hand. */
  sources: readonly BudgetCategorySource[];
  accountNumbers: readonly string[];
}

export interface BudgetRules {
  /** The body that adopts a budget under the country's model statutes. */
  adoptingBody: "annual_meeting" | "extraordinary_meeting" | "board";
  categories: readonly BudgetCategoryDefault[];
}

type CategoryKey =
  | "income.membership"
  | "income.training"
  | "income.events"
  | "income.cash_desks"
  | "income.grants"
  | "income.sponsors"
  | "income.buyouts"
  | "income.other"
  | "cost.events"
  | "cost.cash_desks"
  | "cost.rent"
  | "cost.material"
  | "cost.claims"
  | "cost.other";

const DEFAULTS: readonly Omit<BudgetCategoryDefault & { key: CategoryKey }, "accountNumbers">[] = [
  {
    key: "income.membership",
    kind: "income",
    names: { sv: "Medlemsavgifter", en: "Membership fees", nb: "Medlemskontingent" },
    sources: ["fees_membership"],
  },
  {
    key: "income.training",
    kind: "income",
    names: { sv: "Träningsavgifter", en: "Training fees", nb: "Treningsavgifter" },
    sources: ["fees_training"],
  },
  {
    key: "income.events",
    kind: "income",
    names: { sv: "Cuper och arrangemang", en: "Cups and events", nb: "Cuper og arrangementer" },
    sources: ["event_fees"],
  },
  {
    key: "income.cash_desks",
    kind: "income",
    names: { sv: "Lagkassornas intäkter", en: "Team funds, income", nb: "Lagkassenes inntekter" },
    sources: ["cash_desk_income"],
  },
  {
    key: "income.grants",
    kind: "income",
    names: { sv: "Bidrag", en: "Grants", nb: "Tilskudd" },
    sources: [],
  },
  {
    key: "income.sponsors",
    kind: "income",
    names: { sv: "Sponsring", en: "Sponsorship", nb: "Sponsing" },
    sources: [],
  },
  {
    key: "income.buyouts",
    kind: "income",
    names: { sv: "Friköp av arbetspass", en: "Shifts bought out", nb: "Frikjøp av vakter" },
    sources: ["buyouts"],
  },
  {
    key: "income.other",
    kind: "income",
    names: { sv: "Övriga intäkter", en: "Other income", nb: "Andre inntekter" },
    sources: ["fees_other"],
  },
  {
    key: "cost.events",
    kind: "cost",
    names: { sv: "Cuper och arrangemang", en: "Cups and events", nb: "Cuper og arrangementer" },
    sources: [],
  },
  {
    key: "cost.cash_desks",
    kind: "cost",
    names: { sv: "Lagkassornas utgifter", en: "Team funds, costs", nb: "Lagkassenes utgifter" },
    sources: ["cash_desk_costs"],
  },
  {
    key: "cost.rent",
    kind: "cost",
    names: { sv: "Hallhyror", en: "Hall rent", nb: "Halleie" },
    sources: [],
  },
  {
    key: "cost.material",
    kind: "cost",
    names: { sv: "Material", en: "Equipment", nb: "Utstyr" },
    sources: [],
  },
  {
    key: "cost.claims",
    kind: "cost",
    names: { sv: "Utlägg och resor", en: "Expenses and travel", nb: "Utlegg og reiser" },
    sources: ["claims"],
  },
  {
    key: "cost.other",
    kind: "cost",
    names: { sv: "Övriga kostnader", en: "Other costs", nb: "Andre kostnader" },
    sources: [],
  },
];

/** The categories shared by the packs, with the accounts of the pack's chart. */
export function budgetCategories(
  accounts: Partial<Record<CategoryKey, readonly string[]>>,
): BudgetCategoryDefault[] {
  return DEFAULTS.map((c) => ({ ...c, accountNumbers: accounts[c.key] ?? [] }));
}
