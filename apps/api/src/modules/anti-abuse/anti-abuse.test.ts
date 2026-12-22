// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";

import { solveChallenge, uuidv7 } from "@clubadmin/shared";
import { describe, expect, it } from "vitest";

import { createdAtOf } from "./anti-abuse.service.ts";
import { Challenges } from "./challenges.ts";
import { publicEmailDomains, registeredDomain } from "./email-domains.ts";
import { addressKey, networkMatcher, parseNetwork } from "./networks.ts";

const sha256 = (data: Uint8Array) =>
  Promise.resolve(new Uint8Array(createHash("sha256").update(data).digest()).buffer);

describe("challenges", () => {
  const challenges = new Challenges({
    key: Buffer.alloc(32, 7),
    bits: 4,
    valkey: undefined,
    namespace: "test",
  });

  it("accept a solution once, within its time and scope", async () => {
    const now = Date.now();
    const solution = await solveChallenge(challenges.issue("POST /clubs|a:1", now), sha256);
    expect(await challenges.redeem(solution, "POST /clubs|a:2", now)).toBe(false);
    expect(await challenges.redeem(solution, "POST /clubs|a:1", now + 5 * 60_000)).toBe(false);
    expect(await challenges.redeem(solution, "POST /clubs|a:1", now + 60_000)).toBe(true);
    expect(await challenges.redeem(solution, "POST /clubs|a:1", now + 60_000)).toBe(false);
  });

  it("refuse numbers that do not solve it, and too few of them", async () => {
    const { token } = challenges.issue("x");
    const solution = await solveChallenge({ token, bits: 4, rounds: 4 }, sha256);
    const numbers = solution.split("~")[1]!.split(".");
    expect(await challenges.redeem(`${token}~${numbers.slice(0, 3).join(".")}`, "x")).toBe(false);
    // One number that is wrong for its round: found by looking for one.
    const wrong = await solveChallenge({ token, bits: 1, rounds: 4 }, sha256);
    if (wrong !== solution) expect(await challenges.redeem(wrong, "x")).toBe(false);
    expect(await challenges.redeem(solution, "x")).toBe(true);
  });
});

describe("email domains", () => {
  it.each([
    ["a@Example.com", "example.com"],
    ["a@mail.example.com", "example.com"],
    ["a@x.example.co.uk", "example.co.uk"],
    ["a@club.se", "club.se"],
    ["nonsense", null],
    ["a@localhost", null],
  ])("%s counts as %s", (email, domain) => {
    expect(registeredDomain(email)).toBe(domain);
  });

  it("the configured list of public providers replaces the built-in one", () => {
    expect(publicEmailDomains([]).has("gmail.com")).toBe(true);
    const own = publicEmailDomains(["Post.example"]);
    expect([own.has("post.example"), own.has("gmail.com")]).toEqual([true, false]);
  });
});

describe("addresses", () => {
  it.each([
    ["192.0.2.1", "192.0.2.1"],
    ["::ffff:192.0.2.1", "192.0.2.1"],
    ["2001:db8::1", "2001:db8:0:0::/64"],
    ["2001:0DB8:1:2:3:4:5:6", "2001:db8:1:2::/64"],
    ["::1", "0:0:0:0::/64"],
  ])("%s counts as %s", (ip, key) => {
    expect(addressKey(ip)).toBe(key);
  });

  it("match listed ranges in both families", () => {
    const listed = networkMatcher(["192.0.2.0/24", "2001:db8::/32"]);
    expect(["192.0.2.9", "192.0.3.9", "2001:db8:5::1", "2001:db9::1", "?"].map(listed)).toEqual([
      true,
      false,
      true,
      false,
      false,
    ]);
  });

  it("parse with a prefix length", () => {
    expect(parseNetwork("192.0.2.1")).toBe("192.0.2.1/32");
    expect(parseNetwork("2001:db8::/32")).toBe("2001:db8::/32");
    for (const bad of ["x", "0.0.0.0/0", "1.2.3.4/", "1.2.3.4/40", "::/8"]) {
      expect(parseNetwork(bad)).toBeNull();
    }
  });
});

it("reads an account's age from its ID", () => {
  expect(Math.abs(createdAtOf(uuidv7()) - Date.now())).toBeLessThan(1_000);
  expect(createdAtOf("5f0c3c1e-9b1d-4b57-9d53-0d3a5b3f7c11")).toBe(0);
});
