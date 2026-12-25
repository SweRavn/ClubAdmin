// SPDX-License-Identifier: AGPL-3.0-only
// Uploading the hosting organisation's logo (operators): as a club's logo,
// the web server starts the upload in the API, puts the image to the
// pre-signed link and tells the API; the worker checks and draws it again.

import {
  HOSTING_LIMITS,
  HOSTING_LOGO_CONTENT_TYPES,
  type HostingLogoContentType,
} from "@laganda/shared";
import type { NextRequest, NextResponse } from "next/server";

import { apiFetch } from "../../../../../server/api.ts";
import { CSRF_COOKIE, SESSION_COOKIE } from "../../../../../server/cookies.ts";
import { checkCsrf } from "../../../../../server/csrf.ts";
import { formText, problem, redirectTo, siteOrigin } from "../../../../../server/http.ts";
import { freshSession, loadSession } from "../../../../../server/sessions.ts";

export const dynamic = "force-dynamic";

const codeOf = (body: unknown, status: number): string => {
  const { detail, type } = (body ?? {}) as { detail?: unknown; type?: string };
  if (status === 403 && type?.endsWith("#mfa-required")) return "mfa_required";
  return typeof detail === "string" && /^[a-z_]+$/.test(detail) ? detail : "failed";
};
const isPictureType = (type: string): type is HostingLogoContentType =>
  (HOSTING_LOGO_CONTENT_TYPES as readonly string[]).includes(type);

export async function POST(request: NextRequest): Promise<NextResponse> {
  const back = "/ops/hosting";
  const fail = (code: string) => redirectTo(`${back}?error=${encodeURIComponent(code)}#logo`);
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
  if (file.size > HOSTING_LIMITS.logoBytes) return fail("hosting_logo_too_large");
  if (!isPictureType(file.type)) return fail("picture_type_not_allowed");
  const forwardedFor = request.headers.get("x-forwarded-for");
  const uploads = "/api/v1/ops/hosting/logo/uploads";

  const started = await apiFetch(uploads, session.record, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ contentType: file.type, size: file.size }),
    forwardedFor,
  });
  const body = (await started.json().catch(() => null)) as {
    logoId?: unknown;
    uploadUrl?: unknown;
  } | null;
  const { logoId, uploadUrl } = body ?? {};
  if (!started.ok || typeof logoId !== "string" || typeof uploadUrl !== "string") {
    return fail(codeOf(body, started.status));
  }
  // The storage unreachable is a failed upload, never an error page.
  const put = await fetch(uploadUrl, {
    method: "PUT",
    headers: { "content-type": file.type },
    body: Buffer.from(await file.arrayBuffer()),
  }).catch(() => null);
  await put?.body?.cancel();
  if (!put?.ok) return fail("picture_upload_failed");
  const completed = await apiFetch(`${uploads}/${logoId}/complete`, session.record, {
    method: "POST",
    forwardedFor,
  });
  if (!completed.ok) {
    return fail(codeOf(await completed.json().catch(() => null), completed.status));
  }
  return redirectTo(`${back}#logo`);
}
