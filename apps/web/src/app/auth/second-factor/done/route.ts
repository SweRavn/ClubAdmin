// SPDX-License-Identifier: AGPL-3.0-only
// Where Zitadel's pages lead when no login is waiting (defaultRedirectUri in
// infra/zitadel/laganda.json): back to our page about the second factor when
// that is what was being done, otherwise home.
import type { NextRequest, NextResponse } from "next/server";

import { SECOND_FACTOR_COOKIE } from "../../../../server/cookies.ts";
import { redirectTo } from "../../../../server/http.ts";
import { safeReturnTo } from "../../../../server/return-to.ts";
import { secondFactorPage } from "../../../../server/second-factor.ts";

export const dynamic = "force-dynamic";

export function GET(request: NextRequest): NextResponse {
  const returnTo = request.cookies.get(SECOND_FACTOR_COOKIE)?.value;
  if (returnTo === undefined) return redirectTo("/");
  const response = redirectTo(secondFactorPage(safeReturnTo(returnTo, "/me/profile")));
  response.cookies.delete({ name: SECOND_FACTOR_COOKIE, path: "/", secure: true });
  return response;
}
