// SPDX-License-Identifier: AGPL-3.0-only
// Solves the API's challenge in the browser (S.1), with its own SHA-256.
// Loaded only when there is one to solve.
import { type Challenge, CHALLENGE_SOLUTION_HEADER, solveChallenge } from "@clubadmin/shared";

export const solve = (challenge: Challenge): Promise<string> =>
  solveChallenge(challenge, (data) => crypto.subtle.digest("SHA-256", data));

/** The header for the repeated request. */
export async function solveInBrowser(challenge: Challenge): Promise<Record<string, string>> {
  return { [CHALLENGE_SOLUTION_HEADER]: await solve(challenge) };
}
