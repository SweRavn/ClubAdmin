// SPDX-License-Identifier: AGPL-3.0-only
// Uploading a profile picture (P3.3, ADR 0061): the form posts the image
// here (session and CSRF checked, at most 10 MB) with whose picture it is
// (the person: oneself or a ward) and, for a club's own picture, the club.
// The server starts the upload in the API, puts the image to the pre-signed
// link and tells the API it is uploaded; the worker then checks, scans and
// resizes it. The browser never talks to the storage, so the pages work
// without client JavaScript. Failures go back with the problem's detail code.

import {
  isUuid,
  PICTURE_CONTENT_TYPES,
  PICTURE_MAX_BYTES,
  type PictureContentType,
} from "@clubadmin/shared";
import { type NextRequest, type NextResponse } from "next/server";

import { apiFetch } from "../../../../../server/api.ts";
import { CSRF_COOKIE, SESSION_COOKIE } from "../../../../../server/cookies.ts";
import { checkCsrf } from "../../../../../server/csrf.ts";
import { formText, problem, redirectTo, siteOrigin } from "../../../../../server/http.ts";
import { safeReturnTo } from "../../../../../server/return-to.ts";
import { freshSession, loadSession } from "../../../../../server/sessions.ts";

export const dynamic = "force-dynamic";

const codeOf = (body: unknown, status: number): string => {
  const detail = (body as { detail?: unknown } | null)?.detail;
  const type = (body as { type?: string } | null)?.type ?? "";
  if (status === 403 && type.endsWith("#mfa-required")) return "mfa_required";
  return typeof detail === "string" && /^[a-z_]+$/.test(detail) ? detail : "failed";
};

const withParam = (path: string, key: string, value: string) =>
  `${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;

const isPictureType = (type: string): type is PictureContentType =>
  (PICTURE_CONTENT_TYPES as readonly string[]).includes(type);

export async function POST(request: NextRequest): Promise<NextResponse> {
  const form = await request.formData();
  const back = safeReturnTo(formText(form, "back"), "/me/profile");
  const fail = (code: string) => redirectTo(withParam(back, "error", code));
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
  const personId = formText(form, "personId");
  const clubId = formText(form, "clubId");
  const file = form.get("file");
  if (!isUuid(personId) || (clubId && !isUuid(clubId))) return fail("invalid_input");
  if (!(file instanceof File) || file.size === 0) return fail("invalid_input");
  if (file.size > PICTURE_MAX_BYTES) return fail("picture_too_large");
  if (!isPictureType(file.type)) return fail("picture_type_not_allowed");
  const forwardedFor = request.headers.get("x-forwarded-for");

  const started = await apiFetch(`/api/v1/people/${personId}/picture/uploads`, session.record, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      contentType: file.type,
      size: file.size,
      ...(clubId ? { clubId } : {}),
    }),
    forwardedFor,
  });
  const body = (await started.json().catch(() => null)) as {
    pictureId?: unknown;
    uploadUrl?: unknown;
  } | null;
  const { pictureId, uploadUrl } = body ?? {};
  if (!started.ok || typeof pictureId !== "string" || typeof uploadUrl !== "string") {
    return fail(codeOf(body, started.status));
  }
  // The storage unreachable is a failed upload, never an error page.
  const put = await fetch(uploadUrl, {
    method: "PUT",
    // fetch sends the buffer's length as content-length (signed in the link).
    headers: { "content-type": file.type },
    body: Buffer.from(await file.arrayBuffer()),
  }).catch(() => null);
  await put?.body?.cancel();
  if (!put?.ok) return fail("picture_upload_failed");
  const completed = await apiFetch(
    `/api/v1/people/${personId}/picture/uploads/${pictureId}/complete`,
    session.record,
    { method: "POST", forwardedFor },
  );
  if (!completed.ok) {
    return fail(codeOf(await completed.json().catch(() => null), completed.status));
  }
  return redirectTo(withParam(back, "picture", "processing"));
}
