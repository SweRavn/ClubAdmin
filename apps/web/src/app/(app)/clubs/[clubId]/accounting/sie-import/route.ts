// SPDX-License-Identifier: AGPL-3.0-only
// Importing a SIE 4 file (P3.5): the form posts the file here (session and
// CSRF checked, at most SIE_IMPORT_MAX_BYTES); the server sends it to the
// API as base64, as a dry run unless "apply" is ticked, and goes back with
// the counts (applied, vouchers, new accounts, errors) or the problem's code.
import { isUuid, SIE_IMPORT_MAX_BYTES } from "@clubadmin/shared";
import { type NextRequest, type NextResponse } from "next/server";

import { apiFetch } from "../../../../../../server/api.ts";
import { CSRF_COOKIE, SESSION_COOKIE } from "../../../../../../server/cookies.ts";
import { checkCsrf } from "../../../../../../server/csrf.ts";
import { formText, problem, redirectTo, siteOrigin } from "../../../../../../server/http.ts";
import { safeReturnTo } from "../../../../../../server/return-to.ts";
import { freshSession, loadSession } from "../../../../../../server/sessions.ts";

export const dynamic = "force-dynamic";

const withParam = (path: string, key: string, value: string) =>
  `${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ clubId: string }> },
): Promise<NextResponse> {
  const { clubId } = await params;
  if (!isUuid(clubId)) return problem("not-found");
  const form = await request.formData();
  const back = safeReturnTo(formText(form, "back"), `/clubs/${clubId}/accounting`);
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
  const fiscalYearId = formText(form, "fiscalYearId");
  const file = form.get("file");
  if (!isUuid(fiscalYearId) || !(file instanceof File) || file.size === 0) {
    return fail("invalid_input");
  }
  if (file.size > SIE_IMPORT_MAX_BYTES) return fail("sie_too_large");
  const res = await apiFetch(`/api/v1/clubs/${clubId}/accounting/sie-import`, session.record, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      fiscalYearId,
      content: Buffer.from(await file.arrayBuffer()).toString("base64"),
      openingBalances: formText(form, "openingBalances") === "true",
      vouchers: formText(form, "vouchers") === "true",
      dryRun: formText(form, "apply") !== "true",
    }),
    forwardedFor: request.headers.get("x-forwarded-for"),
  });
  const body = (await res.json().catch(() => null)) as {
    applied?: unknown;
    vouchers?: unknown;
    accounts?: { added?: unknown };
    errors?: unknown;
    detail?: unknown;
    type?: string;
  } | null;
  if (!res.ok) {
    if (res.status === 403 && (body?.type ?? "").endsWith("#mfa-required")) {
      return fail("mfa_required");
    }
    const detail = body?.detail;
    return fail(typeof detail === "string" && /^[a-z_]+$/.test(detail) ? detail : "failed");
  }
  const count = (value: unknown) => (typeof value === "number" ? value : 0);
  // applied.vouchers.accounts.errors, shown by the page as one notice.
  const summary = [
    body?.applied === true ? 1 : 0,
    count(body?.vouchers),
    count(body?.accounts?.added),
    Array.isArray(body?.errors) ? body.errors.length : 0,
  ].join(".");
  return redirectTo(withParam(back, "imported", summary));
}
