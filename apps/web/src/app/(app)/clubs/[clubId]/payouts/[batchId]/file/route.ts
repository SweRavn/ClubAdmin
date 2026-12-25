// SPDX-License-Identifier: AGPL-3.0-only
// The payment file of a batch (P3.9, ISO 20022 pain.001): a form POST (CSRF
// checked) asks the API, which needs a second factor and a login of the
// last ten minutes, writes the file and records the download. The file is
// passed on and never stored; failures go back with the problem's code.
import { isUuid } from "@laganda/shared";
import { type NextRequest, NextResponse } from "next/server";

import { apiFetch } from "../../../../../../../server/api.ts";
import { CSRF_COOKIE, SESSION_COOKIE } from "../../../../../../../server/cookies.ts";
import { checkCsrf } from "../../../../../../../server/csrf.ts";
import { formText, problem, redirectTo, siteOrigin } from "../../../../../../../server/http.ts";
import { problemCode } from "../../../../../../../server/problem-code.ts";
import { safeReturnTo } from "../../../../../../../server/return-to.ts";
import { freshSession, loadSession } from "../../../../../../../server/sessions.ts";

export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ clubId: string; batchId: string }> },
): Promise<NextResponse> {
  const { clubId, batchId } = await params;
  if (!isUuid(clubId) || !isUuid(batchId)) return problem("not-found");
  const form = await request.formData();
  const page = `/clubs/${clubId}/payouts/${batchId}`;
  // Without the last result's flags: only this answer's error shows.
  const back = safeReturnTo(formText(form, "back"), page).split("?")[0]!;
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
  const res = await apiFetch(
    `/api/v1/clubs/${clubId}/payout-batches/${batchId}/file`,
    session.record,
    { forwardedFor: request.headers.get("x-forwarded-for") },
  );
  if (!res.ok) {
    const code = problemCode(res.status, await res.json().catch(() => null));
    return redirectTo(`${back}?error=${code}`);
  }
  const name = /filename="(UB-\d+\.xml)"/.exec(res.headers.get("content-disposition") ?? "")?.[1];
  return new NextResponse(Buffer.from(await res.arrayBuffer()), {
    status: 200,
    headers: {
      "content-type": "application/xml; charset=utf-8",
      "content-disposition": `attachment; filename="${name ?? "payments.xml"}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    },
  });
}
