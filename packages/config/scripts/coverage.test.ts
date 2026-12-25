// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { countCoverage, type FileCoverage, summaryMarkdown } from "./coverage-summary.ts";

const place = (line: number, column = 0) => ({
  start: { line, column },
  end: { line, column: column + 5 },
});

/** Lines 1-3 and one `if` with two arms; `ids` numbers them differently per run. */
const file = (path: string, hits: [number, number, number], arms: number[], first = 0) =>
  ({
    path,
    statementMap: { [first]: place(1), [first + 1]: place(2), [first + 2]: place(3) },
    s: { [first]: hits[0], [first + 1]: hits[1], [first + 2]: hits[2] },
    branchMap: { [first]: { type: "if", loc: place(2), locations: [place(2), {}] } },
    b: { [first]: arms },
  }) satisfies FileCoverage;

describe("coverage summary", () => {
  it("counts a line or branch once, covered when any run covered it", () => {
    const unit = {
      "/a.ts": file("/a.ts", [1, 0, 0], [0, 3]),
      "/b.ts": file("/b.ts", [0, 0, 0], [0, 0]),
    };
    const integration = { "/a.ts": file("/a.ts", [0, 4, 0], [0, 1], 7) };
    expect(countCoverage([unit, integration])).toEqual({
      lines: { covered: 2, total: 6 },
      branches: { covered: 1, total: 4 },
    });
  });

  it("writes every package and the total, and says when a run failed", () => {
    const counts = countCoverage([{ "/a.ts": file("/a.ts", [1, 1, 0], [1, 0]) }]);
    const text = summaryMarkdown([
      { name: "apps/x", counts, failed: [] },
      { name: "apps/y", counts, failed: ["integration"] },
      { name: "apps/empty", counts: countCoverage([]), failed: [] },
    ]);
    expect(text).toContain("| apps/x | 66.7 % (2/3) | 50.0 % (1/2) |  |");
    expect(text).toContain("incomplete: integration failed");
    expect(text).toContain("| apps/empty | - | - |  |");
    expect(text).toContain("| **Total** | 66.7 % (4/6) | 50.0 % (2/4) |  |");
  });
});
