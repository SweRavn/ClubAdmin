// SPDX-License-Identifier: AGPL-3.0-only
// Starts the real login: authorization code + PKCE with Zitadel. The flow
// (verifier, nonce, return path, invitation) waits in Valkey under the state,
// and a cookie binds it to this browser.

import { localeOf, negotiateLocale } from "@laganda/i18n";
import { type NextRequest, NextResponse } from "next/server";

import { oidcConfigured, webConfig } from "../../../../server/config.ts";
import { FLOW_COOKIE, flowCookieOptions } from "../../../../server/cookies.ts";
import { redirectTo } from "../../../../server/http.ts";
import { client, oidcClient, redirectUri, scopes } from "../../../../server/oidc.ts";
import { allowAuthRequest, clientIp } from "../../../../server/rate-limit.ts";
import { safeReturnTo } from "../../../../server/return-to.ts";
import { isValkeyUnavailable, UNAVAILABLE_PATH, valkey } from "../../../../server/valkey.ts";

export const dynamic = "force-dynamic";

export interface LoginFlow {
  verifier: string;
  nonce: string;
  returnTo: string;
  invitation: string | null;
}

export const flowKey = (state: string) => `bff:auth-flow:${state}`;

export async function GET(request: NextRequest): Promise<NextResponse> {
  const config = webConfig();
  if (!oidcConfigured(config)) return redirectTo("/login?error=not_configured");
  if (!(await allowAuthRequest(clientIp(request.headers), config.AUTH_RATE_LIMIT_MAX))) {
    return redirectTo("/login?error=rate_limited");
  }
  const params = request.nextUrl.searchParams;
  const verifier = client.randomPKCECodeVerifier();
  const state = client.randomState();
  const flow: LoginFlow = {
    verifier,
    nonce: client.randomNonce(),
    returnTo: safeReturnTo(params.get("returnTo")),
    invitation: params.get("invitation")?.slice(0, 200) ?? null,
  };
  try {
    await valkey().set(flowKey(state), JSON.stringify(flow), "EX", 600);
  } catch (error) {
    if (!isValkeyUnavailable(error)) throw error;
    return redirectTo(`${UNAVAILABLE_PATH}?returnTo=/login`);
  }

  const url = client.buildAuthorizationUrl(await oidcClient(config), {
    redirect_uri: redirectUri(config),
    scope: scopes(config),
    code_challenge: await client.calculatePKCECodeChallenge(verifier),
    code_challenge_method: "S256",
    state,
    nonce: flow.nonce,
    // From an invitation: its club's language (JoinActions).
    ui_locales:
      localeOf(params.get("lang")) ??
      negotiateLocale(request.headers.get("accept-language") ?? undefined),
    // Zitadel shows its registration form directly; or the account choice, so
    // a remembered account (e.g. one waiting for its email code) can be left;
    // or the login itself although it has a session, for what needs a recent
    // one (as the app's step-up, ADR 0060).
    ...(params.get("signup") === "1"
      ? { prompt: "create" }
      : params.get("account") === "other"
        ? { prompt: "select_account" }
        : params.get("reauthenticate") === "1"
          ? { prompt: "login", max_age: "0" }
          : {}),
  });
  const response = NextResponse.redirect(url.toString(), 303);
  response.cookies.set(FLOW_COOKIE, state, flowCookieOptions);
  return response;
}
