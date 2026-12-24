// SPDX-License-Identifier: AGPL-3.0-only
// Public interface of the budget outcomes (P3.10, ADR 0076): where the
// modules that know a period's income and costs register what they report.
export { BudgetOutcomesModule } from "./budget-outcomes.module.ts";
export {
  BudgetOutcomes,
  type OutcomeProvider,
  type OutcomeQuery,
  type OutcomeRow,
} from "./budget-outcomes.ts";
