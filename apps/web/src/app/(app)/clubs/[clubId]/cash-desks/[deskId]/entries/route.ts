// SPDX-License-Identifier: AGPL-3.0-only
// Recording a deposit or a cost in a team cash desk (P3.8), or adding a
// receipt to an entry later (`entryId`). The form posts here with its
// receipt files (JPEG, PNG or PDF; session and CSRF checked): each file is
// uploaded into the desk's receipt folder through the API (a pre-signed
// PUT from the server, then "uploaded": the worker scans it), and then the
// entry is recorded with the receipts, or the receipts attached. The
// browser never talks to the storage, so the page works without client
// JavaScript. Failures go back with the problem's detail code.

import { CASH_DESK_RECEIPT_MAX_BYTES, CASH_DESK_RECEIPTS_MAX, isUuid } from "@laganda/shared";
import { type NextRequest, type NextResponse } from "next/server";

import { parseAmount } from "../../../../../../../server/accounting-actions.ts";
import { apiFetch } from "../../../../../../../server/api.ts";
import { receiptContentType } from "../../../../../../../server/cash-desk-actions.ts";
import { CSRF_COOKIE, SESSION_COOKIE } from "../../../../../../../server/cookies.ts";
import { checkCsrf } from "../../../../../../../server/csrf.ts";
import { formText, problem, redirectTo, siteOrigin } from "../../../../../../../server/http.ts";
import { safeReturnTo } from "../../../../../../../server/return-to.ts";
import { freshSession, loadSession } from "../../../../../../../server/sessions.ts";

export const dynamic = "force-dynamic";

const codeOf = (body: unknown, status: number): string => {
  const detail = (body as { detail?: unknown } | null)?.detail;
  const type = (body as { type?: string } | null)?.type ?? "";
  if (status === 403 && type.endsWith("#mfa-required")) return "mfa_required";
  return typeof detail === "string" && /^[a-z_]+$/.test(detail) ? detail : "failed";
};

const withParam = (path: string, key: string, value: string) =>
  `${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ clubId: string; deskId: string }> },
): Promise<NextResponse> {
  const { clubId, deskId } = await params;
  if (!isUuid(clubId) || !isUuid(deskId)) return problem("not-found");
  const form = await request.formData();
  const back = safeReturnTo(formText(form, "back"), `/clubs/${clubId}/cash-desks`);
  const fail = (code: string, field?: string) =>
    redirectTo(
      field
        ? withParam(
            withParam(withParam(back, "error", code), "invalid", "cash-desk-entry"),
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
  const forwardedFor = request.headers.get("x-forwarded-for");
  const desk = `/api/v1/clubs/${clubId}/cash-desks/${deskId}`;
  const json = (method: "POST", path: string, body: unknown) =>
    apiFetch(path, session.record, {
      method,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      forwardedFor,
    });

  // What the entry needs, checked before any file is uploaded.
  const entryId = formText(form, "entryId");
  const attaching = isUuid(entryId);
  const kind = formText(form, "kind");
  const amountMinor = parseAmount(formText(form, "amount"));
  const date = formText(form, "date");
  const categoryId = formText(form, "categoryId");
  const text = formText(form, "text").slice(0, 200);
  const payee = formText(form, "payee").slice(0, 100);
  const explanation = formText(form, "explanation").slice(0, 1000);
  // Optional; the field is only there when the club has projects.
  const projectId = formText(form, "projectId");
  if (!attaching) {
    if (kind !== "deposit" && kind !== "cost") return fail("invalid_input");
    if (amountMinor === null || amountMinor <= 0) return fail("invalid_input", "amount");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail("invalid_input", "date");
    if (!isUuid(categoryId)) return fail("invalid_input", "categoryId");
    if (!text) return fail("invalid_input", "text");
    if (projectId && !isUuid(projectId)) return fail("invalid_input", "projectId");
  }
  const files = form
    .getAll("receipt")
    .filter((f): f is File => f instanceof File && f.size > 0)
    .slice(0, CASH_DESK_RECEIPTS_MAX);
  if (attaching && files.length === 0) return fail("invalid_input", "receipt");
  // A cost needs a receipt or an explanation (P3.8 decision 7).
  if (!attaching && kind === "cost" && files.length === 0 && !explanation) {
    return fail("cash_desk_receipt_needed", "explanation");
  }
  for (const file of files) {
    if (file.size > CASH_DESK_RECEIPT_MAX_BYTES) return fail("document_too_large", "receipt");
    if (!receiptContentType(file.name)) return fail("document_type_not_allowed", "receipt");
  }

  const documentIds: string[] = [];
  for (const file of files) {
    const started = await json("POST", `${desk}/receipt-uploads`, {
      fileName: file.name.slice(0, 200),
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
      return fail(codeOf(body, started.status));
    }
    // The storage unreachable is a failed upload, never an error page.
    const put = await fetch(uploadUrl, {
      method: "PUT",
      headers: { "content-type": receiptContentType(file.name)! },
      body: Buffer.from(await file.arrayBuffer()),
    }).catch(() => null);
    await put?.body?.cancel();
    if (!put?.ok) return fail("document_upload_failed");
    const uploaded = await apiFetch(
      `${desk}/receipts/${documentId}/versions/${versionId}/uploaded`,
      session.record,
      { method: "POST", forwardedFor },
    );
    if (!uploaded.ok) return fail(codeOf(await uploaded.json().catch(() => null), uploaded.status));
    documentIds.push(documentId);
  }

  const res = attaching
    ? await json("POST", `${desk}/entries/${entryId}/receipts`, { documentIds })
    : await json("POST", `${desk}/entries`, {
        kind,
        date,
        amountMinor,
        categoryId,
        text,
        ...(payee ? { payee } : {}),
        ...(projectId ? { projectId } : {}),
        ...(documentIds.length > 0 ? { receiptDocumentIds: documentIds } : {}),
        ...(explanation && documentIds.length === 0 ? { explanation } : {}),
        // A repeated post of the same form records once.
        ...(isUuid(formText(form, "idempotencyKey"))
          ? { idempotencyKey: formText(form, "idempotencyKey") }
          : {}),
      });
  if (!res.ok) return fail(codeOf(await res.json().catch(() => null), res.status));
  return redirectTo(withParam(back, attaching ? "uploaded" : "saved", "1"));
}
