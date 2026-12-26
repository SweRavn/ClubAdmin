// SPDX-License-Identifier: AGPL-3.0-only
// One version of the club's applet as a JSON file (P3.10), to keep or to give
// to another club. A link (GET: reading only) whose content the API makes;
// failures go back to the applet with the problem's code.

import { isUuid } from "@laganda/shared";
import { type NextRequest, NextResponse } from "next/server";

import { apiFetch } from "../../../../../../../../server/api.ts";
import { SESSION_COOKIE } from "../../../../../../../../server/cookies.ts";
import { problem, redirectTo } from "../../../../../../../../server/http.ts";
import { freshSession, loadSession } from "../../../../../../../../server/sessions.ts";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ clubId: string; appletId: string }> },
): Promise<NextResponse> {
  const { clubId, appletId } = await params;
  const version = request.nextUrl.searchParams.get("version");
  if (!isUuid(clubId) || !isUuid(appletId) || !version || !isUuid(version)) {
    return problem("not-found");
  }
  const back = `/clubs/${clubId}/automations/applets/${appletId}`;
  const loaded = await loadSession(request.cookies.get(SESSION_COOKIE)?.value);
  const session = loaded ? await freshSession(loaded) : null;
  if (!session) return redirectTo(`/login?returnTo=${encodeURIComponent(back)}`);
  const res = await apiFetch(
    `/api/v1/clubs/${clubId}/applets/${appletId}/versions/${version}/manifest`,
    session.record,
    { forwardedFor: request.headers.get("x-forwarded-for") },
  );
  if (!res.ok) return redirectTo(`${back}?error=failed`);
  const manifest = (await res.json()) as { key: string; version: string };
  return new NextResponse(`${JSON.stringify(manifest, null, 2)}\n`, {
    status: 200,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="${manifest.key}-${manifest.version}.json"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
