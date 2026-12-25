// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { mod10CheckDigit } from "./check-digits.ts";
import { COUNTRY_PACKS, NO, SE } from "./index.ts";
import {
  type InvoicingRules,
  isValidPaymentReference,
  mod11CheckDigit,
  normalizeBankAccount,
  paymentReference,
} from "./invoicing.ts";

const kid11: InvoicingRules = { ...NO.invoicing!, reference: { kind: "kid", modulus: 11 } };

describe("check digits", () => {
  it("computes Luhn digits", () => {
    // 7992739871 is the textbook Luhn example (check digit 3).
    expect(mod10CheckDigit("7992739871")).toBe(3);
    expect(mod10CheckDigit("0")).toBe(0);
  });

  it("computes MOD11 digits and refuses the impossible one", () => {
    // Norwegian account 8601.11.17947: MOD11 over the first ten digits is 7.
    expect(mod11CheckDigit("8601111794")).toBe(7);
    expect(mod11CheckDigit("0000000000")).toBe(0);
    // A remainder of 1 would need the digit 10.
    expect(mod11CheckDigit("1")).toBe(9);
    expect([...Array(200).keys()].some((n) => mod11CheckDigit(String(n)) === null)).toBe(true);
  });
});

describe("payment references", () => {
  it("makes Swedish OCR references with a length digit and a Luhn digit", () => {
    const ocr = paymentReference(SE.invoicing!, 1);
    expect(ocr).toMatch(/^0001\d\d$/);
    expect(ocr[4]).toBe("6");
    expect(isValidPaymentReference(SE.invoicing!, ocr)).toBe(true);
    expect(
      isValidPaymentReference(SE.invoicing!, `${ocr.slice(0, -1)}${(Number(ocr[5]) + 1) % 10}`),
    ).toBe(false);
    const long = paymentReference(SE.invoicing!, 1234567);
    expect(long).toHaveLength(9);
    expect(isValidPaymentReference(SE.invoicing!, long)).toBe(true);
  });

  it("makes Norwegian KID references with MOD10 or MOD11", () => {
    for (let n = 1; n < 500; n++) {
      expect(isValidPaymentReference(NO.invoicing!, paymentReference(NO.invoicing!, n))).toBe(true);
      const ref = paymentReference(kid11, n);
      expect(ref).toMatch(/^\d+$/);
      expect(isValidPaymentReference(kid11, ref)).toBe(true);
    }
    const refs = new Set([...Array(2000).keys()].map((n) => paymentReference(kid11, n + 1)));
    expect(refs.size).toBe(2000);
  });

  it("refuses numbers that are not positive integers", () => {
    expect(() => paymentReference(SE.invoicing!, 0)).toThrow(RangeError);
    expect(() => paymentReference(SE.invoicing!, 1.5)).toThrow(RangeError);
    expect(isValidPaymentReference(SE.invoicing!, "12a4")).toBe(false);
  });
});

describe("bank accounts", () => {
  it("normalises valid bankgiro and plusgiro numbers", () => {
    // Bankgirot's test number 5050-1055 (Luhn valid).
    expect(normalizeBankAccount("bankgiro", "5050-1055")).toBe("5050-1055");
    expect(normalizeBankAccount("bankgiro", "50501055")).toBe("5050-1055");
    expect(normalizeBankAccount("bankgiro", "5050-1056")).toBeNull();
    // 902001 has the Luhn digit 7.
    expect(normalizeBankAccount("plusgiro", "90 20 01-7")).toBe("90 20 01-7");
    expect(normalizeBankAccount("plusgiro", "9020017")).toBe("90 20 01-7");
    expect(normalizeBankAccount("plusgiro", "9020018")).toBeNull();
  });

  it("checks IBANs and Norwegian account numbers", () => {
    expect(normalizeBankAccount("iban", "se4550000000058398257466")).toBe(
      "SE45 5000 0000 0583 9825 7466",
    );
    expect(normalizeBankAccount("iban", "SE4550000000058398257467")).toBeNull();
    expect(normalizeBankAccount("no_account", "8601.11.17947")).toBe("8601.11.17947");
    expect(normalizeBankAccount("no_account", "86011117948")).toBeNull();
    expect(normalizeBankAccount("no_account", "8601-11-17947")).toBeNull();
  });
});

describe("the packs' invoicing rules", () => {
  it("are complete for every pack that has them", () => {
    for (const pack of Object.values(COUNTRY_PACKS)) {
      const rules = pack.invoicing;
      if (!rules) continue;
      expect(rules.accountKinds.length).toBeGreaterThan(0);
      expect(rules.defaultDueDays).toBeGreaterThan(0);
      expect(rules.reminderSteps.length).toBeGreaterThan(0);
      expect(pack.accounting.vatCodes.some((c) => c.code === rules.exemptVatCode)).toBe(true);
    }
  });
});
