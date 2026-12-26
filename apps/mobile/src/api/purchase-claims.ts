// SPDX-License-Identifier: AGPL-3.0-only
// A claim for something bought, from the app (P3.9): filing it never waits
// for the network. The outbox keeps it with its receipt photos (prepared
// and kept as the cash desk's, cash-desk-receipts.ts) until the phone is
// online; then the photos are uploaded and the claim is sent with them.
// A repeat, after an answer that never came, returns the same uploads and
// the same claim (idempotency keys); the local copies are removed last.

import type { ApiClient } from "@laganda/api-client";

import { discardReceipt, uploadReceipts } from "./cash-desk-receipts.ts";

export interface PurchaseClaimLine {
  spentOn: string;
  description: string;
  amountMinor: number;
  categoryId: string;
}

export interface PurchaseClaimWrite {
  kind: "purchaseClaim";
  clubId: string;
  /** Null: for the club itself. */
  groupId: string | null;
  lines: PurchaseClaimLine[];
  explanation: string | null;
  /** The club's project it belongs to; missing in claims an older app left waiting. */
  projectId?: string | null;
  /** For the list while it waits: the club's currency. */
  currency: string;
  /** Prepared photos in the app's files (file:// URIs). */
  receipts: string[];
}

/** Sends a claim and its photos (also when the outbox replays it). */
export async function sendPurchaseClaim(
  api: ApiClient,
  write: PurchaseClaimWrite & { key: string },
): Promise<unknown> {
  const { clubId } = write;
  const documentIds = await uploadReceipts(write.receipts, {
    start: async (size, index) =>
      (
        await api.POST("/api/v1/clubs/{clubId}/expense-claims/receipt-uploads", {
          params: { path: { clubId } },
          body: {
            fileName: "kvitto.jpg",
            size,
            upload: { idempotencyKey: write.key, index },
          },
        })
      ).data,
    uploaded: ({ documentId, versionId }) =>
      api.POST(
        "/api/v1/clubs/{clubId}/expense-claims/receipts/{documentId}/versions/{versionId}/uploaded",
        { params: { path: { clubId, documentId, versionId } } },
      ),
  });
  const filed = await api.POST("/api/v1/me/expense-claims", {
    headers: { "idempotency-key": write.key },
    body: {
      kind: "purchase",
      clubId,
      groupId: write.groupId,
      lines: write.lines,
      ...(documentIds.length > 0 ? { receiptDocumentIds: documentIds } : {}),
      ...(write.projectId ? { projectId: write.projectId } : {}),
      ...(write.explanation ? { explanation: write.explanation } : {}),
      idempotencyKey: write.key,
    },
  });
  for (const uri of write.receipts) discardReceipt(uri);
  return filed.data;
}
