// SPDX-License-Identifier: AGPL-3.0-only
// Invoicing rules of a country (P3.7): how a club invoices its members.
// The payment reference the bank checks (Sweden's OCR with a length digit
// and a Luhn check digit, Norway's KID with MOD10 or MOD11), the account
// kinds a club is paid into and how they are checked, the default due
// days and reminder steps, and the largest reminder fee the law allows. A
// pack without these rules cannot invoice.

/** A bank account kind members pay into. */
export type BankAccountKind = "bankgiro" | "plusgiro" | "iban" | "no_account";

export interface ReminderStep {
  /** Days after the due date the reminder is sent. */
  daysAfterDue: number;
}

export interface InvoicingRules {
  /** The payment reference: OCR (SE) or KID (NO) with its check digit method. */
  reference: { kind: "ocr" } | { kind: "kid"; modulus: 10 | 11 };
  /** The account kinds a club may be paid into, the first the usual one. */
  accountKinds: readonly BankAccountKind[];
  /** Due days after the invoice date when a fee plan sets none. */
  defaultDueDays: number;
  /** The reminders a club's rules start from (it may change them). */
  reminderSteps: readonly ReminderStep[];
  /**
   * The largest reminder fee (minor units of the pack's currency), charged
   * at most once per invoice and only when the club's fee terms say so in
   * advance; null where none may be charged.
   */
  maxReminderFeeMinor: number | null;
  /** The VAT code fees get when none is chosen (member and training fees of non-profit sport). */
  exemptVatCode: string;
  /** Where the reminder-fee cap comes from, for the treasurer's help text. */
  reminderFeeSource: string;
}

// --- Check digits --------------------------------------------------------------------------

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

/**
 * The MOD11 check digit (weights 2–7 from the right), or null when it would
 * be 10 (the bank writes "-"; such numbers are skipped instead).
 */
export function mod11CheckDigit(digits: string): number | null {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    sum += Number(digits[digits.length - 1 - i]) * (2 + (i % 6));
  }
  const rest = sum % 11;
  if (rest === 0) return 0;
  return rest === 1 ? null : 11 - rest;
}

const digitsOnly = (value: string) => value.replace(/\D/g, "");

/**
 * The payment reference of an invoice number under the rules (2–25 digits):
 * - OCR: the number, a length digit (the whole reference's length modulo
 *   10) and a Luhn check digit (Bankgirot's "hård kontroll");
 * - KID MOD10: the number and a Luhn check digit;
 * - KID MOD11: a flag digit, the number in eight digits and a MOD11 check
 *   digit; the flag is 0, or 1 when the check digit would be "-" (the flag
 *   keeps references unique and never "-").
 */
export function paymentReference(rules: InvoicingRules, invoiceNumber: number): string {
  if (!Number.isSafeInteger(invoiceNumber) || invoiceNumber < 1) {
    throw new RangeError("invoice number must be a positive integer");
  }
  const base = String(invoiceNumber).padStart(4, "0");
  const ref = rules.reference;
  if (ref.kind === "ocr") {
    const withLength = `${base}${(base.length + 2) % 10}`;
    return `${withLength}${mod10CheckDigit(withLength)}`;
  }
  if (ref.modulus === 10) return `${base}${mod10CheckDigit(base)}`;
  const fixed = String(invoiceNumber).padStart(8, "0");
  const plain = `0${fixed}`;
  const digit = mod11CheckDigit(plain);
  if (digit !== null) return `${plain}${digit}`;
  const flagged = `1${fixed}`;
  return `${flagged}${mod11CheckDigit(flagged)!}`;
}

/** Whether a reference is valid under the rules (what the bank accepts). */
export function isValidPaymentReference(rules: InvoicingRules, reference: string): boolean {
  if (!/^\d{2,25}$/.test(reference)) return false;
  const body = reference.slice(0, -1);
  const check = Number(reference.at(-1));
  const ref = rules.reference;
  if (ref.kind === "ocr") {
    return (
      reference.length >= 3 &&
      Number(body.at(-1)) === reference.length % 10 &&
      mod10CheckDigit(body) === check
    );
  }
  return ref.modulus === 10 ? mod10CheckDigit(body) === check : mod11CheckDigit(body) === check;
}

// --- Bank accounts -------------------------------------------------------------------------

/**
 * An account number in its canonical form, or null when it is not valid:
 * bankgiro 7–8 digits with a Luhn check digit (written 123-4567 or
 * 1234-5678); plusgiro 2–8 digits with a Luhn check digit (written
 * 12 34 56-7); IBAN with its MOD97 check; Norwegian account numbers 11
 * digits with a MOD11 check digit (written 1234.56.78903).
 */
export function normalizeBankAccount(kind: BankAccountKind, input: string): string | null {
  const trimmed = input.trim();
  switch (kind) {
    case "bankgiro": {
      const d = digitsOnly(trimmed);
      if (!/^\d{7,8}$/.test(d) || /[^\d\s-]/.test(trimmed)) return null;
      if (mod10CheckDigit(d.slice(0, -1)) !== Number(d.at(-1))) return null;
      return `${d.slice(0, -4)}-${d.slice(-4)}`;
    }
    case "plusgiro": {
      const d = digitsOnly(trimmed);
      if (!/^\d{2,8}$/.test(d) || /[^\d\s-]/.test(trimmed)) return null;
      if (mod10CheckDigit(d.slice(0, -1)) !== Number(d.at(-1))) return null;
      const body = d.slice(0, -1).replace(/\B(?=(\d{2})+(?!\d))/g, " ");
      return `${body}-${d.at(-1)}`;
    }
    case "iban": {
      const compact = trimmed.replace(/\s/g, "").toUpperCase();
      if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(compact)) return null;
      const rearranged = `${compact.slice(4)}${compact.slice(0, 4)}`;
      let rest = 0;
      for (const ch of rearranged) {
        const value = /\d/.test(ch) ? ch : String(ch.charCodeAt(0) - 55);
        for (const digit of value) rest = (rest * 10 + Number(digit)) % 97;
      }
      if (rest !== 1) return null;
      return compact.replace(/(.{4})(?=.)/g, "$1 ");
    }
    case "no_account": {
      const d = digitsOnly(trimmed);
      if (!/^\d{11}$/.test(d) || /[^\d\s.]/.test(trimmed)) return null;
      if (mod11CheckDigit(d.slice(0, -1)) !== Number(d.at(-1))) return null;
      return `${d.slice(0, 4)}.${d.slice(4, 6)}.${d.slice(6)}`;
    }
  }
}
