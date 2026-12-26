// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { supportPagePath } from "./support.ts";

const ID = "0199a000-0000-7000-8001-000000000001";

describe("supportPagePath", () => {
  it("keeps the kind of page and nothing that says who it was about", () => {
    for (const [address, kept] of [
      ["/", "/"],
      ["/clubs", "/clubs"],
      [`/clubs/${ID}/members/${ID}?q=Anna#x`, "/clubs/:id/members/:id"],
      ["/clubs/find/anna-andersson1", "/clubs/find/:id"],
      ["/clubs/find/Anna", "/clubs/find/:id"],
      ["/clubs/find/a%C3%A5", "/clubs/find/:id"],
      ["/groups/:id/members", "/groups/:id/members"],
      ["/me/family/19850101-1234", "/me/family/:id"],
      ["/schedule/", "/schedule"],
    ] as const) {
      expect(supportPagePath(address), address).toBe(kept);
    }
  });

  it("says nothing about addresses it does not know: tokens, operators, other sites", () => {
    for (const address of [
      null,
      undefined,
      "",
      "/join/secret-token",
      "/a/secret",
      `/ops/clubs/${ID}`,
      "//evil.example/clubs",
      "https://evil.example/clubs",
      "javascript:alert(1)",
      "clubs",
    ]) {
      expect(supportPagePath(address), String(address)).toBeNull();
    }
  });

  it("fits the database's check, however long", () => {
    const long = supportPagePath(`/clubs/${"a/".repeat(500)}`)!;
    expect(long).toMatch(/^\/[a-z0-9/:-]{0,199}$/);
  });
});
