// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { mod10CheckDigit, NO, normalizeBankAccount, SE } from "./index.ts";
import { lastDigits, type PayoutFile, writePain001 } from "./payouts.ts";

/** Completes a synthetic number so that the MOD11 sum (weights 1–10 from the right) is valid. */
function mod11Account(prefix: string, body: string): string | null {
  for (let c = 0; c < 10; c++) {
    const digits = `${prefix}${body}${c}`;
    let sum = 0;
    for (let i = 0; i < digits.length; i++)
      sum += Number(digits[digits.length - 1 - i]) * ((i % 10) + 1);
    if (sum % 11 === 0) return `${body}${c}`;
  }
  return null;
}
const firstMod11 = (prefix: string, from: number, width: number) => {
  for (let n = from; ; n++) {
    const found = mod11Account(prefix, String(n).padStart(width, "0"));
    if (found) return found;
  }
};
const luhn = (body: string) => `${body}${mod10CheckDigit(body)}`;

describe("Swedish bank accounts", () => {
  it("checks type 1 accounts over the clearing number without its first digit", () => {
    const account = firstMod11("001", 123456, 6); // SEB 5001
    expect(normalizeBankAccount("se_account", `5001-${account}`)).toBe(`5001-${account}`);
    expect(
      normalizeBankAccount("se_account", ` 5001, ${account.slice(0, 2)} ${account.slice(2)}`),
    ).toBe(`5001-${account}`);
    const wrong = `${account.slice(0, 6)}${(Number(account[6]) + 1) % 10}`;
    expect(normalizeBankAccount("se_account", `5001-${wrong}`)).toBeNull();
    expect(normalizeBankAccount("se_account", `5001-${account}0`)).toBeNull();
  });

  it("checks type 1 accounts over the whole clearing number", () => {
    const account = firstMod11("9150", 123456, 6); // Skandiabanken
    expect(normalizeBankAccount("se_account", `9150${account}`)).toBe(`9150-${account}`);
    // The other rule does not pass for the same number.
    expect(normalizeBankAccount("se_account", `5150-${account}`)).toBeNull();
  });

  it("checks type 2 accounts: ten digits, Handelsbanken's nine and Swedbank's fifth digit", () => {
    const ten = luhn("123456789");
    expect(normalizeBankAccount("se_account", `9180-${ten}`)).toBe(`9180-${ten}`);
    expect(normalizeBankAccount("se_account", `9180-${ten.slice(1)}`)).toBeNull();
    const nine = firstMod11("", 1234567, 8);
    expect(nine.startsWith("0")).toBe(true);
    expect(normalizeBankAccount("se_account", `6123-${nine.slice(1)}`)).toBe(`6123-${nine}`);
    const clearing = luhn("8327");
    expect(normalizeBankAccount("se_account", `${clearing}, ${ten}`)).toBe(`${clearing}-${ten}`);
    expect(normalizeBankAccount("se_account", `8327-${ten}`)).toBe(`8327-${ten}`);
  });

  it("refuses unknown clearing numbers and letters", () => {
    expect(normalizeBankAccount("se_account", "0999-1234567")).toBeNull();
    expect(normalizeBankAccount("se_account", "SE12 5001 1234567")).toBeNull();
    expect(normalizeBankAccount("se_account", "")).toBeNull();
  });

  it("shows the last four characters only", () => {
    expect(lastDigits("5001-1234567")).toBe("4567");
    expect(lastDigits("123-4567")).toBe("4567");
    expect(lastDigits("12 34 56-7")).toBe("4567");
  });
});

const seAccount = `5001-${firstMod11("001", 123456, 6)}`;
const file: PayoutFile = {
  messageId: "UB-1-20261224T100000",
  batchId: "UB-1",
  createdAt: new Date("2026-12-24T10:00:00Z"),
  payOn: "2026-12-28",
  currency: "SEK",
  debtor: {
    name: "Strandvikens SK",
    organisationNumber: "802000-0006",
    account: { kind: "bankgiro", number: normalizeBankAccount("bankgiro", luhn("123456"))! },
  },
  payments: [
    {
      endToEndId: "0198c0de000070008000000000000001",
      amountMinor: 64_900,
      creditorName: "Erik <Öberg> & Co",
      account: { kind: "se_account", number: seAccount },
      text: "UB-1 Utlägg",
    },
    {
      endToEndId: "0198c0de000070008000000000000002",
      amountMinor: 5,
      creditorName: "Anna",
      account: { kind: "iban", number: "GB82 WEST 1234 5698 7654 32" },
      text: "x".repeat(200),
    },
  ],
};

