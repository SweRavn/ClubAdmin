// SPDX-License-Identifier: AGPL-3.0-only
// A team cash desk's receipt (P3.8): the API checks that the caller reads
// the desk and signs a short-lived link on the storage's own domain; the
// browser is sent there. Receipts are never in the archive's lists.

import { isUuid } from "@clubadmin/shared";
import { type NextRequest, type NextResponse } from "next/server";

import { apiFetch } from "../../../../../../../../server/api.ts";
import { SESSION_COOKIE } from "../../../../../../../../server/cookies.ts";
import { problem, redirectTo } from "../../../../../../../../server/http.ts";
import { safeReturnTo } from "../../../../../../../../server/return-to.ts";
import { freshSession, loadSession } from "../../../../../../../../server/sessions.ts";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ clubId: string; deskId: string; documentId: string }> },
): Promise<NextResponse> {
  const { clubId, deskId, documentId } = await params;
  if (!isUuid(clubId) || !isUuid(deskId) || !isUuid(documentId)) return problem("not-found");
  const back = safeReturnTo(
    request.nextUrl.searchParams.get("back") ?? "",
    `/clubs/${clubId}/cash-desks`,
  );
  const loaded = await loadSession(request.cookies.get(SESSION_COOKIE)?.value);
  const session = loaded ? await freshSession(loaded) : null;
  if (!session) return redirectTo(`/login?returnTo=${encodeURIComponent(back)}`);
  const res = await apiFetch(
    `/api/v1/clubs/${clubId}/cash-desks/${deskId}/receipts/${documentId}/download`,
    session.record,
    { forwardedFor: request.headers.get("x-forwarded-for") },
  );
  const body = (await res.json().catch(() => null)) as { url?: unknown; detail?: unknown } | null;
  if (res.ok && typeof body?.url === "string") return redirectTo(body.url, 302);
  if (res.status === 404) return problem("not-found");
  const code =
    typeof body?.detail === "string" && /^[a-z_]+$/.test(body.detail) ? body.detail : "failed";
  return redirectTo(`${back}${back.includes("?") ? "&" : "?"}error=${code}`);
}
