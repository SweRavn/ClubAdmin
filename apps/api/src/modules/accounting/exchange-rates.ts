// SPDX-License-Identifier: AGPL-3.0-only
// Exchange rates for the books (P3.5 decision 5): the Riksbank's rate of a
// date, cached in public.exchange_rates (global, written by the system),
// and cross rates through SEK (EUR per NOK = SEK per NOK / SEK per EUR).
// Rates are decimal strings computed with integers, never floats. Fetching
// happens before the caller's transaction: one request per currency and
// date, then the cache answers.
import { type Database, sql, type Tx } from "@clubadmin/db";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { type RiksbankClient, RiksbankUnavailableError } from "./riksbank.ts";

const JOB = "accounting:exchange_rates";
const DECIMALS = 10;
const SCALE = 10n ** BigInt(DECIMALS);

/** A decimal string as an integer scaled by 10^10. */
export function scaled(value: string): bigint {
  const [whole = "0", fraction = ""] = value.split(".");
  return BigInt(whole) * SCALE + BigInt(fraction.padEnd(DECIMALS, "0").slice(0, DECIMALS));
}

/** An integer scaled by 10^10 as a decimal string without trailing zeros. */
export function unscaled(value: bigint): string {
  const whole = value / SCALE;
  const fraction = (value % SCALE).toString().padStart(DECIMALS, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

/** a / b, rounded half up, as a decimal string. */
export function divideRates(a: string, b: string): string {
  const x = scaled(a);
  const y = scaled(b);
  return unscaled((x * SCALE * 2n + y) / (y * 2n));
}

/** An amount in minor units converted at a rate, rounded half away from zero. */
export function convertMinor(amountMinor: number, rate: string): number {
  const product = BigInt(amountMinor) * scaled(rate);
  const half = SCALE / 2n;
  const rounded = product >= 0n ? (product + half) / SCALE : -((-product + half) / SCALE);
  return Number(rounded);
}

export interface ExchangeRate {
  from: string;
  to: string;
  date: string;
  /** Units of `to` per unit of `from`. */
  rate: string;
  /** The banking day of the rate (the latest one on or before the date). */
  observedOn: string;
  source: "riksbank";
}

interface Cached {
  sekPerUnit: string;
  observedOn: string;
}

async function cached(tx: Tx, currency: string, date: string): Promise<Cached | null> {
  const { rows } = await tx.execute<{ sek_per_unit: string; observed_on: Date | string }>(sql`
    SELECT sek_per_unit::text AS sek_per_unit, observed_on FROM public.exchange_rates
    WHERE currency = ${currency} AND rate_date = ${date}::date`);
  const row = rows[0];
  if (!row) return null;
  const observed = row.observed_on;
  return {
    sekPerUnit: row.sek_per_unit,
    observedOn:
      typeof observed === "string" ? observed.slice(0, 10) : observed.toISOString().slice(0, 10),
  };
}

export class ExchangeRatesService {
  private readonly db: Database;
  private readonly riksbank: RiksbankClient;

  constructor(db: Database, riksbank: RiksbankClient) {
    this.db = db;
    this.riksbank = riksbank;
  }

  /**
   * Units of `to` per unit of `from` on a date (the Riksbank's rate of the
   * latest banking day on or before it). Call outside a transaction.
   */
  async rate(from: string, to: string, date: string): Promise<ExchangeRate> {
    if (from === to) {
      return { from, to, date, rate: "1", observedOn: date, source: "riksbank" };
    }
    const a = await this.sekPerUnit(from, date);
    const b = await this.sekPerUnit(to, date);
    return {
      from,
      to,
      date,
      rate: divideRates(a.sekPerUnit, b.sekPerUnit),
      observedOn: a.observedOn < b.observedOn ? a.observedOn : b.observedOn,
      source: "riksbank",
    };
  }

  private async sekPerUnit(currency: string, date: string): Promise<Cached> {
    if (currency === "SEK") return { sekPerUnit: "1", observedOn: date };
    const hit = await this.db.withSystem(JOB, {}, (tx) => cached(tx, currency, date));
    if (hit) return hit;
    let observation;
    try {
      observation = await this.riksbank.latest(currency, date);
    } catch (error) {
      if (error instanceof RiksbankUnavailableError) {
        throw new DomainError("exchange_rate_unavailable");
      }
      throw error;
    }
    if (!observation) throw new DomainError("exchange_rate_missing");
    await this.db.withSystem(JOB, {}, (tx) =>
      tx.execute(sql`
        INSERT INTO public.exchange_rates (currency, rate_date, observed_on, sek_per_unit, source)
        VALUES (${currency}, ${date}::date, ${observation.observedOn}::date,
          ${observation.sekPerUnit}::numeric, 'riksbank')
        ON CONFLICT (currency, rate_date) DO NOTHING`),
    );
    return observation;
  }
}
