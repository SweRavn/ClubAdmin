// SPDX-License-Identifier: AGPL-3.0-only
// Login with Zitadel: authorization code + PKCE in the system browser
// (ASWebAuthenticationSession / Custom Tabs), refresh with rotation,
// revocation and ending the identity-provider session at logout.

import {
  AuthRequest,
  type DiscoveryDocument,
  exchangeCodeAsync,
  fetchDiscoveryAsync,
  makeRedirectUri,
  Prompt,
  refreshAsync,
  ResponseType,
  revokeAsync,
  TokenError,
  type TokenResponse,
  TokenTypeHint,
} from "expo-auth-session";
import Constants from "expo-constants";
import * as WebBrowser from "expo-web-browser";

import type { ServerAddresses } from "../../app.config.ts";
import { appConfig } from "../config.ts";
import { LoginEndedError, type TokenSet } from "./tokens.ts";

/** By issuer: on the test server the app also asks production's (S.4). */
const discoveries = new Map<string, Promise<DiscoveryDocument>>();
function discover(issuer = appConfig.authIssuer): Promise<DiscoveryDocument> {
  const known = discoveries.get(issuer);
  if (known) return known;
  const asked = fetchDiscoveryAsync(issuer).catch((error: unknown) => {
    discoveries.delete(issuer);
    throw error;
  });
  discoveries.set(issuer, asked);
  return asked;
}

const scheme = () => {
  const value = Constants.expoConfig?.scheme;
  return (Array.isArray(value) ? value[0] : value) ?? "laganda";
};

export const redirectUri = () => makeRedirectUri({ scheme: scheme(), path: "auth/callback" });
export const postLogoutRedirectUri = () =>
  makeRedirectUri({ scheme: scheme(), path: "auth/logout" });

/** Scopes as the web app asks for them: identity, a refresh token, the project as audience. */
export function scopes(projectId: string): string[] {
  const base = ["openid", "profile", "email", "offline_access"];
  return projectId ? [...base, `urn:zitadel:iam:org:project:id:${projectId}:aud`] : base;
}

export function tokenSetOf(response: TokenResponse, now = Date.now()): TokenSet {
  return {
    accessToken: response.accessToken,
    idToken: response.idToken ?? null,
    expiresAt: now + (response.expiresIn ?? 600) * 1000,
  };
}

export type SignInResult =
  { kind: "success"; tokens: TokenSet; refreshToken: string } | { kind: "cancelled" };

/**
 * Signs in with Zitadel. `reauthenticate` (step-up, ADR 0060): the person
 * signs in again even with a session in the browser (`prompt=login`,
 * `max_age=0`), with every factor they have set up, so the new tokens carry
 * a fresh `auth_time` and, for someone with a second factor, `mfa`.
 */
export async function signInWithZitadel(
  options: { reauthenticate?: boolean } = {},
): Promise<SignInResult> {
  const doc = await discover();
  const request = new AuthRequest({
    clientId: appConfig.authClientId,
    redirectUri: redirectUri(),
    scopes: scopes(appConfig.authProjectId),
    responseType: ResponseType.Code,
    usePKCE: true,
    ...(options.reauthenticate ? { prompt: Prompt.Login, extraParams: { max_age: "0" } } : {}),
  });
  const result = await request.promptAsync(doc);
  if (result.type !== "success") {
    if (result.type === "error") throw result.error ?? new Error("login failed");
    return { kind: "cancelled" };
  }
  const response = await exchangeCodeAsync(
    {
      clientId: appConfig.authClientId,
      code: result.params.code ?? "",
      redirectUri: redirectUri(),
      extraParams: request.codeVerifier ? { code_verifier: request.codeVerifier } : {},
    },
    doc,
  );
  if (!response.refreshToken) throw new Error("no refresh token (offline_access)");
  return { kind: "success", tokens: tokenSetOf(response), refreshToken: response.refreshToken };
}

/** With the server that gave the refresh token: the chosen one unless said otherwise. */
export async function refreshWithZitadel(
  refreshToken: string,
  { authIssuer, authClientId, authProjectId }: ServerAddresses = appConfig,
): Promise<{ tokens: TokenSet; refreshToken: string | null }> {
  const doc = await discover(authIssuer);
  try {
    const response = await refreshAsync(
      { clientId: authClientId, refreshToken, scopes: scopes(authProjectId) },
      doc,
    );
    return { tokens: tokenSetOf(response), refreshToken: response.refreshToken ?? null };
  } catch (error) {
    // invalid_grant: revoked (session ended in /me/sessions), expired or already used.
    if (error instanceof TokenError && error.code === "invalid_grant") throw new LoginEndedError();
    throw error;
  }
}

/** Logout at Zitadel: revoke the refresh token and end the browser session. Best effort. */
export async function signOutOfZitadel(refreshToken: string | null, idTokenHint: string | null) {
  const doc = await discover().catch(() => null);
  if (!doc) return;
  if (refreshToken && doc.revocationEndpoint) {
    await revokeAsync(
      {
        token: refreshToken,
        clientId: appConfig.authClientId,
        tokenTypeHint: TokenTypeHint.RefreshToken,
      },
      doc,
    ).catch(() => undefined);
  }
  if (doc.endSessionEndpoint) {
    const url = new URL(doc.endSessionEndpoint);
    url.searchParams.set("client_id", appConfig.authClientId);
    url.searchParams.set("post_logout_redirect_uri", postLogoutRedirectUri());
    if (idTokenHint) url.searchParams.set("id_token_hint", idTokenHint);
    await WebBrowser.openAuthSessionAsync(url.toString(), postLogoutRedirectUri()).catch(
      () => undefined,
    );
  }
}
