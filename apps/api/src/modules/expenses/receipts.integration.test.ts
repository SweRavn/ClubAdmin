// SPDX-License-Identifier: AGPL-3.0-only
// Receipts of purchase claims and of payments on the local object storage
// (P3.9): the claimant uploads one, it is attached to one claim, those who
// attest and pay read it and nobody else; a payment's PDF receipt is a
// short-lived link for the payer's family and those who read the club's
// payments, once the worker has made it.

import { sql } from "@laganda/db";
import { ObjectStorage, objectStorageConfig } from "@laganda/server-kit/object-storage";
import type { ClubPayment, DutyBuyout, ExpenseClaimPage, PaymentRequest } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { detailOf, useConcurrencyTest } from "../../testing/concurrency.ts";
import { buyoutSeason, moneyClub, payRequest, THIS_YEAR } from "../../testing/money.ts";

const S3 = {
  S3_ENDPOINT: process.env.S3_ENDPOINT,
  S3_PUBLIC_ENDPOINT: process.env.S3_ENDPOINT,
  S3_REGION: process.env.S3_REGION ?? "garage",
  S3_BUCKET_FILES: process.env.S3_BUCKET_FILES ?? "laganda-files",
  S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID,
  S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY,
};
const storageConfig = objectStorageConfig(S3);
if (!storageConfig) throw new Error("S3_* must be set (pnpm dev:services)");
const storage = new ObjectStorage(storageConfig);
const c = useConcurrencyTest(S3);
const PDF = Buffer.from("%PDF-1.4\n%synthetic receipt\n%%EOF\n");

describe("a purchase claim's receipt", () => {
  // The app sends a key with every photo (the outbox may send it again).
  it("sent again with its key continues with the same document", async () => {
    const x = await moneyClub(c);
    const start = async (by: string, index = 0) => {
      const res = await c.api(by, "POST", `${x.url}/expense-claims/receipt-uploads`, {
        body: {
          fileName: "kvitto.pdf",
          size: PDF.length,
          upload: { idempotencyKey: "0199a000-0000-7000-8000-0000000c1a1b", index },
        },
      });
      expect(res.statusCode, res.body).toBe(201);
      return res.json<{
        documentId: string;
        versionId: string;
        uploadUrl: string;
        headers: Record<string, string>;
      }>();
    };
    const first = await start(x.keeper.id);
    const again = await start(x.keeper.id);
    expect(again).toMatchObject({ documentId: first.documentId, versionId: first.versionId });
    // Another photo of the claim, and somebody else's, are documents of their own.
    expect((await start(x.keeper.id, 1)).documentId).not.toBe(first.documentId);
    expect((await start(x.coach.id)).documentId).not.toBe(first.documentId);
    const put = await fetch(again.uploadUrl, {
      method: "PUT",
      headers: again.headers,
      body: new Uint8Array(PDF),
    });
    expect(put.status).toBe(200);
    const uploaded = `${x.url}/expense-claims/receipts/${again.documentId}/versions/${again.versionId}/uploaded`;
    expect((await c.api(x.keeper.id, "POST", uploaded)).statusCode).toBe(204);
    // A finished upload is never written over: a new version of the same document.
    const after = await start(x.keeper.id);
    expect(after.documentId).toBe(first.documentId);
    expect(after.versionId).not.toBe(first.versionId);
  });

  it("is uploaded, attached once, and read by those who attest or pay", async () => {
    const x = await moneyClub(c);
    const started = await c.api(x.keeper.id, "POST", `${x.url}/expense-claims/receipt-uploads`, {
      body: { fileName: "Kvitto.pdf", size: PDF.length },
    });
    expect(started.statusCode, started.body).toBe(201);
    const up = started.json<{
      documentId: string;
      versionId: string;
      uploadUrl: string;
      headers: Record<string, string>;
    }>();
    const put = await fetch(up.uploadUrl, {
      method: "PUT",
      headers: up.headers,
      body: new Uint8Array(PDF),
    });
    expect(put.status).toBe(200);
    const uploaded = `${x.url}/expense-claims/receipts/${up.documentId}/versions/${up.versionId}/uploaded`;
    // Somebody else's upload is not theirs to finish, nor to attach.
    expect((await c.api(x.coach.id, "POST", uploaded)).statusCode).toBe(404);
    expect((await c.api(x.keeper.id, "POST", uploaded)).statusCode).toBe(204);
    const { categories } = (
      await c.api(x.keeper.id, "GET", `/me/expense-claims/claimable?clubId=${x.club.id}`)
    ).json<{ categories: { id: string }[] }>();
    const claim = (by: string) =>
      c.api(by, "POST", "/me/expense-claims", {
        body: {
          kind: "purchase",
          clubId: x.club.id,
          groupId: x.groupId,
          lines: [
            {
              spentOn: `${THIS_YEAR}-01-01`,
              description: "Bollar",
              amountMinor: 10_000,
              vatMinor: 2_000,
              categoryId: categories[0]!.id,
            },
          ],
          receiptDocumentIds: [up.documentId],
        },
      });
    expect(detailOf(await claim(x.coach.id))).toBe("claim_receipt_invalid");
    const made = await claim(x.keeper.id);
    expect(made.statusCode, made.body).toBe(201);
    expect(detailOf(await claim(x.keeper.id))).toBe("claim_receipt_invalid");
    const link = `${x.url}/expense-claims/${made.json<{ id: string }>().id}/receipts/${up.documentId}/download`;
    // Not before the scan.
    expect((await c.api(x.treasurer.id, "GET", link)).statusCode).toBe(409);
    await c.t.db.withSystem("test:scan", { clubId: x.club.id }, async (tx) => {
      await tx.execute(sql`
        UPDATE public.document_versions SET status = 'clean', scanned_at = now()
        WHERE id = ${up.versionId}::uuid`);
      await tx.execute(sql`
        UPDATE public.documents SET current_version_id = ${up.versionId}::uuid
        WHERE id = ${up.documentId}::uuid`);
    });
    const [mine] = (await c.api(x.keeper.id, "GET", "/me/expense-claims")).json<ExpenseClaimPage>()
      .items;
    expect(mine!.receipts).toEqual([
      { documentId: up.documentId, name: "Kvitto.pdf", ready: true },
    ]);
    for (const by of [x.keeper, x.treasurer]) {
      const res = await c.api(by.id, "GET", link);
      expect(res.statusCode, res.body).toBe(200);
      const file = await fetch(res.json<{ url: string }>().url);
      expect(Buffer.from(await file.arrayBuffer()).equals(PDF)).toBe(true);
    }
    expect((await c.api(x.parent.id, "GET", link)).statusCode).toBe(404);
  });
});

