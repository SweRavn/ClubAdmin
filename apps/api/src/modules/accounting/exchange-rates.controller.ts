// SPDX-License-Identifier: AGPL-3.0-only
// Exchange rates for anyone signed in (P3.5 decision 5): the Riksbank's rate
// of a date, the web form's suggestion for a line in another currency.
import {
  type ExchangeRate,
  type ExchangeRateQuery,
  ExchangeRateQuerySchema,
  ExchangeRateSchema,
} from "@clubadmin/shared";
import { Controller, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import { ExchangeRatesService } from "./exchange-rates.ts";

@Controller()
export class ExchangeRatesController {
  private readonly rates: ExchangeRatesService;

  constructor(rates: ExchangeRatesService) {
    this.rates = rates;
  }

  @Endpoint({
    method: "GET",
    path: "exchange-rates",
    summary: "The Riksbank's exchange rate of a date (cross rates through SEK)",
    tags: ["accounting"],
    access: { authenticated: true },
    request: { query: ExchangeRateQuerySchema },
    response: ExchangeRateSchema,
  })
  async rate(@Query() query: ExchangeRateQuery): Promise<ExchangeRate> {
    return this.rates.rate(query.currency, query.in, query.date);
  }
}
