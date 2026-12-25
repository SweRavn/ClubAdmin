// SPDX-License-Identifier: AGPL-3.0-only
// Opening a stored file (P3.9: a claim's receipt, a payment's receipt): the
// API checks who asks and signs a short-lived link on the storage's own
// domain; the browser is sent there. `?back=` is the page an error returns to.

import { type NextRequest, type NextResponse } from "next/server";

import { apiFetch } from "./api.ts";
import { SESSION_COOKIE } from "./cookies.ts";
import { problem, redirectTo } from "./http.ts";
import { problemCode } from "./problem-code.ts";
import { safeReturnTo } from "./return-to.ts";
import { freshSession, loadSession } from "./sessions.ts";

export async function sendToSignedFile(
  request: NextRequest,
  apiPath: string,
  fallback: string,
): Promise<NextResponse> {
  const back = safeReturnTo(request.nextUrl.searchParams.get("back") ?? "", fallback);
  const loaded = await loadSession(request.cookies.get(SESSION_COOKIE)?.value);
  const session = loaded ? await freshSession(loaded) : null;
  if (!session) return redirectTo(`/login?returnTo=${encodeURIComponent(back)}`);
  const res = await apiFetch(apiPath, session.record, {
    onBehalfOf: session.record.viewingAs ?? null,
    forwardedFor: request.headers.get("x-forwarded-for"),
  });
  const body = (await res.json().catch(() => null)) as { url?: unknown } | null;
  if (res.ok && typeof body?.url === "string") return redirectTo(body.url, 302);
  if (res.status === 404) return problem("not-found");
  return redirectTo(
    `${back}${back.includes("?") ? "&" : "?"}error=${problemCode(res.status, body)}`,
  );
}
