// SPDX-License-Identifier: AGPL-3.0-only
// A claim's receipt (P3.9): the API checks that the caller filed, attests or
// pays the claim and signs a short-lived link on the storage's own domain;
// the browser is sent there. Receipts are never in the archive's lists.

import { isUuid } from "@laganda/shared";
import { type NextRequest, type NextResponse } from "next/server";

import { problem } from "../../../../../../../../server/http.ts";
import { sendToSignedFile } from "../../../../../../../../server/signed-file.ts";

export const dynamic = "force-dynamic";

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ clubId: string; claimId: string; documentId: string }> },
): Promise<NextResponse> {
  const { clubId, claimId, documentId } = await params;
  if (!isUuid(clubId) || !isUuid(claimId) || !isUuid(documentId)) return problem("not-found");
  return sendToSignedFile(
    request,
    `/api/v1/clubs/${clubId}/expense-claims/${claimId}/receipts/${documentId}/download`,
    "/me/expenses",
  );
}
