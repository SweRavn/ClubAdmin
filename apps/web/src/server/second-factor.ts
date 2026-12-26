// SPDX-License-Identifier: AGPL-3.0-only
// Adding a second factor (an authenticator app or a security key) happens on
// Zitadel's page. It needs to know which of the accounts in this browser it is
// for: the login name, from the ID token of the login in progress.

/** The login name in an ID token we got from Zitadel ourselves (so it is only decoded here). */
export function loginNameOf(idToken: string | null): string | null {
  const payload = idToken?.split(".")[1];
  if (!payload) return null;
  try {
    const claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      preferred_username?: unknown;
    };
    return typeof claims.preferred_username === "string" ? claims.preferred_username : null;
  } catch {
    return null;
  }
}

/** Zitadel's page where a second factor is chosen and added. */
export function secondFactorSetupUrl(issuer: string, loginName: string): string {
  const url = new URL("/ui/v2/login/mfa/set", issuer);
  url.searchParams.set("loginName", loginName);
  return url.toString();
}

/** Our page about the second factor, which continues to `returnTo`. */
export const secondFactorPage = (returnTo: string) =>
  returnTo === "/me/profile"
    ? "/me/second-factor"
    : `/me/second-factor?returnTo=${encodeURIComponent(returnTo)}`;

/**
 * Logs in (silently when the login at Zitadel is still valid) before Zitadel's
 * page opens: it refuses a login that has expired.
 */
export const addSecondFactorPath = (returnTo: string) =>
  `/auth/login/start?returnTo=${encodeURIComponent(
    `/auth/second-factor?returnTo=${encodeURIComponent(returnTo)}`,
  )}`;
