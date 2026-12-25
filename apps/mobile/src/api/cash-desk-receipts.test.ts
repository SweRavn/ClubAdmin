// SPDX-License-Identifier: AGPL-3.0-only
// A cash desk entry from the app (P3.8): photos shrunk to at most 2048 px;
// the entry sent first with its idempotency key, then each kept photo
// uploaded, confirmed and attached, and the local copies removed; a repeat
// after the photos were attached sends nothing more.
import type { ApiClient } from "@laganda/api-client";

import { RECEIPT_SIDE, receiptSize, sendCashDeskEntry } from "./cash-desk-receipts.ts";

const deleted: string[] = [];
jest.mock("expo-crypto", () => ({ randomUUID: () => "0199d2a0-0000-4000-8000-000000000001" }));
jest.mock("expo-image-manipulator", () => ({ ImageManipulator: {}, SaveFormat: { JPEG: "jpeg" } }));
jest.mock("expo-file-system", () => ({
  UploadType: { BINARY_CONTENT: 0 },
  Paths: { document: "file:///doc/" },
  Directory: class {},
  File: class {
    uri: string;
    exists = true;
    size = 1234;
    constructor(uri: string) {
      this.uri = uri;
    }
    delete() {
      deleted.push(this.uri);
    }
    createUploadTask() {
      return { uploadAsync: () => Promise.resolve({ status: 200 }) };
    }
  },
}));

const CLUB = "0199d2a0-0000-7000-8000-00000000000a";
const DESK = "0199d2a0-0000-7000-8000-00000000000b";
const ENTRY = "0199d2a0-0000-7000-8000-00000000000c";
const DOCUMENT = "0199d2a0-0000-7000-8000-00000000000d";
const VERSION = "0199d2a0-0000-7000-8000-00000000000e";

function fakeApi(receiptStatus: string) {
  const calls: { path: string; init: unknown }[] = [];
  const POST = (path: string, init: unknown) => {
    calls.push({ path, init });
    if (path.endsWith("/entries")) return Promise.resolve({ data: { id: ENTRY, receiptStatus } });
    if (path.endsWith("/receipt-uploads"))
      return Promise.resolve({
        data: {
          documentId: DOCUMENT,
          versionId: VERSION,
          uploadUrl: "https://storage.example/put",
          headers: { "content-type": "image/jpeg" },
        },
      });
    return Promise.resolve({ data: {} });
  };
  return { api: { POST } as unknown as ApiClient, calls };
}

const write = {
  kind: "cashDeskEntry" as const,
  clubId: CLUB,
  deskId: DESK,
  entry: {
    kind: "cost" as const,
    date: "2026-11-02",
    amountMinor: 50_000,
    categoryId: "0199d2a0-0000-7000-8000-00000000000f",
    text: "Domare",
  },
  receipts: ["file:///doc/cash-desk-receipts/a.jpg"],
  key: "0199d2a0-0000-4000-8000-000000000002",
};

describe("cash desk receipts", () => {
  beforeEach(() => deleted.splice(0));

  it("keeps the proportions and at most RECEIPT_SIDE px", () => {
    expect(receiptSize(4032, 3024)).toEqual({ width: RECEIPT_SIDE, height: 1536 });
    expect(receiptSize(3024, 4032)).toEqual({ width: 1536, height: RECEIPT_SIDE });
    expect(receiptSize(1200, 900)).toEqual({ width: 1200, height: 900 });
  });

  it("records the entry, then uploads and attaches the receipt", async () => {
    const { api, calls } = fakeApi("missing");
    await sendCashDeskEntry(api, write);
    expect(calls.map((c) => c.path)).toEqual([
      "/api/v1/clubs/{clubId}/cash-desks/{deskId}/entries",
      "/api/v1/clubs/{clubId}/cash-desks/{deskId}/receipt-uploads",
      "/api/v1/clubs/{clubId}/cash-desks/{deskId}/receipts/{documentId}/versions/{versionId}/uploaded",
      "/api/v1/clubs/{clubId}/cash-desks/{deskId}/entries/{entryId}/receipts",
    ]);
    expect(calls[0]?.init).toMatchObject({
      headers: { "idempotency-key": write.key },
      body: { ...write.entry, idempotencyKey: write.key },
    });
    expect(calls[1]?.init).toMatchObject({
      body: { fileName: "kvitto.jpg", size: 1234, upload: { idempotencyKey: write.key, index: 0 } },
    });
    expect(calls[3]?.init).toMatchObject({
      params: { path: { clubId: CLUB, deskId: DESK, entryId: ENTRY } },
      body: { documentIds: [DOCUMENT] },
    });
    expect(deleted).toEqual(write.receipts);
  });

  it("sends nothing more when the repeat finds the receipt attached", async () => {
    const { api, calls } = fakeApi("attached");
    await sendCashDeskEntry(api, write);
    expect(calls).toHaveLength(1);
    expect(deleted).toEqual(write.receipts);
  });
});
