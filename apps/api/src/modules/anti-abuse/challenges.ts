// SPDX-License-Identifier: AGPL-3.0-only
// Issuing and checking proof-of-work challenges (S.1 part B; the puzzle is
// in packages/shared, domain/challenge.ts). A challenge is a signed token:
// nothing is stored until it is used. It is bound to the route and the
// account it was issued for, lives five minutes and works once.

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import {
  type Challenge,
  CHALLENGE_ROUNDS,
  challengeBlock,
  hasLeadingZeroBits,
  parseChallengeSolution,
  setChallengeNumber,
} from "@clubadmin/shared";

import type { ValkeyClient } from "../../platform/infra/valkey.ts";

const LIFETIME_MS = 5 * 60_000;

export class Challenges {
  private readonly key: Buffer;
  private readonly bits: number;
  private readonly valkey: ValkeyClient;
  private readonly prefix: string;
  /** Used tokens and when they expire, without Valkey (one instance). */
  private readonly used = new Map<string, number>();

  constructor(options: { key: Buffer; bits: number; valkey: ValkeyClient; namespace: string }) {
    this.key = options.key;
    this.bits = options.bits;
    this.valkey = options.valkey;
    this.prefix = `${options.namespace}:challenge-used:`;
  }

  /** `scope`: what the solution is good for (route and account). */
  issue(scope: string, now = Date.now()): Challenge {
    const expires = now + LIFETIME_MS;
    const body = `1.${randomBytes(12).toString("base64url")}.${expires}.${this.bits}.${CHALLENGE_ROUNDS}`;
    return {
      token: `${body}.${this.sign(body, scope)}`,
      bits: this.bits,
      rounds: CHALLENGE_ROUNDS,
      expiresAt: new Date(expires).toISOString(),
    };
  }

  /** Checks a solution header and uses it up. */
  async redeem(header: string, scope: string, now = Date.now()): Promise<boolean> {
    const solution = parseChallengeSolution(header);
    if (!solution) return false;
    const { token, numbers } = solution;
    const parts = token.split(".");
    if (parts.length !== 6) return false;
    const [, id = "", expires, bits, rounds, signature = ""] = parts;
    // The signature first: the hashes below are only spent on our own tokens.
    const expected = Buffer.from(this.sign(parts.slice(0, 5).join("."), scope));
    const given = Buffer.from(signature);
    if (expected.length !== given.length || !timingSafeEqual(expected, given)) return false;
    if (Number(expires) <= now || numbers.length !== Number(rounds)) return false;
    for (const [round, number] of numbers.entries()) {
      const block = challengeBlock(token, round);
      setChallengeNumber(block, number);
      if (!hasLeadingZeroBits(createHash("sha256").update(block).digest(), Number(bits))) {
        return false;
      }
    }
    return this.useOnce(id, Number(expires), now);
  }

  private async useOnce(id: string, expires: number, now: number): Promise<boolean> {
    if (!this.valkey) {
      for (const [key, until] of this.used) if (until <= now) this.used.delete(key);
      if (this.used.has(id)) return false;
      this.used.set(id, expires);
      return true;
    }
    try {
      const ttl = Math.max(1, expires - now);
      return (await this.valkey.set(`${this.prefix}${id}`, "1", "PX", ttl, "NX")) === "OK";
    } catch {
      // As the rate limits: an outage of Valkey stops nobody (docs/security.md).
      return true;
    }
  }

  private sign(body: string, scope: string): string {
    return createHmac("sha256", this.key).update(`${body}|${scope}`).digest("base64url");
  }
}
