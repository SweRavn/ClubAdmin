// SPDX-License-Identifier: AGPL-3.0-only
// The PDF receipt of a payment I made, or of its latest refund
// (`?kind=refund`) (P3.9, #32): the API checks who asks and signs a
// short-lived link; the browser is sent there.

import { isUuid } from "@laganda/shared";
import { type NextRequest, type NextResponse } from "next/server";

import { problem } from "../../../../../../../server/http.ts";
import { sendToSignedFile } from "../../../../../../../server/signed-file.ts";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ clubId: string; requestId: string }> },
): Promise<NextResponse> {
  const { clubId, requestId } = await params;
  if (!isUuid(clubId) || !isUuid(requestId)) return problem("not-found");
  const kind = request.nextUrl.searchParams.get("kind") === "refund" ? "refund" : "payment";
  return sendToSignedFile(
    request,
    `/api/v1/clubs/${clubId}/payment-requests/${requestId}/receipt?kind=${kind}`,
    `/me/payments/${clubId}/${requestId}`,
  );
}
