// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { AccountingModule, AccountingService } from "../accounting/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { DocumentsModule, DocumentsService } from "../documents/index.ts";
import { FeesModule, FeesService } from "../fees/index.ts";
import { PaymentsModule, PaymentsService } from "../payments/index.ts";
import { PeopleModule } from "../people/index.ts";
import { CashDesksController } from "./cash-desks.controller.ts";
import { CashDesksService } from "./cash-desks.service.ts";

@Module({
  imports: [
    AuthorizationModule,
    PeopleModule,
    AccountingModule,
    PaymentsModule,
    DocumentsModule,
    FeesModule,
  ],
  controllers: [CashDesksController],
  providers: [
    {
      provide: CashDesksService,
      inject: [DATABASE, AccountingService, PaymentsService, DocumentsService, FeesService],
      useFactory: (
        db: OptionalDatabase,
        accounting: AccountingService,
        payments: PaymentsService,
        documents: DocumentsService,
        fees: FeesService,
      ) => {
        const desks = new CashDesksService(requireDatabase(db), {
          accounting,
          payments,
          documents,
          fees,
        });
        // Contributions are paid through payment requests (purpose `cash_desk_contribution`).
        desks.registerWithPayments();
        return desks;
      },
    },
  ],
  exports: [CashDesksService],
})
export class CashDesksModule {}
