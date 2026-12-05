// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { kindOf } from "./sie.service.ts";
import { decodePc8, encodePc8, readSie, sieAmount, tokenize, writeSie } from "./sie.ts";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));

describe("PC8", () => {
  it("round-trips Swedish letters and replaces what the code page lacks", () => {
    const text = "Åsa Öberg, Ängelholm: é ü £";
    expect(decodePc8(encodePc8(text))).toBe(text);
    expect([...encodePc8("åäö")]).toEqual([0x86, 0x84, 0x94]);
    expect(decodePc8(encodePc8("Ø €"))).toBe("? ?");
  });
});

describe("the SIE line format", () => {
  it("reads words, quoted strings with escapes and object lists", () => {
    expect(tokenize('#VER A 1 20250115 "Text med \\"citat\\"" 20250116')).toEqual([
      "#VER",
      "A",
      "1",
      "20250115",
      'Text med "citat"',
      "20250116",
    ]);
    expect(tokenize('#TRANS 3010 {1 "10" 6 "P 1"} -3000.00')).toEqual([
      "#TRANS",
      "3010",
      '{1 "10" 6 "P 1"}',
      "-3000.00",
    ]);
    expect(tokenize('#KONTO 1930 "unterminated')).toBeNull();
  });

  it("writes amounts with two decimals", () => {
    expect([sieAmount(125_050), sieAmount(-5), sieAmount(0)]).toEqual(["1250.50", "-0.05", "0.00"]);
  });

  it("derives an account's kind from #KTYP or its BAS class", () => {
    expect(kindOf("2069", null)).toBe("equity");
    expect(kindOf("2440", null)).toBe("liability");
    expect(kindOf("8310", null)).toBe("income");
    expect(kindOf("8410", null)).toBe("expense");
    expect(kindOf("1930", "S")).toBe("liability");
  });
});

describe("reading a file from another program", () => {
  const file = readSie(decodePc8(fixture("other-system.se")));

  it("reads the year, the chart, the objects and the opening balances", () => {
    expect(file.issues).toEqual([]);
    expect(file.program).toBe("Exempelbokföring");
    expect(file.year).toEqual({ startsOn: "2025-01-01", endsOn: "2025-12-31" });
    expect(file.accounts.get("3990")?.name).toBe('Övriga intäkter, "diverse"');
    expect(file.accounts.get("1930")).toMatchObject({ kind: "T", sru: "7281" });
    expect(file.objects.map((o) => `${o.dimension}:${o.code}`)).toEqual([
      "1:10",
      "1:20",
      "6:CUP25",
    ]);
    expect(file.opening.map((b) => [b.account, b.amountMinor])).toEqual([
      ["1910", 50_000],
      ["1930", 1_500_000],
      ["2067", -1_550_000],
    ]);
  });

  it("reads the vouchers as their #TRANS lines say (corrections left aside)", () => {
    expect(file.vouchers.map((v) => `${v.series}${v.number} ${v.date}`)).toEqual([
      "A1 2025-01-15",
      "A2 2025-02-01",
      "B1 2025-02-10",
      "A3 2025-06-30",
    ]);
    expect(file.vouchers[2]?.lines.map((l) => l.amountMinor)).toEqual([-125_000, 125_000]);
    expect(file.vouchers[0]?.lines[0]?.text).toBe("Bankgiro");
    expect(file.vouchers[1]?.lines[0]?.objects).toEqual([
      [1, "20"],
      [7, "17"],
    ]);
  });

  it("reports what it cannot read, by line", () => {
    const broken = readSie(
      [
        "#RAR 0 20250101 20251331",
        '#VER A x 20250101 "x"',
        "{",
        "#TRANS 1930 {} 12,5",
        "}",
        "text",
      ].join("\n"),
    );
    expect(broken.issues).toEqual([
      { line: 1, code: "sie_invalid_date" },
      { line: 2, code: "sie_invalid_line" },
      { line: 3, code: "sie_unexpected_brace" },
      { line: 6, code: "sie_invalid_line" },
    ]);
  });
});

describe("writing", () => {
  it("writes type 4 that reads back the same", () => {
    const text = writeSie({
      program: { name: "ClubAdmin", version: "1" },
      generatedOn: "2026-01-10",
      companyName: "Exempelföreningen",
      year: { startsOn: "2025-01-01", endsOn: "2025-12-31" },
      currency: "SEK",
      accounts: [
        { number: "1930", name: "Bank", kind: "T", sru: "7281" },
        { number: "3010", name: "Medlemsavgifter", kind: "I", sru: null },
      ],
      dimensions: [{ id: 1, name: "Kostnadsställe" }],
      objects: [{ dimension: 1, code: "10", name: "Fotboll" }],
      opening: [],
      closing: [{ account: "1930", amountMinor: 50_000 }],
      result: [{ account: "3010", amountMinor: -50_000 }],
      vouchers: [
        {
          series: "A",
          number: 1,
          date: "2025-03-15",
          text: 'Avgifter "mars"',
          registeredOn: "2025-03-16",
          lines: [
            { account: "1930", objects: [], amountMinor: 50_000, text: null },
            { account: "3010", objects: [[1, "10"]], amountMinor: -50_000, text: "Fotboll" },
          ],
        },
      ],
    });
    expect(text).toContain("#FORMAT PC8\r\n#SIETYP 4\r\n");
    expect(text).toContain('#VER A 1 20250315 "Avgifter \\"mars\\"" 20250316\r\n{\r\n');
    const back = readSie(decodePc8(encodePc8(text)));
    expect(back.issues).toEqual([]);
    expect(back.vouchers[0]).toMatchObject({
      series: "A",
      number: 1,
      text: 'Avgifter "mars"',
      lines: [
        { account: "1930", objects: [], amountMinor: 50_000, text: null },
        { account: "3010", objects: [[1, "10"]], amountMinor: -50_000, text: "Fotboll" },
      ],
    });
  });
});
