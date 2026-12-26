// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { attendanceWindow } from "./attendance.ts";

describe("attendanceWindow", () => {
  const start = "2026-10-20T17:00:00+02:00";
  const at = (iso: string) => attendanceWindow(start, 30, Date.parse(iso));

  it("opens an hour before the start and locks days after it", () => {
    expect(at("2026-10-20T13:59:59Z")).toMatchObject({ open: false, locked: false });
    expect(at("2026-10-20T14:00:00Z")).toMatchObject({ open: true, locked: false });
    expect(at("2026-11-19T15:00:00Z")).toMatchObject({ open: true, locked: false });
    expect(at("2026-11-19T15:00:01Z")).toMatchObject({ open: true, locked: true });
    expect(at("2026-10-20T14:00:00Z").opensAt).toBe(Date.parse("2026-10-20T14:00:00Z"));
  });
});
