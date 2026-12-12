// SPDX-License-Identifier: AGPL-3.0-only
// An invoice's or a reminder's PDF (P3.7): the API checks that one may see
// the invoice and signs a five-minute link to the stored file; the browser
// is sent there. `?reminder=` picks a reminder of the invoice.

import { isUuid } from "@clubadmin/shared";
import { type NextRequest, type NextResponse } from "next/server";

import { apiFetch } from "../../../../../../../server/api.ts";
import { SESSION_COOKIE } from "../../../../../../../server/cookies.ts";
import { problem, redirectTo } from "../../../../../../../server/http.ts";
import { safeReturnTo } from "../../../../../../../server/return-to.ts";
import { freshSession, loadSession } from "../../../../../../../server/sessions.ts";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ clubId: string; invoiceId: string }> },
): Promise<NextResponse> {
  const { clubId, invoiceId } = await params;
  if (!isUuid(clubId) || !isUuid(invoiceId)) return problem("not-found");
  const here = safeReturnTo(
    request.nextUrl.searchParams.get("back") ?? "",
    `/me/fees/${clubId}/${invoiceId}`,
  );
  const loaded = await loadSession(request.cookies.get(SESSION_COOKIE)?.value);
  const session = loaded ? await freshSession(loaded) : null;
  if (!session) return redirectTo(`/login?returnTo=${encodeURIComponent(here)}`);
  const reminder = request.nextUrl.searchParams.get("reminder");
  const path =
    reminder && isUuid(reminder)
      ? `/api/v1/clubs/${clubId}/fee-invoices/${invoiceId}/reminders/${reminder}/pdf`
      : `/api/v1/clubs/${clubId}/fee-invoices/${invoiceId}/pdf`;
  const res = await apiFetch(path, session.record, {
    onBehalfOf: session.record.viewingAs ?? null,
    forwardedFor: request.headers.get("x-forwarded-for"),
  });
  const body = (await res.json().catch(() => null)) as { url?: unknown; detail?: unknown } | null;
  if (res.ok && typeof body?.url === "string") return redirectTo(body.url, 302);
  if (res.status === 404) return problem("not-found");
  const code =
    typeof body?.detail === "string" && /^[a-z_]+$/.test(body.detail) ? body.detail : "failed";
  return redirectTo(`${here}${here.includes("?") ? "&" : "?"}error=${code}`);
}
