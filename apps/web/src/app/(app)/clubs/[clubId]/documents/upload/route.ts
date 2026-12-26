// SPDX-License-Identifier: AGPL-3.0-only
// Uploading to the file archive (P2.2, ADR 0049): the form posts the file
// here (session and CSRF checked, at most 25 MB) with its target: a folder
// (a new file), a file (a new version), an activity's or event's notice, or
// a voucher's receipt or a work's sheet music (P3.5, P3.23: a new file in the
// chosen folder, then attached to the voucher or the work). A group's file
// goes into the chosen folder, or into the group's first one, made here.
// The server starts the upload in the API, puts the file to the pre-signed
// link and tells the API it is uploaded; the worker then scans it. The
// browser never talks to the storage, so the pages work without client
// JavaScript. Failures go back with the problem's detail code.

import { DOCUMENT_MAX_BYTES, documentContentType, isUuid } from "@laganda/shared";
import { type NextRequest, type NextResponse } from "next/server";

import { apiFetch } from "../../../../../../server/api.ts";
import { CSRF_COOKIE, SESSION_COOKIE } from "../../../../../../server/cookies.ts";
import { checkCsrf } from "../../../../../../server/csrf.ts";
import { formText, problem, redirectTo, siteOrigin } from "../../../../../../server/http.ts";
import { safeReturnTo } from "../../../../../../server/return-to.ts";
import { freshSession, loadSession } from "../../../../../../server/sessions.ts";

export const dynamic = "force-dynamic";

const codeOf = (body: unknown, status: number): string => {
  const detail = (body as { detail?: unknown } | null)?.detail;
  const type = (body as { type?: string } | null)?.type ?? "";
  if (status === 403 && type.endsWith("#mfa-required")) return "mfa_required";
  return typeof detail === "string" && /^[a-z_]+$/.test(detail) ? detail : "failed";
};

const withParam = (path: string, key: string, value: string) =>
  `${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;

/** Where the upload starts in the API, per target. */
function startPath(clubId: string, target: string, targetId: string): string | null {
  switch (target) {
    case "folder":
      return `/api/v1/clubs/${clubId}/folders/${targetId}/uploads`;
    case "document":
      return `/api/v1/clubs/${clubId}/documents/${targetId}/versions`;
    case "activity":
      return `/api/v1/activities/${targetId}/attachments/uploads`;
    case "event":
      return `/api/v1/events/${targetId}/attachments/uploads`;
    default:
      return null;
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ clubId: string }> },
): Promise<NextResponse> {
  const { clubId } = await params;
  if (!isUuid(clubId)) return problem("not-found");
  const form = await request.formData();
  const back = safeReturnTo(formText(form, "back"), `/clubs/${clubId}/documents`);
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
  const targetId = formText(form, "targetId");
  const target = formText(form, "target");
  const forwardedFor = request.headers.get("x-forwarded-for");
  // A receipt and sheet music go into a folder of the archive first (the folder's access applies).
  let folderId = formText(form, "folderId");
  const voucherId = target === "voucher" && isUuid(targetId) ? targetId : null;
  const groupId = formText(form, "groupId");
  const work =
    target === "work" && isUuid(targetId) && isUuid(groupId)
      ? {
          path: `/api/v1/groups/${groupId}/works/${targetId}`,
          documentIds: form.getAll("documentId").filter((d) => typeof d === "string" && isUuid(d)),
        }
      : null;
  // A group's own file (its "Files" page): into the folder chosen there, or into its first one.
  const group = target === "group" && isUuid(targetId) ? targetId : null;
  const firstFolder = folderId === "new" ? (work ? groupId : group) : null;
  let path =
    voucherId || work || group
      ? isUuid(folderId)
        ? startPath(clubId, "folder", folderId)
        : null
      : isUuid(targetId)
        ? startPath(clubId, target, targetId)
        : null;
  const file = form.get("file");
  if ((!path && !firstFolder) || !(file instanceof File) || file.size === 0)
    return fail("invalid_input");
  if (file.size > DOCUMENT_MAX_BYTES) return fail("document_too_large");
  const contentType = documentContentType(file.name);
  if (!contentType) return fail("document_type_not_allowed");
  const name = formText(form, "name").slice(0, 200);
  if (firstFolder) {
    // Made with its first file, for the group to read.
    const made = await apiFetch(
      `/api/v1/clubs/${clubId}/groups/${firstFolder}/folders`,
      session.record,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: formText(form, "folderName").slice(0, 100) }),
        forwardedFor,
      },
    );
    const folder = (await made.json().catch(() => null)) as { id?: unknown } | null;
    if (!made.ok || typeof folder?.id !== "string") return fail(codeOf(folder, made.status));
    folderId = folder.id;
    path = startPath(clubId, "folder", folderId);
  }
  if (!path) return fail("invalid_input");

  const started = await apiFetch(path, session.record, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      fileName: file.name.slice(0, 200),
      size: file.size,
      ...(name ? { name } : {}),
      ...(formText(form, "notify") === "true" ? { notify: true } : {}),
    }),
    forwardedFor,
  });
  const body = (await started.json().catch(() => null)) as {
    documentId?: unknown;
    versionId?: unknown;
    uploadUrl?: unknown;
  } | null;
  const { documentId, versionId, uploadUrl } = body ?? {};
  if (
    !started.ok ||
    typeof documentId !== "string" ||
    typeof versionId !== "string" ||
    typeof uploadUrl !== "string"
  ) {
    return fail(codeOf(body, started.status));
  }
  // The storage unreachable is a failed upload, never an error page.
  const put = await fetch(uploadUrl, {
    method: "PUT",
    // fetch sends the buffer's length as content-length (signed in the link).
    headers: { "content-type": contentType },
    body: Buffer.from(await file.arrayBuffer()),
  }).catch(() => null);
  await put?.body?.cancel();
  if (!put?.ok) return fail("document_upload_failed");
  const uploaded = await apiFetch(
    `/api/v1/clubs/${clubId}/documents/${documentId}/versions/${versionId}/uploaded`,
    session.record,
    { method: "POST", forwardedFor },
  );
  if (!uploaded.ok) return fail(codeOf(await uploaded.json().catch(() => null), uploaded.status));
  if (voucherId) {
    const attached = await apiFetch(
      `/api/v1/clubs/${clubId}/accounting/vouchers/${voucherId}/attachments`,
      session.record,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ documentId }),
        forwardedFor,
      },
    );
    if (!attached.ok) {
      return fail(codeOf(await attached.json().catch(() => null), attached.status));
    }
  }
  if (work) {
    const attached = await apiFetch(work.path, session.record, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ documentIds: [...work.documentIds, documentId] }),
      forwardedFor,
    });
    if (!attached.ok) {
      return fail(codeOf(await attached.json().catch(() => null), attached.status));
    }
  }
  return redirectTo(
    withParam(group ? `/clubs/${clubId}/folders/${folderId}` : back, "uploaded", "1"),
  );
}
