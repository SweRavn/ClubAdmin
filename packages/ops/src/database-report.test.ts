// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { formatDatabaseReport, reportOptions } from "./database-report.ts";

describe("the database report", () => {
  const env = new Map([["DATABASE_URL", "postgresql://laganda_app@db/laganda"]]);

  it("reads its options", () => {
    expect(reportOptions(env, [])).toMatchObject({ days: 7, top: 10, plans: true });
    expect(
      reportOptions(env, ["--days", "30", "--unused-since", "2026-10-01", "--no-plans"]),
    ).toMatchObject({ days: 30, unusedSince: "2026-10-01", plans: false });
    expect(() => reportOptions(env, ["--days", "0"])).toThrow("--days");
    expect(() => reportOptions(env, ["--unused-since", "last week"])).toThrow("--unused-since");
    expect(() => reportOptions(new Map(), [])).toThrow("DATABASE_URL");
  });

  it("says so before the first night", () => {
    expect(
      formatDatabaseReport({
        period: null,
        statements: [],
        unused: { since: null, indexes: [] },
        tables: [],
      }),
    ).toMatch(/^No statistics yet/);
  });

  it("is readable text", () => {
    const text = formatDatabaseReport({
      period: { from: "2026-12-19", to: "2026-12-25", days: 7 },
      statements: [
        {
          queryId: "-42",
          role: "laganda_app",
          text: "SELECT id FROM people WHERE id = $1",
          calls: 12_000,
          totalMs: 90_000,
          pages: 60_000,
          share: 0.425,
          slowerDays: 2,
          morePagesDays: 0,
          plan: ["Index Scan using people_pkey on people", "  Index Cond: (id = $1)"],
          noPlan: null,
        },
        {
          queryId: "7",
          role: null,
          text: null,
          calls: 1,
          totalMs: 3,
          pages: 1,
          share: 0,
          slowerDays: 0,
          morePagesDays: 0,
          plan: null,
          noPlan: "its text is not complete",
        },
      ],
      unused: {
        since: "2026-09-27",
        indexes: [{ name: "public.x_idx", table: "public.x", sizeBytes: 3 * 1024 * 1024 }],
      },
      tables: [{ name: "public.y", scans: 3, rowsRead: 90_000, liveRows: 30_000, sizeBytes: 8192 }],
    });
    expect(text).toMatchInlineSnapshot(`
      "The database, 2026-12-19 to 2026-12-25 (7 day(s) with figures)

      THE DEAREST STATEMENTS
      1. 42.5 % of the time: 90.0 s in 12,000 calls, 7.50 ms and 5.00 pages per call (laganda_app, -42)
         ! three times slower than usual on 2 day(s)
           SELECT id FROM people WHERE id = $1
         Plan, without values:
           Index Scan using people_pkey on people
             Index Cond: (id = $1)

      2. 0.0 % of the time: 3 ms in 1 calls, 3.00 ms and 1.00 pages per call (?, 7)
           (text not stored)
         No plan: its text is not complete.

      INDEXES NOBODY HAS USED since 2026-09-27
         Some are used once a year, or only when something is deleted. Ask why it is there first.
            3.0 MB  public.x_idx (on public.x)

      LARGE TABLES READ FROM END TO END
         public.y: 3 times, 90,000 rows read (30,000 rows, 8 kB)"
    `);
  });
});
