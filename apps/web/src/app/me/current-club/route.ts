// SPDX-License-Identifier: AGPL-3.0-only
// "Alla föreningar" in the club switcher: the menu without a club, until a
// club is chosen again. The only way there, so nobody loses the club's menu
// without asking for it.

import { type NextRequest, type NextResponse } from "next/server";

import { CSRF_COOKIE, SESSION_COOKIE } from "../../../server/cookies.ts";
import { checkCsrf } from "../../../server/csrf.ts";
import { formText, problem, redirectTo, siteOrigin } from "../../../server/http.ts";
import { rememberAllClubs } from "../../../server/last-club.ts";
import { loadSession } from "../../../server/sessions.ts";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await loadSession(request.cookies.get(SESSION_COOKIE)?.value);
  if (!session) return redirectTo("/login");
  const form = await request.formData();
  if (
    !checkCsrf({
      method: "POST",
      origin: request.headers.get("origin"),
      expectedOrigin: siteOrigin(),
      submitted: formText(form, "csrf"),
      cookie: request.cookies.get(CSRF_COOKIE)?.value ?? null,
      session: session.record.csrf,
    })
  ) {
    return problem("forbidden", "csrf");
  }
  await rememberAllClubs(session.record);
  return redirectTo("/");
}
