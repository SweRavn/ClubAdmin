// SPDX-License-Identifier: AGPL-3.0-only
// The club's fee invoices or payments as CSV (P3.10) for a period, with IDs
// and never names. A link (GET: reading only) whose file the API
// makes; failures go back to the overview with the problem's code.

import { FEE_EXPORT_KINDS, isUuid } from "@laganda/shared";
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
  const back = `/clubs/${clubId}/fees/invoices`;
  const loaded = await loadSession(request.cookies.get(SESSION_COOKIE)?.value);
  const session = loaded ? await freshSession(loaded) : null;
  if (!session) return redirectTo(`/login?returnTo=${encodeURIComponent(back)}`);
  const from = request.nextUrl.searchParams.get("from");
  const to = request.nextUrl.searchParams.get("to");
  const kind = FEE_EXPORT_KINDS.find((k) => k === request.nextUrl.searchParams.get("kind"));
  if (!isDate(from) || !isDate(to) || !kind) return redirectTo(`${back}?error=invalid_input`);
  const query = new URLSearchParams({ from, to, kind });
  const res = await apiFetch(`/api/v1/clubs/${clubId}/fees/export?${query}`, session.record, {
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
      "content-disposition": `attachment; filename="${kind}-${from}-${to}.csv"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
