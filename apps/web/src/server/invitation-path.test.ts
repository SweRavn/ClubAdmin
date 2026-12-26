// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { invitationInPath, langInPath } from "./invitation-path.ts";

describe("invitationInPath", () => {
  it.each([
    ["/join/abc?proof=none", { kind: "token", secret: "abc", proof: "none" }],
    ["/join?code=ab%20cd-12", { kind: "code", secret: "ABCD12", proof: undefined }],
    [`/guardian-invitations/${"g".repeat(30)}`, { kind: "guardian", secret: "g".repeat(30) }],
    ["/join", null],
    [`/join/${"x".repeat(101)}`, null],
    ["/guardian-invitations/short", null],
    ["/join/%E0%A4%A", { kind: "token", secret: "%E0%A4%A", proof: undefined }],
    ["/clubs/x?code=1", null],
  ])("%s", (path, expected) => {
    expect(invitationInPath(path)).toEqual(expected);
  });
});

describe("langInPath", () => {
  it("is read on the login and the profile only", () => {
    expect(langInPath("/login?returnTo=%2Fjoin%2Fabc&lang=nb")).toBe("nb");
    expect(langInPath("/me/profile?next=%2Fjoin%2Fabc&lang=sv-SE")).toBe("sv");
    expect(langInPath("/login?lang=xx")).toBeNull();
    expect(langInPath("/clubs?lang=sv")).toBeNull();
  });
});
