// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { csvCell } from "./fee-export.ts";

describe("a cell of the fee export", () => {
  it.each(["=1+1", "+46", "-A1", "@SUM(A1)", "\tx", "-1+2"])(
    "is text, never a formula: %j",
    (value) => {
      expect(csvCell(value)).toBe(`'${value}`);
    },
  );
  it("keeps numbers and ordinary text", () => {
    for (const value of ["-120.50", "300", "Lag = bra", ""]) expect(csvCell(value)).toBe(value);
  });
  it("quotes what would break the row, a formula too", () => {
    expect(csvCell('Fika, "kaka"')).toBe('"Fika, ""kaka"""');
    expect(csvCell('=HYPERLINK("x","y")')).toBe('"\'=HYPERLINK(""x"",""y"")"');
  });
});
