// SPDX-License-Identifier: AGPL-3.0-only
// After a fresh login: on to Zitadel's page for adding a second factor. That
// page returns to /auth/second-factor/done (the login policy's default).
import { type NextRequest, NextResponse } from "next/server";

import { oidcConfigured, webConfig } from "../../../server/config.ts";
import {
  SECOND_FACTOR_COOKIE,
  secondFactorCookieOptions,
  SESSION_COOKIE,
} from "../../../server/cookies.ts";
import { redirectTo } from "../../../server/http.ts";
import { safeReturnTo } from "../../../server/return-to.ts";
import {
  loginNameOf,
  secondFactorPage,
  secondFactorSetupUrl,
} from "../../../server/second-factor.ts";
import { loadSession } from "../../../server/sessions.ts";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest): Promise<NextResponse> {
  const config = webConfig();
  const returnTo = safeReturnTo(request.nextUrl.searchParams.get("returnTo"), "/me/profile");
  const session = await loadSession(request.cookies.get(SESSION_COOKIE)?.value);
  const loginName = loginNameOf(session?.record.idToken ?? null);
  if (!oidcConfigured(config) || !config.AUTH_ISSUER || !loginName) {
    return redirectTo(secondFactorPage(returnTo));
  }
  const response = NextResponse.redirect(secondFactorSetupUrl(config.AUTH_ISSUER, loginName), 303);
  response.cookies.set(SECOND_FACTOR_COOKIE, returnTo, secondFactorCookieOptions);
  return response;
}
