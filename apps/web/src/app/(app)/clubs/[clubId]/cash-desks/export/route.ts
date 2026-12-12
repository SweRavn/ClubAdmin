// SPDX-License-Identifier: AGPL-3.0-only
// The team cash desks' entries as CSV (P3.8): every desk, or one, for a
// period, without names. A link (GET: reading only) whose file the API
// makes; failures go back to the overview with the problem's code.

import { isUuid } from "@clubadmin/shared";
import { type NextRequest, NextResponse } from "next/server";

import { apiFetch } from "../../../../../../server/api.ts";
import { SESSION_COOKIE } from "../../../../../../server/cookies.ts";
import { problem, redirectTo } from "../../../../../../server/http.ts";
import { freshSession, loadSession } from "../../../../../../server/sessions.ts";

export const dynamic = "force-dynamic";

const isDate = (value: string | null): value is string =>
  value !== null && /^\d{4}-\d{2}-\d{2}$/.test(value);

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ clubId: string }> },
): Promise<NextResponse> {
  const { clubId } = await params;
  if (!isUuid(clubId)) return problem("not-found");
  const back = `/clubs/${clubId}/cash-desks`;
  const loaded = await loadSession(request.cookies.get(SESSION_COOKIE)?.value);
  const session = loaded ? await freshSession(loaded) : null;
  if (!session) return redirectTo(`/login?returnTo=${encodeURIComponent(back)}`);
  const from = request.nextUrl.searchParams.get("from");
  const to = request.nextUrl.searchParams.get("to");
  const deskId = request.nextUrl.searchParams.get("deskId");
  if (!isDate(from) || !isDate(to)) return redirectTo(`${back}?error=invalid_input`);
  const query = new URLSearchParams({ from, to });
  if (deskId && isUuid(deskId)) query.set("deskId", deskId);
  const res = await apiFetch(`/api/v1/clubs/${clubId}/cash-desks/export?${query}`, session.record, {
    forwardedFor: request.headers.get("x-forwarded-for"),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { detail?: unknown } | null;
    const detail = body?.detail;
    const code = typeof detail === "string" && /^[a-z_]+$/.test(detail) ? detail : "failed";
    return redirectTo(`${back}?error=${code}`);
  }
  return new NextResponse(Buffer.from(await res.arrayBuffer()), {
    status: 200,
    headers: {
      "content-type": "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="cash-desks-${from}-${to}.csv"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
