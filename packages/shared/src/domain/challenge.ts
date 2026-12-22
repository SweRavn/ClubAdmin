// SPDX-License-Identifier: AGPL-3.0-only
// The proof-of-work challenge on suspicious sign-up and joining traffic
// (S.1 part B, ADR 0018). The API answers `challenge-required` with a
// challenge; the client finds one number per round so that the SHA-256 of a
// 64 KB block starts with `bits` zero bits, and repeats the request with the
// numbers. The block is large so that nearly all the work is the platform's
// own SHA-256 (Web Crypto, expo-crypto), which is about as fast on a phone
// as for an attacker: no library and no script engine to outrun. The number
// comes first in the block, so no part of the hash can be computed once.
import { z } from "../zod.ts";

/** Sent with the repeated request: the challenge's token and the numbers found. */
export const CHALLENGE_SOLUTION_HEADER = "x-challenge-solution";
/**
 * "1": the client cannot solve challenges (a web form without JavaScript).
 * A few such requests per hour are let through (RATE_LIMIT_UNCHALLENGED_*).
 */
export const CHALLENGE_UNAVAILABLE_HEADER = "x-challenge-unavailable";

export const CHALLENGE_BLOCK_BYTES = 65_536;
export const CHALLENGE_MAX_BITS = 16;
export const CHALLENGE_ROUNDS = 4;

export const ChallengeSchema = z
  .object({
    /** Opaque, signed by the API; names the difficulty and when it expires. */
    token: z.string().max(300),
    bits: z.number().int().min(1).max(CHALLENGE_MAX_BITS),
    rounds: z.number().int().min(1).max(16),
    expiresAt: z.iso.datetime(),
  })
  .openapi("Challenge");
export type Challenge = z.infer<typeof ChallengeSchema>;

/** The block to hash for a round: round, number, the token, then zeros. */
export function challengeBlock(token: string, round: number): Uint8Array<ArrayBuffer> {
  const block = new Uint8Array(CHALLENGE_BLOCK_BYTES);
  new DataView(block.buffer).setUint32(0, round);
  // The token is ASCII.
  for (let i = 0; i < token.length; i += 1) block[8 + i] = token.charCodeAt(i);
  return block;
}

export function setChallengeNumber(block: Uint8Array, value: number): void {
  new DataView(block.buffer, block.byteOffset).setUint32(4, value);
}

/** Does the hash start with `bits` zero bits? */
export function hasLeadingZeroBits(hash: Uint8Array, bits: number): boolean {
  return new DataView(hash.buffer, hash.byteOffset).getUint32(0) >>> (32 - bits) === 0;
}

export type Sha256 = (data: Uint8Array<ArrayBuffer>) => Promise<ArrayBuffer>;

/** Hashes on their way at a time: the platform hashes outside the script's thread. */
const PARALLEL = 8;

/** Finds the numbers with the platform's SHA-256; the value of CHALLENGE_SOLUTION_HEADER. */
export async function solveChallenge(
  challenge: Pick<Challenge, "token" | "bits" | "rounds">,
  sha256: Sha256,
): Promise<string> {
  const numbers: number[] = [];
  // Far beyond any likely search: a broken hash function must not run for ever.
  const limit = 2 ** challenge.bits * 64;
  for (let round = 0; round < challenge.rounds; round += 1) {
    const blocks = Array.from({ length: PARALLEL }, () => challengeBlock(challenge.token, round));
    let found = -1;
    for (let start = 0; found < 0; start += PARALLEL) {
      if (start > limit) throw new Error("challenge not solved");
      const hashes = await Promise.all(
        blocks.map((block, i) => {
          setChallengeNumber(block, start + i);
          return sha256(block);
        }),
      );
      const hit = hashes.findIndex((h) => hasLeadingZeroBits(new Uint8Array(h), challenge.bits));
      if (hit >= 0) found = start + hit;
    }
    numbers.push(found);
  }
  return `${challenge.token}~${numbers.join(".")}`;
}

/** The parts of a solution header, or null. */
export function parseChallengeSolution(value: string): { token: string; numbers: number[] } | null {
  const match = /^([\w.-]{1,300})~(\d{1,10}(?:\.\d{1,10}){0,15})$/.exec(value);
  if (!match) return null;
  const numbers = match[2]!.split(".").map(Number);
  return numbers.every((n) => n <= 0xffff_ffff) ? { token: match[1]!, numbers } : null;
}

/** The challenge in a problem answer, or null (used by the web and the app). */
export function challengeOf(problem: unknown): Challenge | null {
  const parsed = ChallengeSchema.safeParse(
    (problem as { challenge?: unknown } | null | undefined)?.challenge,
  );
  return parsed.success ? parsed.data : null;
}
