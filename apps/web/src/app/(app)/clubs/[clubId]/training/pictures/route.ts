// SPDX-License-Identifier: AGPL-3.0-only
// A picture for an exercise's texts (P3.28, ADR 0088): the text editor posts
// the image here and gets its ID for the text. The exercise has the picture
// when it is saved with it; one that is never saved is cleaned up like every
// other upload without an exercise. Session and CSRF checked; at most 10 MB.

import { isUuid } from "@laganda/shared";
import { type NextRequest, NextResponse } from "next/server";

import { CSRF_COOKIE, SESSION_COOKIE } from "../../../../../../server/cookies.ts";
import { checkCsrf } from "../../../../../../server/csrf.ts";
import { formText, problem, siteOrigin } from "../../../../../../server/http.ts";
import { apiCaller, storePicture } from "../../../../../../server/picture-upload.ts";
import { freshSession, loadSession } from "../../../../../../server/sessions.ts";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ clubId: string }> },
): Promise<NextResponse> {
  const { clubId } = await params;
  if (!isUuid(clubId)) return problem("not-found");
  const form = await request.formData();
  const loaded = await loadSession(request.cookies.get(SESSION_COOKIE)?.value);
  if (!loaded) return problem("unauthenticated");
  if (
    !checkCsrf({
      method: "POST",
      origin: request.headers.get("origin"),
      expectedOrigin: siteOrigin(),
      submitted: formText(form, "csrf"),
      cookie: request.cookies.get(CSRF_COOKIE)?.value ?? null,
      session: loaded.record.csrf,
    })
  )
    return problem("forbidden", "csrf");
  const session = await freshSession(loaded);
  if (!session) return problem("unauthenticated");
  const stored = await storePicture(
    apiCaller(request, session.record, `/api/v1/clubs/${clubId}`),
    "/training-pictures",
    form.get("file"),
  );
  return NextResponse.json("id" in stored ? { pictureId: stored.id } : { error: stored.error }, {
    status: "id" in stored ? 201 : 422,
    headers: { "cache-control": "no-store" },
  });
}
