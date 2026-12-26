// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { safeReturnTo } from "./return-to.ts";
import {
  addSecondFactorPath,
  loginNameOf,
  secondFactorPage,
  secondFactorSetupUrl,
} from "./second-factor.ts";

const token = (claims: object) =>
  `e30.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.sig`;

describe("adding a second factor", () => {
  it("reads the login name from the ID token", () => {
    expect(loginNameOf(token({ preferred_username: "åsa@example.test" }))).toBe("åsa@example.test");
    expect(loginNameOf(token({ sub: "1" }))).toBeNull();
    expect(loginNameOf("not a token")).toBeNull();
    expect(loginNameOf(null)).toBeNull();
  });

  it("opens Zitadel's page for that account", () => {
    expect(secondFactorSetupUrl("https://auth.example.test", "a+b@example.test")).toBe(
      "https://auth.example.test/ui/v2/login/mfa/set?loginName=a%2Bb%40example.test",
    );
  });

  it("keeps the page to continue to through the login", () => {
    const start = new URL(addSecondFactorPath("/clubs/1/roles?tab=all"), "https://x.test");
    const next = new URL(safeReturnTo(start.searchParams.get("returnTo")), "https://x.test");
    expect(next.pathname).toBe("/auth/second-factor");
    expect(next.searchParams.get("returnTo")).toBe("/clubs/1/roles?tab=all");
    expect(secondFactorPage("/me/profile")).toBe("/me/second-factor");
    expect(secondFactorPage("/a?b=1")).toBe("/me/second-factor?returnTo=%2Fa%3Fb%3D1");
  });
});
