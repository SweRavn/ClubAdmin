// SPDX-License-Identifier: AGPL-3.0-only
// A claim is paid once (P3.9): added to two batches at once, a batch
// confirmed twice, a claim paid by hand while a batch takes it, a batch
// marked paid twice and cancelled meanwhile. Real transactions racing.

import type { PayoutBatchPreview } from "@laganda/shared";
import { localDate, uuidv7 } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { statuses, useConcurrencyTest } from "../../testing/concurrency.ts";
import {
  accountsOf,
  approve,
  claimPurchase,
  type MoneyClub,
  moneyClub,
} from "../../testing/money.ts";

const c = useConcurrencyTest();
const today = () => localDate(new Date(), "Europe/Stockholm");

async function approved(x: MoneyClub, n: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < n; i++)
    ids.push(await claimPurchase(c, x, x.keeper.id, { amountMinor: 1_000 + i }));
  for (const id of ids) await approve(c, x, id, x.treasurer.id);
  return ids;
}
const confirm = (x: MoneyClub, by: string, claimIds: string[], idempotencyKey?: string) =>
  c.api(by, "POST", `${x.url}/payout-batches`, {
    body: {
      method: "manual",
      claimIds,
      confirm: true,
      ...(idempotencyKey ? { idempotencyKey } : {}),
    },
    mfa: true,
  });
const payByHand = (x: MoneyClub, by: string, claimId: string) =>
  c.api(by, "POST", `${x.url}/expense-claims/${claimId}/paid`, {
    body: { paidOn: today(), note: "Kontant" },
    mfa: true,
  });

/** In how many live batches or hand payments a claim is. */
async function payments(claimId: string) {
  const { rows } = await c.t.query<{ items: number; status: string }>(
    "admin",
    `SELECT c.status, (SELECT count(*)::int FROM expense_payout_items i
       WHERE i.claim_id = c.id AND i.status IN ('pending', 'paid')) AS items
     FROM expense_claims c WHERE c.id = $1`,
    [claimId],
  );
  return rows[0]!;
}

describe("a claim is paid once", () => {
  it("added to two batches at once, in different orders", async () => {
    const x = await moneyClub(c);
    for (let round = 0; round < 4; round++) {
      const ids = await approved(x, 3);
      const results = await Promise.all([
        confirm(x, x.treasurer.id, ids),
        confirm(x, x.other.id, [...ids].reverse()),
        confirm(x, x.treasurer.id, ids.slice(1)),
      ]);
      expect(statuses(results)[409], JSON.stringify(statuses(results))).toBe(2);
      for (const id of ids) expect((await payments(id)).items).toBeLessThanOrEqual(1);
    }
    // Batches are numbered without gaps.
    const { rows } = await c.t.query<{ number: number }>(
      "admin",
      "SELECT number FROM expense_payout_batches WHERE club_id = $1 ORDER BY number",
      [x.club.id],
    );
    expect(rows.map((r) => r.number)).toEqual([1, 2, 3, 4]);
  });

  it("a batch confirmed twice with one key is one batch", async () => {
    const x = await moneyClub(c);
    const ids = await approved(x, 2);
    const key = uuidv7();
    const results = await Promise.all([1, 2, 3].map(() => confirm(x, x.treasurer.id, ids, key)));
    expect(results.every((r) => r.statusCode < 300)).toBe(true);
    const batches = new Set(results.map((r) => r.json<PayoutBatchPreview>().batch!.id));
    expect(batches.size).toBe(1);
  });

  it("paid by hand while a batch takes it, and by two people at once", async () => {
    const x = await moneyClub(c);
    const ids = await approved(x, 6);
    for (const id of ids) {
      const results = await Promise.all([
        confirm(x, x.treasurer.id, [id]),
        payByHand(x, x.other.id, id),
        payByHand(x, x.treasurer.id, id),
      ]);
      expect(results.filter((r) => r.statusCode < 300)).toHaveLength(1);
      expect(results.filter((r) => r.statusCode >= 500)).toHaveLength(0);
      const p = await payments(id);
      expect([p.status === "paid" ? 1 : 0, p.items]).toEqual(p.items === 1 ? [0, 1] : [1, 0]);
    }
  });

  it("a batch marked paid twice and cancelled at once: one of them, one voucher", async () => {
    const x = await moneyClub(c);
    for (let round = 0; round < 4; round++) {
      const [id] = await approved(x, 1);
      const batchId = (await confirm(x, x.treasurer.id, [id!])).json<PayoutBatchPreview>().batch!
        .id;
      const url = `${x.url}/payout-batches/${batchId}`;
      const paid = { body: { paidOn: today() }, mfa: true };
      const results = await Promise.all([
        c.api(x.treasurer.id, "POST", `${url}/paid`, paid),
        c.api(x.other.id, "POST", `${url}/paid`, paid),
        c.api(x.treasurer.id, "POST", `${url}/cancellation`, { body: {}, mfa: true }),
      ]);
      expect(results.filter((r) => r.statusCode < 300)).toHaveLength(1);
      expect(results.filter((r) => r.statusCode >= 500)).toHaveLength(0);
    }
    const { rows } = await c.t.query<{ total: number }>(
      "admin",
      "SELECT coalesce(sum(amount_minor), 0)::int AS total FROM expense_claims WHERE club_id = $1 AND status = 'paid'",
      [x.club.id],
    );
    const posted = await accountsOf(c.t, x.club.id, ["expense_payout_batch"]);
    expect(posted["1930"] ?? 0).toBe(-rows[0]!.total);
  });
});
