// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { convertMinor, divideRates, scaled, unscaled } from "./exchange-rates.ts";
import { RiksbankClient, type RiksbankSend, RiksbankUnavailableError } from "./riksbank.ts";

describe("rate arithmetic", () => {
  it("keeps ten decimals exactly", () => {
    expect(unscaled(scaled("11.0965"))).toBe("11.0965");
    expect(unscaled(scaled("1"))).toBe("1");
    expect(divideRates("1.0", "11.5")).toBe("0.0869565217");
    expect(divideRates("11.5", "0.95")).toBe("12.1052631579");
  });

  it("converts amounts rounding half away from zero", () => {
    expect(convertMinor(10_000, "0.0869565217")).toBe(870);
    expect(convertMinor(-10_000, "0.0869565217")).toBe(-870);
    expect(convertMinor(5, "0.5")).toBe(3);
    expect(convertMinor(-5, "0.5")).toBe(-3);
  });
});

describe("the Riksbank client", () => {
  const recorded = (status: number, body: unknown): RiksbankSend => {
    return () => Promise.resolve({ status, body: JSON.stringify(body) });
  };

  it("asks for the series over the days before and takes the latest banking day", async () => {
    let asked = "";
    let headers: Record<string, string> = {};
    const client = new RiksbankClient({
      baseUrl: "https://swea.example/v1/",
      apiKey: "key",
      send: (url, h) => {
        asked = url;
        headers = h;
        return Promise.resolve({
          status: 200,
          body: JSON.stringify([
            { date: "2026-01-02", value: 11.1 },
            { date: "2026-01-05", value: 11.2 },
          ]),
        });
      },
    });
    expect(await client.latest("EUR", "2026-01-06")).toEqual({
      observedOn: "2026-01-05",
      sekPerUnit: "11.2000000000",
    });
    expect(asked).toBe("https://swea.example/v1/Observations/SEKEURPMI/2025-12-27/2026-01-06");
    expect(headers["Ocp-Apim-Subscription-Key"]).toBe("key");
  });

  it("finds nothing in an empty range or an unknown series, and fails on errors", async () => {
    const base = { baseUrl: "https://swea.example/v1" };
    expect(
      await new RiksbankClient({ ...base, send: recorded(200, []) }).latest("EUR", "2026-01-06"),
    ).toBeNull();
    expect(
      await new RiksbankClient({ ...base, send: recorded(404, {}) }).latest("XXX", "2026-01-06"),
    ).toBeNull();
    await expect(
      new RiksbankClient({ ...base, send: recorded(429, {}) }).latest("EUR", "2026-01-06"),
    ).rejects.toBeInstanceOf(RiksbankUnavailableError);
    await expect(
      new RiksbankClient({ ...base, send: () => Promise.reject(new Error("timeout")) }).latest(
        "EUR",
        "2026-01-06",
      ),
    ).rejects.toBeInstanceOf(RiksbankUnavailableError);
  });
});
