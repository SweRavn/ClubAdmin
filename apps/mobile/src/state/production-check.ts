// SPDX-License-Identifier: AGPL-3.0-only
// While the app is on the test server it asks production whether the person
// still has the right (S.4, ADR 0086 decision 5): GET /me with production's
// login, and nothing else. The login's refresh token changes at every use, so
// the new one is written back to production's own key; a login that has ended
// is left there for production to end as usual, with everything it cleans up.

import { ID_TOKEN_HEADER } from "@laganda/shared";

import { refreshWithZitadel } from "../auth/oidc.ts";
import { secureStorage } from "../auth/secure-storage.ts";
import {
  LoginEndedError,
  PRODUCTION_LOGIN_KEY,
  TokenManager,
  type TokenSet,
} from "../auth/tokens.ts";
import { productionServer, serverState } from "../server.ts";

/** While the app is open; besides that, at each start. */
export const CHECK_EVERY_MS = 24 * 60 * 60_000;
/** Without an answer for so long the app goes back. */
export const UNANSWERED_MS = 7 * 24 * 60 * 60_000;
const TIMEOUT_MS = 20_000;

const createTokens = () =>
  new TokenManager(
    { ...secureStorage, delete: () => Promise.resolve() },
    {
      refresh: (refreshToken) => refreshWithZitadel(refreshToken, productionServer),
      devTokens: () => Promise.reject(new Error("no development logins here")),
    },
    Date.now,
    PRODUCTION_LOGIN_KEY,
  );
/** Made at the first check: only the test server needs it. */
let tokens: TokenManager | null = null;

/** Before the app starts again: a refresh on its way is stored first. */
export const holdProductionLogin = (): Promise<void> => tokens?.hold() ?? Promise.resolve();
export const resumeProductionLogin = (): void => tokens?.resume();

async function askMe(set: TokenSet): Promise<Response> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    return await fetch(`${productionServer.apiUrl}/api/v1/me`, {
      headers: {
        authorization: `Bearer ${set.accessToken}`,
        ...(set.idToken ? { [ID_TOKEN_HEADER]: set.idToken } : {}),
      },
      signal: abort.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/** Whether production says that the person has the right; null when it says nothing. */
export async function askProduction(): Promise<boolean | null> {
  tokens ??= createTokens();
  try {
    if (!tokens.signedIn && !(await tokens.restore())) return false;
    let response = await askMe(await tokens.current());
    if (response.status === 401) response = await askMe(await tokens.renew());
    // Refused with new tokens: the session was ended from elsewhere.
    if (response.status === 401) return false;
    if (!response.ok) return null;
    const me = (await response.json()) as { personId?: unknown; testServer?: unknown } | null;
    return typeof me?.personId === "string" ? me.testServer === true : null;
  } catch (error) {
    return error instanceof LoginEndedError ? false : null;
  }
}

/** Whether the app may stay on the test server. */
export async function mayStay(now: () => number = Date.now): Promise<boolean> {
  const answer = await askProduction();
  if (answer !== null) {
    if (answer) serverState.confirm(now());
    return answer;
  }
  // Also when the phone's clock has been moved far back.
  return Math.abs(now() - serverState.confirmedAt()) <= UNANSWERED_MS;
}
