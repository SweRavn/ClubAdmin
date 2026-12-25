// SPDX-License-Identifier: AGPL-3.0-only
// A purchase claim from the app (P3.9): each kept photo is uploaded and
// confirmed first, then the claim is sent with them and the local copies are
// removed; the keys make a repeat the same uploads and the same claim, and
// a failure keeps the photos for the next try.
import type { ApiClient } from "@laganda/api-client";

import { sendPurchaseClaim } from "./purchase-claims.ts";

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
const UPLOADS = "/api/v1/clubs/{clubId}/expense-claims/receipt-uploads";
const UPLOADED =
  "/api/v1/clubs/{clubId}/expense-claims/receipts/{documentId}/versions/{versionId}/uploaded";
const CLAIMS = "/api/v1/me/expense-claims";

function fakeApi(claimFails = false) {
  const calls: { path: string; init: unknown }[] = [];
  const POST = (path: string, init: { body?: { upload?: { index: number } } }) => {
    calls.push({ path, init });
    if (path === UPLOADS)
      return Promise.resolve({
        data: {
          documentId: `document-${init.body?.upload?.index}`,
          versionId: "version",
          uploadUrl: "https://storage.example/put",
          headers: { "content-type": "image/jpeg" },
        },
      });
    if (path === CLAIMS && claimFails) return Promise.reject(new Error("offline"));
    return Promise.resolve({ data: { id: "claim" } });
  };
  return { api: { POST } as unknown as ApiClient, calls };
}

const write = {
  kind: "purchaseClaim" as const,
  clubId: CLUB,
  groupId: null,
  lines: [
    {
      spentOn: "2026-11-02",
      description: "Koner",
      amountMinor: 12_000,
      categoryId: "0199d2a0-0000-7000-8000-00000000000f",
    },
  ],
  explanation: null,
  currency: "SEK",
  receipts: ["file:///doc/cash-desk-receipts/a.jpg", "file:///doc/cash-desk-receipts/b.jpg"],
  key: "0199d2a0-0000-4000-8000-000000000002",
};

describe("a purchase claim from the outbox", () => {
  beforeEach(() => deleted.splice(0));

  it("uploads the receipts, then sends the claim with them", async () => {
    const { api, calls } = fakeApi();
    await sendPurchaseClaim(api, write);
    expect(calls.map((c) => c.path)).toEqual([UPLOADS, UPLOADED, UPLOADS, UPLOADED, CLAIMS]);
    expect(calls[2]?.init).toMatchObject({
      body: { fileName: "kvitto.jpg", size: 1234, upload: { idempotencyKey: write.key, index: 1 } },
    });
    expect(calls[4]?.init).toMatchObject({
      headers: { "idempotency-key": write.key },
      body: {
        kind: "purchase",
        groupId: null,
        receiptDocumentIds: ["document-0", "document-1"],
        idempotencyKey: write.key,
      },
    });
    expect(deleted).toEqual(write.receipts);
  });

  it("keeps the photos when the claim did not get through", async () => {
    const { api } = fakeApi(true);
    await expect(sendPurchaseClaim(api, write)).rejects.toThrow("offline");
    expect(deleted).toEqual([]);
  });

  it("sends an explanation when there is no receipt", async () => {
    const { api, calls } = fakeApi();
    await sendPurchaseClaim(api, { ...write, receipts: [], explanation: "Borttappat" });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.init).toMatchObject({ body: { explanation: "Borttappat" } });
    expect(JSON.stringify(calls[0]?.init)).not.toContain("receiptDocumentIds");
  });
});