describe("a payment's receipt", () => {
  it("is a link once it is made, for the family and those who read the payments", async () => {
    const x = await moneyClub(c);
    const seasonId = await buyoutSeason(c, x, { priceMinor: 20_000 });
    const made = await c.api(x.parent.id, "POST", `${x.url}/duty-buyouts`, {
      body: {
        groupId: x.groupId,
        seasonId,
        countsForPersonId: x.child.id,
        shares: 1,
        amountMinor: 20_000,
      },
    });
    const requestId = made.json<DutyBuyout>().paymentRequestId!;
    const paymentId = await payRequest(c, x, x.parent.id, requestId);
    const family = `${x.url}/payment-requests/${requestId}/receipt`;
    const club = `${x.url}/payments/${paymentId}/receipt`;
    const available = async () =>
      (
        await c.api(x.parent.id, "GET", `${x.url}/payment-requests/${requestId}`)
      ).json<PaymentRequest>().receipt!.pdfAvailable;
    expect(await available()).toBe(false);
    expect((await c.api(x.parent.id, "GET", family)).statusCode).toBeGreaterThanOrEqual(400);
    const key = `payments/${x.club.id}/${paymentId}.pdf`;
    await storage.putObject(key, PDF, "application/pdf");
    await c.t.db.withSystem("test:receipt", { clubId: x.club.id }, (tx) =>
      tx.execute(sql`
        INSERT INTO public.payment_receipt_documents (club_id, payment_id, object_key, sha256)
        VALUES (${x.club.id}::uuid, ${paymentId}::uuid, ${key}, ${"a".repeat(64)})`),
    );
    expect(await available()).toBe(true);
    for (const [by, url] of [
      [x.parent.id, family],
      [x.treasurer.id, club],
    ] as const) {
      const res = await c.api(by, "GET", url);
      expect(res.statusCode, res.body).toBe(200);
      expect((await fetch(res.json<{ url: string }>().url)).status).toBe(200);
    }
    expect((await c.api(x.coach.id, "GET", family)).statusCode).toBe(404);
    expect((await c.api(x.parent.id, "GET", club)).statusCode).toBe(403);
    const { items } = (await c.api(x.treasurer.id, "GET", `${x.url}/payments`)).json<{
      items: ClubPayment[];
    }>();
    expect(items.map((p) => p.id)).toContain(paymentId);
    await storage.deleteObject(key);
  });
});
