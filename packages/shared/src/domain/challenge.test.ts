// SPDX-License-Identifier: AGPL-3.0-only
import { createHash } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  challengeBlock,
  challengeOf,
  hasLeadingZeroBits,
  parseChallengeSolution,
  setChallengeNumber,
  solveChallenge,
} from "./challenge.ts";

const hash = (data: Uint8Array) => new Uint8Array(createHash("sha256").update(data).digest());

describe("the proof-of-work challenge", () => {
  it("is solved with one number per round", async () => {
    const challenge = { token: "1.abc.5.6.3.x_-", bits: 6, rounds: 3 };
    const solution = await solveChallenge(challenge, (data) => Promise.resolve(hash(data).buffer));
    const { token, numbers } = parseChallengeSolution(solution)!;
    expect(token).toBe(challenge.token);
    expect(numbers).toHaveLength(3);
    for (const [round, number] of numbers.entries()) {
      const block = challengeBlock(token, round);
      setChallengeNumber(block, number);
      expect(hasLeadingZeroBits(hash(block), 6)).toBe(true);
    }
  });

  it("gives up with a hash that never fits", async () => {
    const never = () => Promise.resolve(new Uint8Array(32).fill(255).buffer);
    await expect(solveChallenge({ token: "t", bits: 1, rounds: 1 }, never)).rejects.toThrow();
  });

  it("counts leading zero bits", () => {
    const bytes = Uint8Array.of(0, 0b0001_0000, 0, 0);
    expect([1, 8, 11, 12].map((bits) => hasLeadingZeroBits(bytes, bits))).toEqual([
      true,
      true,
      true,
      false,
    ]);
  });

  it("refuses malformed solutions and problems without a challenge", () => {
    for (const bad of ["", "a~", "a~1.x", "a b~1", "a~99999999999", "a~4294967296", "~1"]) {
      expect(parseChallengeSolution(bad)).toBeNull();
    }
    expect(challengeOf(null)).toBeNull();
    expect(challengeOf({ challenge: { token: 1 } })).toBeNull();
  });
});
