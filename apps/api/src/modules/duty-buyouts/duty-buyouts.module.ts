// SPDX-License-Identifier: AGPL-3.0-only
// A module of its own: the duties module is below payments (activities
// show duties, events are paid), and this one uses both.
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { AccountingModule, AccountingService } from "../accounting/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { BudgetOutcomes, BudgetOutcomesModule } from "../budget-outcomes/index.ts";
import { CashDesksModule, CashDesksService } from "../cash-desks/index.ts";
import { ClubsModule, ClubsService } from "../clubs/index.ts";
import { DutiesModule, DutiesService } from "../duties/index.ts";
import { FeesModule, FeesService } from "../fees/index.ts";
import { PaymentsModule, PaymentsService } from "../payments/index.ts";
import { PeopleModule } from "../people/index.ts";
import { DutyBuyoutsController } from "./duty-buyouts.controller.ts";
import { BUYOUT_OUTCOMES } from "./duty-buyouts.outcomes.ts";
import { DutyBuyoutsService } from "./duty-buyouts.service.ts";

@Module({
  imports: [
    AuthorizationModule,
    PeopleModule,
    ClubsModule,
    DutiesModule,
    PaymentsModule,
    FeesModule,
    CashDesksModule,
    AccountingModule,
    BudgetOutcomesModule,
  ],
  controllers: [DutyBuyoutsController],
  providers: [
    {
      provide: DutyBuyoutsService,
      inject: [
        DATABASE,
        AccountingService,
        CashDesksService,
        ClubsService,
        DutiesService,
        FeesService,
        PaymentsService,
        BudgetOutcomes,
      ],
      useFactory: (
        db: OptionalDatabase,
        accounting: AccountingService,
        cashDesks: CashDesksService,
        clubs: ClubsService,
        duties: DutiesService,
        fees: FeesService,
        payments: PaymentsService,
        outcomes: BudgetOutcomes,
      ) => {
        const service = new DutyBuyoutsService(requireDatabase(db), {
          accounting,
          cashDesks,
          clubs,
          duties,
          fees,
          payments,
        });
        service.registerWithPayments();
        outcomes.register(BUYOUT_OUTCOMES);
        return service;
      },
    },
  ],
  exports: [DutyBuyoutsService],
})
export class DutyBuyoutsModule {}
