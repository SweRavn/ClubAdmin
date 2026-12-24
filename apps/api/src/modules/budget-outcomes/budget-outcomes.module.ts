// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { BudgetOutcomes } from "./budget-outcomes.ts";

/** Imports nothing: every module with money may register, without import cycles. */
@Module({ providers: [BudgetOutcomes], exports: [BudgetOutcomes] })
export class BudgetOutcomesModule {}
