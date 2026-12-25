// SPDX-License-Identifier: AGPL-3.0-only
import { Module } from "@nestjs/common";

import { FIELD_ENCRYPTION, type FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { AccountingModule, AccountingService } from "../accounting/index.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { BudgetOutcomes, BudgetOutcomesModule } from "../budget-outcomes/index.ts";
import { CarpoolsModule, CarpoolsService } from "../carpools/index.ts";
import { CashDesksModule, CashDesksService } from "../cash-desks/index.ts";
import { ClubsModule, ClubsService } from "../clubs/index.ts";
import { DocumentsModule, DocumentsService } from "../documents/index.ts";
import { EntitlementsService } from "../entitlements/index.ts";
import { FeesModule, FeesService } from "../fees/index.ts";
import { PeopleModule, PeopleService } from "../people/index.ts";
import {
  PLUGIN_REGISTRY,
  type PluginRegistry,
  PluginsModule,
  PluginsService,
} from "../plugins/index.ts";
import { ExpensesController } from "./expenses.controller.ts";
import { CLAIM_OUTCOMES } from "./expenses.outcomes.ts";
import { ExpensesService } from "./expenses.service.ts";
import { PayoutsController } from "./payouts.controller.ts";
import { PayoutsService } from "./payouts.service.ts";

@Module({
  imports: [
    AuthorizationModule,
    PeopleModule,
    ClubsModule,
    CarpoolsModule,
    CashDesksModule,
    DocumentsModule,
    AccountingModule,
    FeesModule,
    PluginsModule,
    BudgetOutcomesModule,
  ],
  controllers: [ExpensesController, PayoutsController],
  providers: [
    {
      provide: ExpensesService,
      inject: [
        DATABASE,
        CarpoolsService,
        ClubsService,
        EntitlementsService,
        CashDesksService,
        DocumentsService,
        AccountingService,
        BudgetOutcomes,
      ],
      useFactory: (
        db: OptionalDatabase,
        carpools: CarpoolsService,
        clubs: ClubsService,
        entitlements: EntitlementsService,
        cashDesks: CashDesksService,
        documents: DocumentsService,
        accounting: AccountingService,
        outcomes: BudgetOutcomes,
      ) => {
        outcomes.register(CLAIM_OUTCOMES);
        return new ExpensesService(requireDatabase(db), {
          carpools,
          clubs,
          entitlements,
          cashDesks,
          documents,
          accounting,
        });
      },
    },
    {
      provide: PayoutsService,
      inject: [
        DATABASE,
        AccountingService,
        CashDesksService,
        ClubsService,
        FeesService,
        PeopleService,
        PluginsService,
        PLUGIN_REGISTRY,
        FIELD_ENCRYPTION,
      ],
      useFactory: (
        db: OptionalDatabase,
        accounting: AccountingService,
        cashDesks: CashDesksService,
        clubs: ClubsService,
        fees: FeesService,
        people: PeopleService,
        plugins: PluginsService,
        registry: PluginRegistry,
        encryption: FieldEncryption,
      ) =>
        new PayoutsService(requireDatabase(db), {
          accounting,
          cashDesks,
          clubs,
          fees,
          people,
          plugins,
          registry,
          encryption,
        }),
    },
  ],
  exports: [ExpensesService, PayoutsService],
})
export class ExpensesModule {}
