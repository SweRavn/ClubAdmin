// SPDX-License-Identifier: AGPL-3.0-only
import { inAppSignatureProvider } from "@laganda/server-kit/signatures";
import { Module } from "@nestjs/common";

import { API_CONFIG, type ApiConfig } from "../../config.ts";
import { DATABASE, type OptionalDatabase, requireDatabase } from "../../platform/infra/database.ts";
import { AuthorizationModule } from "../authorization/index.ts";
import { MeetingsModule, MeetingsService } from "../meetings/index.ts";
import { PeopleModule } from "../people/index.ts";
import { AccountingController } from "./accounting.controller.ts";
import { AccountingService } from "./accounting.service.ts";
import { ExchangeRatesController } from "./exchange-rates.controller.ts";
import { ExchangeRatesService } from "./exchange-rates.ts";
import { AccountingReportsController } from "./reports.controller.ts";
import { AccountingReportsService } from "./reports.service.ts";
import { RiksbankClient } from "./riksbank.ts";
import { SieController } from "./sie.controller.ts";
import { SieService } from "./sie.service.ts";
import { YearAdoptionController } from "./year-adoption.controller.ts";
import { YearAdoptionService } from "./year-adoption.service.ts";

@Module({
  imports: [AuthorizationModule, PeopleModule, MeetingsModule],
  controllers: [
    AccountingController,
    AccountingReportsController,
    ExchangeRatesController,
    SieController,
    YearAdoptionController,
  ],
  providers: [
    {
      provide: ExchangeRatesService,
      inject: [DATABASE, API_CONFIG],
      useFactory: (db: OptionalDatabase, config: ApiConfig) =>
        new ExchangeRatesService(
          requireDatabase(db),
          new RiksbankClient({ baseUrl: config.RIKSBANK_API_URL, apiKey: config.RIKSBANK_API_KEY }),
        ),
    },
    {
      provide: AccountingService,
      inject: [DATABASE, ExchangeRatesService],
      useFactory: (db: OptionalDatabase, rates: ExchangeRatesService) =>
        new AccountingService(requireDatabase(db), { rates }),
    },
    {
      provide: SieService,
      inject: [DATABASE],
      useFactory: (db: OptionalDatabase) => new SieService(requireDatabase(db)),
    },
    {
      provide: YearAdoptionService,
      inject: [DATABASE, AccountingService, MeetingsService],
      useFactory: (
        db: OptionalDatabase,
        accounting: AccountingService,
        meetings: MeetingsService,
      ) =>
        new YearAdoptionService(requireDatabase(db), {
          accounting,
          meetings,
          signer: inAppSignatureProvider(),
        }),
    },
    {
      provide: AccountingReportsService,
      inject: [DATABASE],
      useFactory: (db: OptionalDatabase) => new AccountingReportsService(requireDatabase(db)),
    },
  ],
  exports: [AccountingService, AccountingReportsService, ExchangeRatesService],
})
export class AccountingModule {}
