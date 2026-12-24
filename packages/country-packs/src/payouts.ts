// SPDX-License-Identifier: AGPL-3.0-only
// Payouts of a country (P3.9): the account kinds people are paid to and the
// payment file a bank imports, ISO 20022 pain.001.001.03. Pure functions:
// the caller decrypts the accounts, checks who may, and never stores or
// logs the file. The file's creditor name is what the payee wrote.

import { type BankAccountKind, normalizeBankAccount } from "./invoicing.ts";

/** The payment file formats a pack can write. */
export type PayoutFileFormat = "pain.001.001.03";

export interface PayoutRules {
  /** The kinds a person can be paid to, the usual one first. */
  accountKinds: readonly BankAccountKind[];
  fileFormats: readonly PayoutFileFormat[];
  /** The longest text to the payee the banks pass on. */
  remittanceMaxLength: number;
}

/** The last (at most) four characters of an account, for "•••• 1234". */
export const lastDigits = (canonical: string): string =>
  canonical.replace(/[^0-9A-Z]/g, "").slice(-4);

// --- The payment file ----------------------------------------------------------------------

export interface PayoutFileAccount {
  kind: BankAccountKind;
  /** Canonical (`normalizeBankAccount`). */
  number: string;
}

export interface PayoutFile {
  /** The message's ID: at most 35 characters, unique per file of the club. */
  messageId: string;
  /** The batch's label (UB-7) at the bank. */
  batchId: string;
  createdAt: Date;
  /** The day the bank is asked to pay (ISO date). */
  payOn: string;
  currency: string;
  debtor: { name: string; organisationNumber: string | null; account: PayoutFileAccount };
  payments: {
    /** At most 35 characters. */
    endToEndId: string;
    amountMinor: number;
    creditorName: string;
    account: PayoutFileAccount;
    /** What the payee sees; cut to the pack's length. */
    text: string;
  }[];
}

const escapeXml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

/** Letters, digits and plain punctuation only: what the banks' formats carry. */
const plain = (value: string, max: number) =>
  [
    ...value
      .normalize("NFC")
      .replace(/[^\p{Script=Latin}\d /\-?:().,'+]/gu, " ")
      .replace(/\s+/g, " ")
      .trim(),
  ]
    .slice(0, max)
    .join("")
    .trim();

/** Minor units as the decimal the format writes ("649.00"). */
function decimal(minor: number): string {
  if (!Number.isSafeInteger(minor) || minor <= 0) throw new RangeError("amount must be positive");
  return `${Math.floor(minor / 100)}.${String(minor % 100).padStart(2, "0")}`;
}

const tag = (name: string, content: string) => `<${name}>${content}</${name}>`;
const text = (name: string, value: string) => tag(name, escapeXml(value));
const compact = (value: string) => value.replace(/[^0-9A-Z]/g, "");

function accountId(account: PayoutFileAccount): string {
  const id = compact(account.number);
  if (account.kind === "iban") return tag("Id", text("IBAN", id));
  const scheme = account.kind === "bankgiro" ? text("Prtry", "BGNR") : text("Cd", "BBAN");
  return tag("Id", tag("Othr", text("Id", id) + tag("SchmeNm", scheme)));
}

/** The payee's bank, where the format needs the Swedish clearing number (SESBA). */
function creditorAgent(account: PayoutFileAccount): string {
  const clearing =
    account.kind === "se_account"
      ? account.number.slice(0, 4)
      : account.kind === "bankgiro"
        ? "9900"
        : account.kind === "plusgiro"
          ? "9960"
          : null;
  if (clearing === null) return "";
  const member = tag("ClrSysId", text("Cd", "SESBA")) + text("MmbId", clearing);
  return tag("CdtrAgt", tag("FinInstnId", tag("ClrSysMmbId", member)));
}

/**
 * The batch as pain.001.001.03: one payment instruction (one debit on the
 * club's statement, `BtchBookg`), one transfer per payee. Throws on
 * amounts, IDs or accounts that are not valid: a wrong file is never written.
 */
export function writePain001(file: PayoutFile, rules: PayoutRules): string {
  if (file.payments.length === 0) throw new RangeError("a file needs a payment");
  const ids = [file.messageId, file.batchId, ...file.payments.map((p) => p.endToEndId)];
  if (ids.some((id) => !/^[A-Za-z0-9-]{1,35}$/.test(id))) throw new RangeError("invalid ID");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(file.payOn)) throw new RangeError("invalid date");
  if (!/^[A-Z]{3}$/.test(file.currency)) throw new RangeError("invalid currency");
  for (const { kind, number } of [file.debtor.account, ...file.payments.map((p) => p.account)]) {
    if (normalizeBankAccount(kind, number) !== number) throw new RangeError("invalid account");
  }
  const total = decimal(file.payments.reduce((sum, p) => sum + p.amountMinor, 0));
  const count = String(file.payments.length);
  const debtorName = plain(file.debtor.name, 70);
  const party =
    text("Nm", debtorName) +
    (file.debtor.organisationNumber
      ? tag(
          "Id",
          tag(
            "OrgId",
            tag(
              "Othr",
              text("Id", compact(file.debtor.organisationNumber)) +
                tag("SchmeNm", text("Cd", "COID")),
            ),
          ),
        )
      : "");
  const transfers = file.payments.map((p) => {
    const name = plain(p.creditorName, 70);
    if (!name) throw new RangeError("a payee needs a name");
    const remittance = plain(p.text, rules.remittanceMaxLength);
    return tag(
      "CdtTrfTxInf",
      tag("PmtId", text("InstrId", p.endToEndId) + text("EndToEndId", p.endToEndId)) +
        tag("Amt", `<InstdAmt Ccy="${file.currency}">${decimal(p.amountMinor)}</InstdAmt>`) +
        creditorAgent(p.account) +
        tag("Cdtr", text("Nm", name)) +
        tag("CdtrAcct", accountId(p.account)) +
        (remittance ? tag("RmtInf", text("Ustrd", remittance)) : ""),
    );
  });
  const header = tag(
    "GrpHdr",
    text("MsgId", file.messageId) +
      text("CreDtTm", file.createdAt.toISOString().slice(0, 19)) +
      text("NbOfTxs", count) +
      text("CtrlSum", total) +
      tag("InitgPty", party),
  );
  const instruction = tag(
    "PmtInf",
    text("PmtInfId", file.batchId) +
      text("PmtMtd", "TRF") +
      text("BtchBookg", "true") +
      text("NbOfTxs", count) +
      text("CtrlSum", total) +
      tag("PmtTpInf", tag("SvcLvl", text("Cd", "NURG"))) +
      text("ReqdExctnDt", file.payOn) +
      tag("Dbtr", party) +
      tag("DbtrAcct", accountId(file.debtor.account) + text("Ccy", file.currency)) +
      tag("DbtrAgt", tag("FinInstnId", tag("Othr", text("Id", "NOTPROVIDED")))) +
      transfers.join(""),
  );
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.03">' +
    tag("CstmrCdtTrfInitn", header + instruction) +
    "</Document>\n"
  );
}
