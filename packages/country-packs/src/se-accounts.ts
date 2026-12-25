// SPDX-License-Identifier: AGPL-3.0-only
// The check of a Swedish bank account: clearing and account number (P3.9).

import { mod10CheckDigit } from "./check-digits.ts";

/**
 * How a clearing number's accounts are checked (Bankgirot, "Bankernas
 * kontonummer"): type 1 has seven digits with a MOD11 check over the
 * clearing number (without its first digit, or whole) and the account;
 * type 2 has its own number of digits and check.
 */
type SeCheck = "mod11_3" | "mod11_4" | "mod10_10" | "mod11_9" | "mod10_free";

const SE_CLEARING: readonly (readonly [from: number, to: number, check: SeCheck])[] = [
  [1100, 1199, "mod11_3"], // Nordea
  [1200, 1399, "mod11_3"], // Danske Bank
  [1400, 2099, "mod11_3"], // Nordea
  [2300, 2399, "mod11_4"], // Ålandsbanken
  [2400, 2499, "mod11_3"], // Danske Bank
  [3000, 3299, "mod11_3"], // Nordea
  [3300, 3300, "mod10_10"], // Nordea, personkonto
  [3301, 3399, "mod11_3"], // Nordea
  [3400, 3409, "mod11_3"], // Länsförsäkringar Bank
  [3410, 3781, "mod11_3"], // Nordea
  [3782, 3782, "mod10_10"], // Nordea, personkonto
  [3783, 3999, "mod11_3"], // Nordea
  [4000, 4999, "mod11_4"], // Nordea
  [5000, 5999, "mod11_3"], // SEB
  [6000, 6999, "mod11_9"], // Handelsbanken
  [7000, 7999, "mod11_3"], // Swedbank
  [8000, 8999, "mod10_free"], // Swedbank and the savings banks
  [9020, 9029, "mod11_4"], // Länsförsäkringar Bank
  [9040, 9049, "mod11_4"], // Citibank
  [9060, 9069, "mod11_3"], // Länsförsäkringar Bank
  [9100, 9109, "mod11_4"], // Nordnet Bank
  [9120, 9124, "mod11_3"], // SEB
  [9130, 9149, "mod11_3"], // SEB
  [9150, 9169, "mod11_4"], // Skandiabanken
  [9170, 9179, "mod11_3"], // Ikano Bank
  [9180, 9189, "mod10_10"], // Danske Bank
  [9190, 9199, "mod11_4"], // DNB Bank
  [9230, 9239, "mod11_3"], // Marginalen Bank
  [9250, 9259, "mod11_3"], // SBAB
  [9260, 9269, "mod11_4"], // DNB Bank
  [9270, 9279, "mod11_3"], // ICA Banken
  [9280, 9289, "mod11_3"], // Resurs Bank
  [9390, 9399, "mod11_4"], // Landshypotek
  [9400, 9449, "mod11_3"], // Forex Bank
  [9460, 9469, "mod11_3"], // Santander Consumer Bank
  [9470, 9479, "mod11_4"], // BNP Paribas
  [9500, 9549, "mod10_free"], // Nordea, Plusgirot
  [9550, 9569, "mod11_4"], // Avanza Bank
  [9570, 9579, "mod10_10"], // Sparbanken Syd
  [9590, 9599, "mod11_4"], // Erik Penser
  [9630, 9639, "mod11_3"], // Lån & Spar Bank
  [9640, 9649, "mod11_4"], // Nordax Bank
  [9650, 9659, "mod11_4"], // MedMera Bank
  [9660, 9669, "mod11_4"], // Svea Bank
  [9670, 9679, "mod11_4"], // JAK Medlemsbank
  [9680, 9689, "mod11_3"], // BlueStep Finans
  [9700, 9709, "mod11_4"], // Ekobanken
  [9750, 9759, "mod11_4"], // Northmill Bank
  [9780, 9789, "mod11_4"], // Klarna Bank
  [9880, 9889, "mod11_4"], // Riksgälden
  [9890, 9899, "mod10_10"], // Riksgälden
  [9960, 9969, "mod10_free"], // Nordea, Plusgirot
];

const luhn = (digits: string) =>
  digits.length >= 2 && mod10CheckDigit(digits.slice(0, -1)) === Number(digits.at(-1));

/** Weights 1–10 from the right (the check digit has weight 1), then 1 again. */
function mod11Valid(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    sum += Number(digits[digits.length - 1 - i]) * ((i % 10) + 1);
  }
  return sum % 11 === 0;
}

function seAccount(clearing: string, rest: string): string | null {
  const bank = clearing.slice(0, 4);
  const check = SE_CLEARING.find(([from, to]) => Number(bank) >= from && Number(bank) <= to)?.[2];
  switch (check) {
    case undefined:
      return null;
    case "mod11_3":
    case "mod11_4": {
      if (rest.length !== 7) return null;
      const checked = `${check === "mod11_3" ? bank.slice(1) : bank}${rest}`;
      return mod11Valid(checked) ? `${bank}-${rest}` : null;
    }
    case "mod10_10":
      return rest.length === 10 && luhn(rest) ? `${bank}-${rest}` : null;
    case "mod11_9": {
      // Handelsbanken: eight or nine digits, the shorter one with a leading zero left out.
      const account = rest.padStart(9, "0");
      return rest.length >= 8 && account.length === 9 && mod11Valid(account)
        ? `${bank}-${account}`
        : null;
    }
    case "mod10_free":
      return rest.length >= 2 && rest.length <= 10 && luhn(rest) ? `${clearing}-${rest}` : null;
  }
}

/**
 * A Swedish bank account as "clearing-account" (digits only on both sides),
 * or null when the clearing number is no bank's or a check digit is wrong.
 * Swedbank's 8xxx clearing numbers may be written with their fifth digit.
 */
export function normalizeSwedishAccount(input: string): string | null {
  const trimmed = input.trim();
  if (/[^\d\s.,-]/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, "");
  if (digits.length < 6 || digits.length > 15) return null;
  if (digits.startsWith("8") && luhn(digits.slice(0, 5))) {
    const five = seAccount(digits.slice(0, 5), digits.slice(5));
    if (five) return five;
  }
  return seAccount(digits.slice(0, 4), digits.slice(4));
}
