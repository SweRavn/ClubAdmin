// SPDX-License-Identifier: AGPL-3.0-only
// A purchase claim (P3.9): the form posts here with its receipt files
// (JPEG, PNG or PDF; session and CSRF checked). Everything typed is checked
// first; then each file is uploaded into the club's receipt folder through
// the API (a pre-signed PUT from the server, then "uploaded": the worker
// scans it), and the claim is filed with them. The browser never talks to
// the storage, so the page works without client JavaScript; with it, the
// answer says where to go and the page updates in place (ADR 0055).

import { CASH_DESK_RECEIPT_MAX_BYTES, EXPENSE_CLAIM_MAX_RECEIPTS, isUuid } from "@laganda/shared";
import { type NextRequest, NextResponse } from "next/server";

import { apiFetch } from "../../../../../server/api.ts";
import { receiptContentType } from "../../../../../server/cash-desk-actions.ts";
import { CSRF_COOKIE, SESSION_COOKIE } from "../../../../../server/cookies.ts";
import { checkCsrf } from "../../../../../server/csrf.ts";
import {
  ENHANCED_HEADER,
  formText,
  problem,
  redirectTo as redirectToPage,
  siteOrigin,
} from "../../../../../server/http.ts";
import { purchaseLines } from "../../../../../server/payout-actions.ts";
import { problemCode } from "../../../../../server/problem-code.ts";
import { safeReturnTo } from "../../../../../server/return-to.ts";
import { freshSession, loadSession } from "../../../../../server/sessions.ts";

export const dynamic = "force-dynamic";

const withParam = (path: string, key: string, value: string) =>
  `${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;

export async function POST(request: NextRequest): Promise<NextResponse> {
  const enhanced = request.headers.get(ENHANCED_HEADER) === "1";
  const redirectTo = (path: string) =>
    enhanced
      ? NextResponse.json({ redirect: path }, { headers: { "cache-control": "no-store" } })
      : redirectToPage(path);
  const form = await request.formData();
  const back = safeReturnTo(formText(form, "back"), "/me/expenses");
  const fail = (code: string, field?: string) =>
    redirectTo(
      field
        ? withParam(
            withParam(withParam(back, "error", code), "invalid", "expense-purchase"),
            "fields",
            `${field}:${code === "invalid_input" ? "invalid" : code}`,
          )
        : withParam(back, "error", code),
    );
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
  const clubId = formText(form, "clubId");
  if (!isUuid(clubId)) return fail("invalid_input");
  const groupId = formText(form, "groupId");
  if (groupId && !isUuid(groupId)) return fail("invalid_input", "groupId");
  // Optional; the field is only there when the club has projects.
  const projectId = formText(form, "projectId");
  if (projectId && !isUuid(projectId)) return fail("invalid_input", "projectId");
  const forwardedFor = request.headers.get("x-forwarded-for");
  const post = (path: string, body?: unknown) =>
    apiFetch(path, session.record, {
      method: "POST",
      ...(body === undefined
        ? {}
        : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
      forwardedFor,
    });

  const typed = purchaseLines(form);
  if ("field" in typed) return fail("invalid_input", typed.field);
  const explanation = formText(form, "explanation").trim().slice(0, 1000);
  const files = form
    .getAll("receipt")
    .filter((f): f is File => f instanceof File && f.size > 0)
    .slice(0, EXPENSE_CLAIM_MAX_RECEIPTS);
  if (files.length === 0 && !explanation) return fail("claim_receipt_needed", "receipt");
  for (const file of files) {
    if (file.size > CASH_DESK_RECEIPT_MAX_BYTES) return fail("document_too_large", "receipt");
    if (!receiptContentType(file.name)) return fail("document_type_not_allowed", "receipt");
  }

  const claims = `/api/v1/clubs/${clubId}/expense-claims`;
  const documentIds: string[] = [];
  for (const file of files) {
    const started = await post(`${claims}/receipt-uploads`, {
      fileName: file.name.slice(-200),
      size: file.size,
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
      return fail(problemCode(started.status, body));
    }
    // The storage unreachable is a failed upload, never an error page.
    const put = await fetch(uploadUrl, {
      method: "PUT",
      headers: { "content-type": receiptContentType(file.name)! },
      body: Buffer.from(await file.arrayBuffer()),
    }).catch(() => null);
    await put?.body?.cancel();
    if (!put?.ok) return fail("document_upload_failed");
    const uploaded = await post(`${claims}/receipts/${documentId}/versions/${versionId}/uploaded`);
    if (!uploaded.ok) {
      return fail(problemCode(uploaded.status, await uploaded.json().catch(() => null)));
    }
    documentIds.push(documentId);
  }

  const idempotencyKey = formText(form, "idempotencyKey");
  const res = await post("/api/v1/me/expense-claims", {
    kind: "purchase",
    clubId,
    groupId: groupId || null,
    ...(projectId ? { projectId } : {}),
    lines: typed.lines,
    ...(documentIds.length > 0 ? { receiptDocumentIds: documentIds } : {}),
    ...(explanation ? { explanation } : {}),
    // A repeated post of the same form files one claim.
    ...(isUuid(idempotencyKey) ? { idempotencyKey } : {}),
  });
  if (!res.ok) return fail(problemCode(res.status, await res.json().catch(() => null)));
  return redirectTo(withParam(back, "submitted", "1"));
}
