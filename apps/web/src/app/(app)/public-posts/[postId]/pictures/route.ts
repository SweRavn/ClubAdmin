// SPDX-License-Identifier: AGPL-3.0-only
// Adding a picture to a post (P3.11 part B): as the club's logo, the web
// server starts the upload in the API with the answers about who is in it,
// puts the file to the pre-signed link and tells the API; the worker checks,
// scans and resizes it and removes what the camera wrote.

import {
  isUuid,
  PICTURE_CONTENT_TYPES,
  PICTURE_MAX_BYTES,
  type PictureContentType,
  PostPictureUploadSchema,
  uuidv7,
} from "@laganda/shared";
import type { NextRequest, NextResponse } from "next/server";

import { apiFetch } from "../../../../../server/api.ts";
import { CSRF_COOKIE, SESSION_COOKIE } from "../../../../../server/cookies.ts";
import { checkCsrf } from "../../../../../server/csrf.ts";
import { formText, problem, redirectTo, siteOrigin } from "../../../../../server/http.ts";
import { pictureAnswers } from "../../../../../server/public-post-actions.ts";
import { freshSession, loadSession } from "../../../../../server/sessions.ts";

export const dynamic = "force-dynamic";

const codeOf = (body: unknown, status: number): string => {
  const { detail, type } = (body ?? {}) as { detail?: unknown; type?: string };
  if (status === 403 && type?.endsWith("#mfa-required")) return "mfa_required";
  return typeof detail === "string" && /^[a-z_]+$/.test(detail) ? detail : "failed";
};
const isPictureType = (type: string): type is PictureContentType =>
  (PICTURE_CONTENT_TYPES as readonly string[]).includes(type);

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ postId: string }> },
): Promise<NextResponse> {
  const { postId } = await params;
  if (!isUuid(postId)) return problem("not-found");
  const back = `/public-posts/${postId}`;
  const fail = (code: string) => redirectTo(`${back}?error=${encodeURIComponent(code)}#pictures`);
  const form = await request.formData();
  const loaded = await loadSession(request.cookies.get(SESSION_COOKIE)?.value);
  if (!loaded) return redirectTo(`/login?returnTo=${encodeURIComponent(back)}`);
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
  if (!session) return redirectTo(`/login?returnTo=${encodeURIComponent(back)}`);
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return fail("invalid_input");
  if (file.size > PICTURE_MAX_BYTES) return fail("picture_too_large");
  if (!isPictureType(file.type)) return fail("picture_type_not_allowed");
  const answers = pictureAnswers(form);
  if (!answers) return fail("invalid_input");
  const forwardedFor = request.headers.get("x-forwarded-for");
  const picture = `/api/v1/public-posts/${postId}/pictures/${uuidv7()}`;

  const started = await apiFetch(picture, session.record, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ ...answers, contentType: file.type, size: file.size }),
    forwardedFor,
  });
  const body: unknown = await started.json().catch(() => null);
  if (!started.ok) return fail(codeOf(body, started.status));
  const { upload } = PostPictureUploadSchema.parse(body);
  if (!upload) return fail("failed");
  // The storage unreachable is a failed upload, never an error page.
  const put = await fetch(upload.url, {
    method: "PUT",
    headers: { "content-type": file.type },
    body: Buffer.from(await file.arrayBuffer()),
  }).catch(() => null);
  await put?.body?.cancel();
  if (!put?.ok) return fail("picture_upload_failed");
  const completed = await apiFetch(`${picture}/uploaded`, session.record, {
    method: "POST",
    forwardedFor,
  });
  if (!completed.ok) {
    return fail(codeOf(await completed.json().catch(() => null), completed.status));
  }
  return redirectTo(`${back}#pictures`);
}
