// SPDX-License-Identifier: AGPL-3.0-only
// Downloading from the books (P3.5): a report as CSV, or a year as a SIE 4
// file. A form POST (CSRF checked; both are the club's finances, the SIE
// file needs a second factor) asks the API and passes the file on; failures
// go back to the page with the problem's code.
import { ACCOUNTING_REPORTS, isUuid } from "@clubadmin/shared";
import { type NextRequest, NextResponse } from "next/server";

import { apiFetch } from "../../../../../../server/api.ts";
import { CSRF_COOKIE, SESSION_COOKIE } from "../../../../../../server/cookies.ts";
import { checkCsrf } from "../../../../../../server/csrf.ts";
import { formText, problem, redirectTo, siteOrigin } from "../../../../../../server/http.ts";
import { safeReturnTo } from "../../../../../../server/return-to.ts";
import { freshSession, loadSession } from "../../../../../../server/sessions.ts";

export const dynamic = "force-dynamic";

const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
/** A file name safe for Content-Disposition (ASCII only). */
const safeName = (name: string) => name.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 100) || "export";

/** The API path of the file asked for, or null when the form is not valid. */
function apiPath(clubId: string, form: FormData): string | null {
  const books = `/api/v1/clubs/${clubId}/accounting`;
  const yearId = formText(form, "fiscalYearId");
  if (!isUuid(yearId)) return null;
  if (formText(form, "kind") === "sie") return `${books}/fiscal-years/${yearId}/sie`;
  const report = ACCOUNTING_REPORTS.find((r) => r === formText(form, "report"));
  if (!report) return null;
  const query = new URLSearchParams({ report, fiscalYearId: yearId });
  for (const key of ["from", "to", "date"]) {
    const value = formText(form, key);
    if (value && isDate(value)) query.set(key, value);
  }
  for (const key of ["costCentreId", "projectId", "accountId"]) {
    const value = formText(form, key);
    if (value && isUuid(value)) query.set(key, value);
  }
  return `${books}/reports/export?${query}`;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ clubId: string }> },
): Promise<NextResponse> {
  const { clubId } = await params;
  if (!isUuid(clubId)) return redirectTo("/");
  const form = await request.formData();
  const back = safeReturnTo(formText(form, "back"), `/clubs/${clubId}/accounting`);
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
  const withError = (code: string) =>
    redirectTo(`${back}${back.includes("?") ? "&" : "?"}error=${code}`);
  const path = apiPath(clubId, form);
  if (!path) return withError("invalid_input");
  const res = await apiFetch(path, session.record, {
    forwardedFor: request.headers.get("x-forwarded-for"),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { detail?: unknown; type?: string } | null;
    if (res.status === 403 && (body?.type ?? "").endsWith("#mfa-required")) {
      return withError("mfa_required");
    }
    const detail = body?.detail;
    return withError(typeof detail === "string" && /^[a-z_]+$/.test(detail) ? detail : "failed");
  }
  const disposition = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "");
  const sie = formText(form, "kind") === "sie";
  const name = safeName(disposition?.[1] ?? (sie ? "sie.se" : `${formText(form, "report")}.csv`));
  return new NextResponse(Buffer.from(await res.arrayBuffer()), {
    status: 200,
    headers: {
      "content-type": sie ? "text/plain; charset=IBM437" : "text/csv; charset=utf-8",
      "content-disposition": `attachment; filename="${name}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
