// SPDX-License-Identifier: AGPL-3.0-only
// A team cash desk's deposit or cost from the app (P3.8): recording it never
// waits for the receipt. The photo is made a JPEG of at most RECEIPT_SIDE px
// on the phone (metadata such as the place it was taken is not kept: the
// image is drawn anew) and kept in the app's own files, so it survives
// a restart without coverage. The outbox then sends the entry (an
// idempotency key: a repeat returns the first) and, once it is recorded,
// uploads the photos to the desk's receipt folder and attaches them; the
// local copies are removed after that.

import type { ApiClient } from "@laganda/api-client";
import { randomUUID } from "expo-crypto";
import { Directory, File, Paths, UploadType } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";

import { named } from "../server.ts";

/** The longest side of a receipt photo sent to the server. */
export const RECEIPT_SIDE = 2048;

export interface CashDeskEntryWrite {
  kind: "cashDeskEntry";
  clubId: string;
  deskId: string;
  entry: {
    kind: "deposit" | "cost";
    date: string;
    amountMinor: number;
    categoryId: string;
    text: string;
    payee?: string | null;
    explanation?: string | null;
    /** The club's project it belongs to, if one was chosen. */
    projectId?: string;
  };
  /** Prepared photos in the app's files (file:// URIs), uploaded after the entry. */
  receipts: string[];
}

/** The size a photo is scaled to: its longest side at most RECEIPT_SIDE, proportions kept. */
export function receiptSize(width: number, height: number): { width: number; height: number } {
  const longest = Math.max(width, height);
  if (longest <= RECEIPT_SIDE || longest <= 0) return { width, height };
  const scale = RECEIPT_SIDE / longest;
  return { width: Math.round(width * scale), height: Math.round(height * scale) };
}

const receiptsDirectory = () => new Directory(Paths.document, named("cash-desk-receipts"));

/**
 * A photo from the camera or the library as a receipt: a JPEG of at most
 * RECEIPT_SIDE px, without metadata, kept in the app's files until it has
 * been uploaded. Returns its URI.
 */
export async function prepareReceipt(uri: string, width: number, height: number): Promise<string> {
  const context = ImageManipulator.manipulate(uri);
  const size = receiptSize(width, height);
  if (size.width !== width || size.height !== height) context.resize(size);
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.8 });
  const directory = receiptsDirectory();
  if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
  const file = new File(saved.uri);
  const kept = new File(directory, `${randomUUID()}.jpg`);
  await file.move(kept);
  return kept.uri;
}

/** Removes a kept photo (after the upload, or when the person discards it). */
export function discardReceipt(uri: string): void {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Already gone: nothing to do.
  }
}

interface StartedUpload {
  documentId: string;
  versionId: string;
  uploadUrl: string;
  headers: Record<string, string>;
}

/** Uploads kept photos one by one (also a claim's, expenses.ts); their document IDs, in order. */
export async function uploadReceipts(
  uris: readonly string[],
  to: {
    start: (size: number, index: number) => Promise<StartedUpload | undefined>;
    uploaded: (upload: StartedUpload) => Promise<unknown>;
  },
): Promise<string[]> {
  const documentIds: string[] = [];
  for (const [index, uri] of uris.entries()) {
    const file = new File(uri);
    if (!file.exists) continue;
    const upload = await to.start(file.size, index);
    if (!upload) throw new Error("no upload");
    // As for profile pictures: the file as it is on disk, with only the
    // signed content type (React Native's fetch may change it).
    const put = await file
      .createUploadTask(upload.uploadUrl, {
        httpMethod: "PUT",
        uploadType: UploadType.BINARY_CONTENT,
        headers: { "content-type": upload.headers["content-type"] ?? "image/jpeg" },
        sessionType: "foreground",
      })
      .uploadAsync();
    if (put.status < 200 || put.status >= 300) throw new Error(`upload failed: ${put.status}`);
    await to.uploaded(upload);
    documentIds.push(upload.documentId);
  }
  return documentIds;
}

interface RecordedEntry {
  id: string;
  receiptStatus: string;
}

/** Sends a recorded entry and then its photos (also when the outbox replays it). */
export async function sendCashDeskEntry(
  api: ApiClient,
  write: CashDeskEntryWrite & { key: string },
): Promise<unknown> {
  const path = { clubId: write.clubId, deskId: write.deskId };
  const recorded = await api.POST("/api/v1/clubs/{clubId}/cash-desks/{deskId}/entries", {
    params: { path },
    headers: { "idempotency-key": write.key },
    body: {
      ...write.entry,
      // Without the photos the cost waits for its receipt ("missing"), unless explained.
      idempotencyKey: write.key,
    },
  });
  const entry = recorded.data as RecordedEntry | undefined;
  if (!entry) return recorded.data;
  // A repeat after the photos were attached: nothing more to send.
  if (write.receipts.length === 0 || entry.receiptStatus === "attached") {
    for (const uri of write.receipts) discardReceipt(uri);
    return entry;
  }
  const documentIds = await uploadReceipts(write.receipts, {
    start: async (size, index) =>
      (
        await api.POST("/api/v1/clubs/{clubId}/cash-desks/{deskId}/receipt-uploads", {
          params: { path },
          // A repeat continues with the same document, so none is left behind (#38).
          body: { fileName: "kvitto.jpg", size, upload: { idempotencyKey: write.key, index } },
        })
      ).data,
    uploaded: ({ documentId, versionId }) =>
      api.POST(
        "/api/v1/clubs/{clubId}/cash-desks/{deskId}/receipts/{documentId}/versions/{versionId}/uploaded",
        { params: { path: { ...path, documentId, versionId } } },
      ),
  });
  if (documentIds.length > 0) {
    await api.POST("/api/v1/clubs/{clubId}/cash-desks/{deskId}/entries/{entryId}/receipts", {
      params: { path: { ...path, entryId: entry.id } },
      body: { documentIds },
    });
  }
  for (const uri of write.receipts) discardReceipt(uri);
  return entry;
}
