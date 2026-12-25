// SPDX-License-Identifier: AGPL-3.0-only
// The PDF receipt of one of the club's payments, or of a refund of it
// (`?refund=<id>`), for its treasurer (P3.9, #32): the API checks who asks
// and signs a short-lived link; the browser is sent there.

import { isUuid } from "@laganda/shared";
import { type NextRequest, type NextResponse } from "next/server";

import { problem } from "../../../../../../../server/http.ts";
import { sendToSignedFile } from "../../../../../../../server/signed-file.ts";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ clubId: string; paymentId: string }> },
): Promise<NextResponse> {
  const { clubId, paymentId } = await params;
  if (!isUuid(clubId) || !isUuid(paymentId)) return problem("not-found");
  const refund = request.nextUrl.searchParams.get("refund");
  const query = refund && isUuid(refund) ? `?kind=refund&refundId=${refund}` : "";
  return sendToSignedFile(
    request,
    `/api/v1/clubs/${clubId}/payments/${paymentId}/receipt${query}`,
    `/clubs/${clubId}/payments/${paymentId}`,
  );
}
