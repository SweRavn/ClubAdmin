// SPDX-License-Identifier: AGPL-3.0-only
// A spoken note's recording (P3.22 part B), as the player on the match page
// asks for it: the API checks that the caller may hear it and signs a
// short-lived link on the storage's own domain; the browser is sent there.

import { isUuid } from "@laganda/shared";
import { type NextRequest, type NextResponse } from "next/server";

import { apiFetch } from "../../../../../../../server/api.ts";
import { SESSION_COOKIE } from "../../../../../../../server/cookies.ts";
import { problem, redirectTo } from "../../../../../../../server/http.ts";
import { freshSession, loadSession } from "../../../../../../../server/sessions.ts";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ activityId: string; noteId: string }> },
): Promise<NextResponse> {
  const { activityId, noteId } = await params;
  if (!isUuid(activityId) || !isUuid(noteId)) return problem("not-found");
  const loaded = await loadSession(request.cookies.get(SESSION_COOKIE)?.value);
  const session = loaded ? await freshSession(loaded) : null;
  if (!session) return problem("unauthenticated");
  const res = await apiFetch(
    `/api/v1/activities/${activityId}/match/notes/${noteId}/audio`,
    session.record,
    { forwardedFor: request.headers.get("x-forwarded-for") },
  );
  const body = (await res.json().catch(() => null)) as { url?: unknown } | null;
  return res.ok && typeof body?.url === "string" ? redirectTo(body.url, 302) : problem("not-found");
}
