// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { OBJECT_STORAGE, type OptionalObjectStorage } from "../../platform/infra/object-storage.ts";
import { AccountingModule, AccountingService } from "../accounting/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { BudgetOutcomes, BudgetOutcomesModule } from "../budget-outcomes/index.ts";
import { PaymentsModule, PaymentsService } from "../payments/index.ts";
import { PeopleModule } from "../people/index.ts";
import { OUTSTANDING_OBLIGATIONS, type OutstandingObligationsProvider } from "../privacy/index.ts";
import { FeeRunsService } from "./fee-runs.service.ts";
import { FeesController } from "./fees.controller.ts";
import { FEE_OBLIGATIONS } from "./fees.obligations.ts";
import { FEE_OUTCOMES } from "./fees.outcomes.ts";
import { FeesService } from "./fees.service.ts";

@Module({
  imports: [
    AuthorizationModule,
    PeopleModule,
    AccountingModule,
    PaymentsModule,
    BudgetOutcomesModule,
  ],
  controllers: [FeesController],
  providers: [
    {
      provide: FeesService,
      inject: [
        DATABASE,
        AccountingService,
        PaymentsService,
        OBJECT_STORAGE,
        OUTSTANDING_OBLIGATIONS,
        BudgetOutcomes,
      ],
      useFactory: (
        db: OptionalDatabase,
        accounting: AccountingService,
        payments: PaymentsService,
        storage: OptionalObjectStorage,
        obligations: OutstandingObligationsProvider[],
        outcomes: BudgetOutcomes,
      ) => {
        const fees = new FeesService(requireDatabase(db), { accounting, payments, storage });
        // Invoices are paid through payment requests (purpose `invoice`).
        fees.registerWithPayments();
        // An open invoice is money owed: it blocks leaving and erasure (ADR 0041).
        if (!obligations.includes(FEE_OBLIGATIONS)) obligations.push(FEE_OBLIGATIONS);
        outcomes.register(FEE_OUTCOMES);
        return fees;
      },
    },
    {
      provide: FeeRunsService,
      inject: [DATABASE, FeesService],
      useFactory: (db: OptionalDatabase, fees: FeesService) =>
        new FeeRunsService(requireDatabase(db), fees),
    },
  ],
  exports: [FeesService, FeeRunsService],
})
export class FeesModule {}
