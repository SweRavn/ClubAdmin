// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { parseWebConfig } from "./config.ts";
import { securityTxt } from "./security-txt.ts";

const now = new Date("2026-12-23T12:00:00Z");

describe("security.txt (RFC 9116)", () => {
  it("names GitHub's private reporting and the operator", () => {
    const config = parseWebConfig({
      NODE_ENV: "test",
      PUBLIC_WEB_URL: "https://club.example",
      SOURCE_URL: "https://github.com/example/fork/",
      OPERATOR_CONTACT_EMAIL: "ops@club.example",
    });
    expect(securityTxt(config, now).split("\n")).toEqual([
      "Contact: https://github.com/example/fork/security/advisories/new",
      "Contact: mailto:ops@club.example",
      "Expires: 2027-06-21T12:00:00.000Z",
      "Preferred-Languages: sv, en",
      "Canonical: https://club.example/.well-known/security.txt",
      "Policy: https://github.com/example/fork/security/policy",
      "",
    ]);
  });

  it("always has a contact", () => {
    const config = parseWebConfig({ NODE_ENV: "test", SOURCE_URL: "https://git.example/laganda" });
    expect(securityTxt(config, now)).toContain("Contact: https://git.example/laganda\n");
  });
});