/** The names of an element's children, in order (the generated file nests no equal names). */
function children(xml: string, name: string): string[] {
  const start = xml.indexOf(`<${name}>`) + name.length + 2;
  let rest = xml.slice(start, xml.indexOf(`</${name}>`, start));
  const out: string[] = [];
  while (rest.length > 0) {
    const m = /^<([A-Za-z]+)[^>]*>/.exec(rest);
    if (!m) break;
    out.push(m[1]!);
    rest = rest.slice(rest.indexOf(`</${m[1]!}>`) + m[1]!.length + 3);
  }
  return out;
}

describe("pain.001.001.03", () => {
  const xml = writePain001(file, SE.payouts!);

  // The published schema is not in the repository: the order and the names
  // are asserted from the message definition, element by element.
  it("writes the elements in the schema's order", () => {
    expect(xml).toContain('<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.03">');
    expect(children(xml, "CstmrCdtTrfInitn")).toEqual(["GrpHdr", "PmtInf"]);
    expect(children(xml, "GrpHdr")).toEqual(["MsgId", "CreDtTm", "NbOfTxs", "CtrlSum", "InitgPty"]);
    expect(children(xml, "PmtInf")).toEqual([
      "PmtInfId",
      "PmtMtd",
      "BtchBookg",
      "NbOfTxs",
      "CtrlSum",
      "PmtTpInf",
      "ReqdExctnDt",
      "Dbtr",
      "DbtrAcct",
      "DbtrAgt",
      "CdtTrfTxInf",
      "CdtTrfTxInf",
    ]);
    expect(children(xml, "CdtTrfTxInf")).toEqual([
      "PmtId",
      "Amt",
      "CdtrAgt",
      "Cdtr",
      "CdtrAcct",
      "RmtInf",
    ]);
  });

  it("carries the total, the count, the accounts and escaped names", () => {
    expect(xml.match(/<CtrlSum>649\.05<\/CtrlSum>/g)).toHaveLength(2);
    expect(xml.match(/<NbOfTxs>2<\/NbOfTxs>/g)).toHaveLength(2);
    expect(xml).toContain('<InstdAmt Ccy="SEK">649.00</InstdAmt>');
    expect(xml).toContain('<InstdAmt Ccy="SEK">0.05</InstdAmt>');
    expect(xml).toContain("<BtchBookg>true</BtchBookg>");
    expect(xml).toContain("<MmbId>5001</MmbId>");
    expect(xml).toContain(`<Id>${seAccount.replace("-", "")}</Id><SchmeNm><Cd>BBAN</Cd>`);
    expect(xml).toContain("<Prtry>BGNR</Prtry>");
    expect(xml).toContain("<IBAN>GB82WEST12345698765432</IBAN>");
    expect(xml).toContain("<Nm>Erik Öberg Co</Nm>");
    expect(xml).toContain(`<Ustrd>${"x".repeat(140)}</Ustrd>`);
  });

  it("writes a Norwegian file in NOK", () => {
    const no = writePain001(
      {
        ...file,
        currency: "NOK",
        debtor: {
          name: "Fjordvik IL",
          organisationNumber: "974760673",
          account: { kind: "no_account", number: "1234.56.78903" },
        },
        payments: [
          { ...file.payments[0]!, account: { kind: "no_account", number: "1234.56.78903" } },
        ],
      },
      NO.payouts!,
    );
    expect(no).toContain('Ccy="NOK"');
    expect(no).toContain("<Id>12345678903</Id><SchmeNm><Cd>BBAN</Cd></SchmeNm>");
    expect(no).not.toContain("SESBA");
  });

  it("refuses a file that would be wrong", () => {
    const with0 = (over: Partial<PayoutFile["payments"][number]>) => ({
      ...file,
      payments: [{ ...file.payments[0]!, ...over }],
    });
    expect(() => writePain001({ ...file, payments: [] }, SE.payouts!)).toThrow(RangeError);
    expect(() => writePain001(with0({ amountMinor: 0 }), SE.payouts!)).toThrow(RangeError);
    expect(() => writePain001(with0({ amountMinor: 1.5 }), SE.payouts!)).toThrow(RangeError);
    expect(() => writePain001(with0({ creditorName: "🎉" }), SE.payouts!)).toThrow(RangeError);
    expect(() => writePain001(with0({ endToEndId: "x".repeat(36) }), SE.payouts!)).toThrow(
      RangeError,
    );
    expect(() =>
      writePain001(with0({ account: { kind: "se_account", number: "5001-0000001" } }), SE.payouts!),
    ).toThrow(RangeError);
  });
});
