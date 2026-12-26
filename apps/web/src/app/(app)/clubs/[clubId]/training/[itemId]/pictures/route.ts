// SPDX-License-Identifier: AGPL-3.0-only
// Adding a picture to an exercise (P3.13, ADR 0061): the form posts the image
// here (session and CSRF checked, at most 10 MB). The server starts the upload
// in the API, puts the image to the pre-signed link, tells the API that it is
// uploaded, and saves the exercise with the picture last. The browser never
// talks to the storage. If the exercise was saved by someone else since the
// page was opened, nothing is changed.

import { isUuid, TrainingItemSchema } from "@laganda/shared";
import { type NextRequest, NextResponse } from "next/server";

import { CSRF_COOKIE, SESSION_COOKIE } from "../../../../../../../server/cookies.ts";
import { checkCsrf } from "../../../../../../../server/csrf.ts";
import {
  ENHANCED_HEADER,
  formText,
  problem,
  redirectTo,
  siteOrigin,
} from "../../../../../../../server/http.ts";
import {
  apiCaller,
  pictureProblem,
  storePicture,
} from "../../../../../../../server/picture-upload.ts";
import { freshSession, loadSession } from "../../../../../../../server/sessions.ts";
import { trainingBody } from "../../../../../../../server/training-actions.ts";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ clubId: string; itemId: string }> },
): Promise<NextResponse> {
  const { clubId, itemId } = await params;
  if (!isUuid(clubId) || !isUuid(itemId)) return problem("not-found");
  const editor = `/clubs/${clubId}/training/${itemId}/edit`;
  // As the form actions answer (ADR 0055): JSON for the enhanced form.
  const goTo = (path: string) =>
    request.headers.get(ENHANCED_HEADER) === "1"
      ? NextResponse.json({ redirect: path }, { headers: { "cache-control": "no-store" } })
      : redirectTo(path);
  const fail = (code: string) => goTo(`${editor}?error=${code}`);
  const login = () => goTo(`/login?returnTo=${encodeURIComponent(editor)}`);

  const form = await request.formData();
  const loaded = await loadSession(request.cookies.get(SESSION_COOKIE)?.value);
  if (!loaded) return login();
  if (
    !checkCsrf({
      method: "POST",
      origin: request.headers.get("origin"),
      expectedOrigin: siteOrigin(),
      submitted: formText(form, "csrf"),
      cookie: request.cookies.get(CSRF_COOKIE)?.value ?? null,
      session: loaded.record.csrf,
    })
  ) {
    return problem("forbidden", "csrf");
  }
  const session = await freshSession(loaded);
  if (!session) return login();

  const ifVersion = formText(form, "ifVersion");
  const file = form.get("file");
  if (!isUuid(ifVersion)) return fail("item_changed");
  const wrong = pictureProblem(file);
  if (wrong) return fail(wrong);

  const call = apiCaller(request, session.record, `/api/v1/clubs/${clubId}`);
  const read = await call("GET", `/training-items/${itemId}`);
  if (!read.ok) return fail(read.code);
  const item = TrainingItemSchema.parse(read.json);
  if (item.versionId !== ifVersion) return fail("item_changed");

  const stored = await storePicture(call, "/training-pictures", file);
  if ("error" in stored) return fail(stored.error);

  const body = trainingBody(item);
  const saved = await call("PUT", `/training-items/${itemId}`, {
    ...body,
    ifVersion,
    pictures: [
      ...(body.pictures ?? []),
      { id: stored.id, alt: formText(form, "alt").trim().slice(0, 300) || null },
    ],
  });
  return saved.ok ? goTo(`${editor}?saved=1`) : fail(saved.code);
}
