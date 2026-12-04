// SPDX-License-Identifier: AGPL-3.0-only
// The Riksbank's daily exchange rates (SWEA API, P3.5 decision 5): the SEK
// price of one unit of a currency on a banking day. One request per
// currency and date, outside any transaction, with a timeout. The optional
// key raises the API's limits; without it the API is open but slower to
// allow repeated calls.

/** An HTTP GET; replaced by recorded responses in tests (never the network). */
export type RiksbankSend = (
  url: string,
  headers: Record<string, string>,
) => Promise<{ status: number; body: string }>;

const TIMEOUT_MS = 5_000;
/** How far back to look for the latest banking day (holidays, long weekends). */
const LOOKBACK_DAYS = 10;

const fetchSend: RiksbankSend = async (url, headers) => {
  const response = await fetch(url, {
    headers,
    signal: AbortSignal.timeout(TIMEOUT_MS),
    redirect: "error",
  });
  return { status: response.status, body: response.status === 200 ? await response.text() : "" };
};

export interface Observation {
  /** The banking day the rate was observed (on or before the date asked for). */
  observedOn: string;
  /** SEK per unit, as a decimal string. */
  sekPerUnit: string;
}

export class RiksbankUnavailableError extends Error {
  constructor(status: number | string) {
    super(`Riksbank SWEA API: ${status}`);
    this.name = "RiksbankUnavailableError";
  }
}

const daysBefore = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);

export class RiksbankClient {
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly send: RiksbankSend;

  constructor(options: { baseUrl: string; apiKey?: string | undefined; send?: RiksbankSend }) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.apiKey = options.apiKey;
    this.send = options.send ?? fetchSend;
  }

  /** The series of SEK per unit of a currency (e.g. SEKEURPMI). */
  static seriesOf(currency: string): string {
    return `SEK${currency}PMI`;
  }

  /** The rate of the latest banking day on or before the date; null when the series has none. */
  async latest(currency: string, date: string): Promise<Observation | null> {
    if (!/^[A-Z]{3}$/.test(currency) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
    const url = `${this.baseUrl}/Observations/${RiksbankClient.seriesOf(currency)}/${daysBefore(date, LOOKBACK_DAYS)}/${date}`;
    let response: { status: number; body: string };
    try {
      response = await this.send(url, {
        accept: "application/json",
        ...(this.apiKey ? { "Ocp-Apim-Subscription-Key": this.apiKey } : {}),
      });
    } catch {
      throw new RiksbankUnavailableError("unreachable");
    }
    if (response.status === 204 || response.status === 404) return null;
    if (response.status !== 200) throw new RiksbankUnavailableError(response.status);
    let rows: unknown;
    try {
      rows = JSON.parse(response.body);
    } catch {
      throw new RiksbankUnavailableError("invalid response");
    }
    if (!Array.isArray(rows)) throw new RiksbankUnavailableError("invalid response");
    let best: Observation | null = null;
    for (const row of rows as { date?: unknown; value?: unknown }[]) {
      if (typeof row.date !== "string" || typeof row.value !== "number") continue;
      if (!(row.value > 0) || row.date > date) continue;
      if (!best || row.date > best.observedOn) {
        best = { observedOn: row.date.slice(0, 10), sekPerUnit: row.value.toFixed(10) };
      }
    }
    return best;
  }
}
