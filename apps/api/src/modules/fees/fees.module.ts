// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { AccountingModule, AccountingService } from "../accounting/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { PaymentsModule, PaymentsService } from "../payments/index.ts";
import { PeopleModule } from "../people/index.ts";
import { FeesController } from "./fees.controller.ts";
import { FeesService } from "./fees.service.ts";

@Module({
  imports: [AuthorizationModule, PeopleModule, AccountingModule, PaymentsModule],
  controllers: [FeesController],
  providers: [
    {
      provide: FeesService,
      inject: [DATABASE, AccountingService, PaymentsService],
      useFactory: (
        db: OptionalDatabase,
        accounting: AccountingService,
        payments: PaymentsService,
      ) => {
        const fees = new FeesService(requireDatabase(db), { accounting, payments });
        // Invoices are paid through payment requests (purpose `invoice`).
        fees.registerWithPayments();
        return fees;
      },
    },
  ],
  exports: [FeesService],
})
export class FeesModule {}
