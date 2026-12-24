// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import {
  AccountingModule,
  AccountingReportsService,
  AccountingService,
} from "../accounting/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { BudgetOutcomes, BudgetOutcomesModule } from "../budget-outcomes/index.ts";
import { DocumentsModule, DocumentsService } from "../documents/index.ts";
import { EntitlementsService } from "../entitlements/index.ts";
import { MeetingsModule, MeetingsService } from "../meetings/index.ts";
import { PeopleModule } from "../people/index.ts";
import { BudgetsController } from "./budgets.controller.ts";
import { BudgetsService } from "./budgets.service.ts";

@Module({
  imports: [
    AuthorizationModule,
    PeopleModule,
    AccountingModule,
    BudgetOutcomesModule,
    DocumentsModule,
    MeetingsModule,
  ],
  controllers: [BudgetsController],
  providers: [
    {
      provide: BudgetsService,
      inject: [
        DATABASE,
        AccountingService,
        AccountingReportsService,
        BudgetOutcomes,
        DocumentsService,
        MeetingsService,
        EntitlementsService,
      ],
      useFactory: (
        db: OptionalDatabase,
        accounting: AccountingService,
        reports: AccountingReportsService,
        outcomes: BudgetOutcomes,
        documents: DocumentsService,
        meetings: MeetingsService,
        entitlements: EntitlementsService,
      ) =>
        new BudgetsService(requireDatabase(db), {
          accounting,
          reports,
          outcomes,
          documents,
          meetings,
          entitlements,
        }),
    },
  ],
  exports: [BudgetsService],
})
export class BudgetsModule {}
