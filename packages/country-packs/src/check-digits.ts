// SPDX-License-Identifier: AGPL-3.0-only
// The MOD10 (Luhn) check digit of payment references and account numbers.

/** The Luhn ("modulus 10") check digit of a string of digits. */
export function mod10CheckDigit(digits: string): number {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 0) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return (10 - (sum % 10)) % 10;
}
