// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import {
  kindOfNumber,
  localName,
  retentionCutoff,
  retentionPurgeDate,
  sectionOf,
} from "./accounting.ts";
import { COUNTRY_PACKS } from "./index.ts";

describe.each(Object.values(COUNTRY_PACKS).map((p) => [p.code, p] as const))(
  "%s bookkeeping rules (P3.5)",
  (code, pack) => {
    const rules = pack.accounting;
    const country = code as "SE" | "NO";

    it("allows the pack's own currency and has series, VAT codes and a chart", () => {
      expect(rules.bookCurrencies[0]).toBe(pack.localeDefaults.currency);
      expect(rules.series.map((s) => s.code)).toContain("A");
      expect(new Set(rules.series.map((s) => s.code)).size).toBe(rules.series.length);
      expect(new Set(rules.vatCodes.map((v) => v.code)).size).toBe(rules.vatCodes.length);
      expect(rules.charts.length).toBeGreaterThan(0);
      expect(rules.retention.years).toBeGreaterThanOrEqual(5);
    });

    it("gives team cash desks categories whose accounts and roles are in every chart (P3.8)", () => {
      const desks = pack.cashDesks;
      expect(desks).toBeDefined();
      if (!desks) return;
      expect(rules.vatCodes.some((v) => v.code === desks.exemptVatCode)).toBe(true);
      expect(new Set(desks.categories.map((c) => c.key)).size).toBe(desks.categories.length);
      for (const kind of ["income", "cost"] as const) {
        expect(desks.categories.filter((c) => c.kind === kind).length).toBe(
          kind === "income" ? 6 : 5,
        );
      }
      for (const chart of rules.charts) {
        const numbers = new Set(chart.accounts.map((a) => a.number));
        for (const c of desks.categories) {
          expect(chart.postingRoles[c.role], c.key).toBeTruthy();
          if (c.accountNumber) expect(numbers.has(c.accountNumber), c.key).toBe(true);
          expect(c.names.sv && c.names.en && c.names.nb, c.key).toBeTruthy();
        }
      }
    });

    it("gives budgets categories that take each account and each source once (P3.10)", () => {
      const { categories } = pack.budgets;
      expect(new Set(categories.map((c) => c.key)).size).toBe(categories.length);
      const sources = categories.flatMap((c) => c.sources);
      expect(new Set(sources).size).toBe(sources.length);
      const accounts = categories.flatMap((c) => c.accountNumbers);
      expect(new Set(accounts).size).toBe(accounts.length);
      for (const chart of rules.charts) {
        // Every income and cost account but the closing's own is in a category of its kind.
        for (const a of chart.accounts.filter((x) => x.kind === "income" || x.kind === "expense")) {
          if (a.number === chart.postingRoles.result_transfer) continue;
          const category = categories.find((c) => c.accountNumbers.includes(a.number));
          expect(category?.kind, a.number).toBe(a.kind === "income" ? "income" : "cost");
        }
      }
    });

    it("reports every VAT code in a box of the VAT return", () => {
      for (const vat of rules.vatCodes) {
        // VAT goes to a box when there is VAT; sales and exempt sales report their base.
        expect(Boolean(vat.boxes.vat), vat.code).toBe(vat.kind !== "exempt");
        if (vat.kind !== "input") expect(vat.boxes.base, vat.code).toBeTruthy();
      }
    });

    it.each(rules.charts.map((c) => [c.key, c] as const))(
      "chart %s: unique numbers, the class structure's kinds, names in the language and en",
      (_key, chart) => {
        const numbers = chart.accounts.map((a) => a.number);
        expect(new Set(numbers).size).toBe(numbers.length);
        expect(chart.accounts.length).toBeGreaterThanOrEqual(60);
        const language = pack.localeDefaults.locale.slice(0, 2);
        for (const account of chart.accounts) {
          expect(account.number, account.number).toMatch(/^[1-8][0-9]{3}$/);
          expect(kindOfNumber(country, account.number), account.number).toBe(account.kind);
          expect(account.names[language], account.number).toBeTruthy();
          expect(account.names.en, account.number).toBeTruthy();
          if (account.vatCode) {
            expect(rules.vatCodes.map((v) => v.code)).toContain(account.vatCode);
          }
        }
      },
    );

    it.each(rules.charts.map((c) => [c.key, c] as const))(
      "chart %s: every posting role and VAT account is an account of the chart",
      (_key, chart) => {
        const numbers = new Set(chart.accounts.map((a) => a.number));
        for (const [role, number] of Object.entries(chart.postingRoles)) {
          expect(numbers.has(number), `${role} → ${number}`).toBe(true);
        }
        for (const vat of rules.vatCodes) {
          if (vat.vatRole) expect(chart.postingRoles[vat.vatRole], vat.code).toBeTruthy();
        }
        for (const role of [
          "cash",
          "bank",
          "year_result",
          "retained_result",
          "exchange_gain",
          "exchange_loss",
        ]) {
          expect(chart.postingRoles[role], role).toBeTruthy();
        }
      },
    );

    it("places every template account of its kind in a report line", () => {
      const { incomeStatement, balanceSheet } = rules.reports;
      const language = pack.localeDefaults.locale.slice(0, 2);
      for (const section of [...incomeStatement, ...balanceSheet]) {
        expect(localName(section.names, language)).not.toBe("");
        expect(section.names.en).toBeTruthy();
      }
      for (const chart of rules.charts) {
        for (const account of chart.accounts) {
          const sheet = ["asset", "liability", "equity"].includes(account.kind);
          const section = sectionOf(sheet ? balanceSheet : incomeStatement, account.number);
          expect(section, account.number).not.toBeNull();
          if (sheet) {
            expect(section?.side, account.number).toBe(
              account.kind === "asset" ? "assets" : "equity_liabilities",
            );
          }
        }
      }
    });
  },
);

describe("kindOfNumber and localName", () => {
  it("reads the class structure", () => {
    expect(kindOfNumber("SE", "1930")).toBe("asset");
    expect(kindOfNumber("SE", "2069")).toBe("equity");
    expect(kindOfNumber("SE", "2440")).toBe("liability");
    expect(kindOfNumber("SE", "8310")).toBe("income");
    expect(kindOfNumber("SE", "8410")).toBe("expense");
    expect(kindOfNumber("NO", "8060")).toBe("income");
    expect(kindOfNumber("NO", "8160")).toBe("expense");
    expect(kindOfNumber("SE", "9000")).toBeNull();
    expect(kindOfNumber("SE", "19a0")).toBeNull();
  });

  it("falls back to the first name", () => {
    expect(localName({ sv: "Kassa", en: "Cash" }, "en")).toBe("Cash");
    expect(localName({ sv: "Kassa", en: "Cash" }, "nb")).toBe("Kassa");
  });
});

describe("retention (#28, #37)", () => {
  const se = COUNTRY_PACKS.SE!.accounting.retention;
  const no = COUNTRY_PACKS.NO!.accounting.retention;

  it("keeps Swedish books seven years after the calendar year the fiscal year ended in", () => {
    expect(retentionPurgeDate(se, "2025-12-31")).toBe("2033-01-01");
    expect(retentionPurgeDate(se, "2025-06-30")).toBe("2033-01-01");
    expect(retentionPurgeDate(se, "2026-04-30")).toBe("2034-01-01");
  });

  it("keeps Norwegian books five years after the fiscal year", () => {
    expect(retentionPurgeDate(no, "2025-12-31")).toBe("2031-01-01");
    expect(retentionPurgeDate(no, "2025-06-30")).toBe("2030-07-01");
    // 29 February: five years later is 28 February, deleted from 1 March.
    expect(retentionPurgeDate(no, "2024-02-29")).toBe("2029-03-01");
  });

  it("cuts dated records at the last calendar or fiscal year past retention", () => {
    // No books: the calendar year.
    expect(retentionCutoff(se, "2026-12-13", [])).toBe("2018-12-31");
    expect(retentionCutoff(se, "2027-01-01", [])).toBe("2019-12-31");
    expect(retentionCutoff(no, "2026-12-13", [])).toBe("2020-12-31");
    // A broken year still kept holds back the days of its calendar year.
    expect(
      retentionCutoff(se, "2026-12-13", [
        { startsOn: "2018-07-01", endsOn: "2019-06-30" },
        { startsOn: "2019-07-01", endsOn: "2020-06-30" },
      ]),
    ).toBe("2018-06-30");
    // A Norwegian broken year past retention reaches beyond the calendar year.
    expect(
      retentionCutoff(no, "2026-12-13", [
        { startsOn: "2020-07-01", endsOn: "2021-06-30" },
        { startsOn: "2021-07-01", endsOn: "2022-06-30" },
      ]),
    ).toBe("2021-06-30");
    expect(retentionCutoff(se, "1901-06-01", [])).toBeNull();
  });
});
