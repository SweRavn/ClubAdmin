// SPDX-License-Identifier: AGPL-3.0-only
// Paying claims and buying out duties in the worker (P3.9): the PDF receipt
// of a payment and a refund rendered once; claimants, the owner of a payout
// account and a group's planners told (never an amount or a number); a
// payout account deleted when its owner has left the club and nothing waits
// for payment; receipts nobody attached deleted after two days; buy-outs,
// receipts and credits kept and deleted with the payments and invoices.

import { createDatabase, type Database, outbox } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { uuidv7 } from "@laganda/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { notificationsHandler } from "../notifications/handler.ts";
import { cleanupUnattachedReceipts } from "./documents.ts";
import { runExpensesRetention } from "./expenses.ts";
import { runFeesRetention } from "./fees.ts";
import { paymentReceiptsHandler, renderPaymentReceipt, runPaymentsRetention } from "./payments.ts";

let t: TestDatabase;
let retention: Database;
const club = uuidv7();
const parent = uuidv7();
const child = uuidv7();
const left = uuidv7();
const group = uuidv7();
const season = uuidv7();

const admin = async <T extends Record<string, unknown>>(text: string, values: unknown[] = []) =>
  (await t.query<T>("admin", text, values)).rows;

/** Statements without triggers, to back-date rows. */
async function backdate(statements: [string, unknown[]][]): Promise<void> {
  const c = await t.connect("admin");
  try {
    await c.query("SET session_replication_role = replica");
    for (const [text, values] of statements) await c.query(text, values);
  } finally {
    await c.end();
  }
}

function memoryStorage() {
  const objects = new Map<string, Buffer>();
  return {
    objects,
    putObject: (key: string, data: Buffer) => {
      objects.set(key, data);
      return Promise.resolve();
    },
    deleteObject: (key: string) => {
      objects.delete(key);
      return Promise.resolve();
    },
  };
}

beforeAll(async () => {
  t = await createTestDatabase();
  const c = await t.connect("admin");
  try {
    await c.query("BEGIN");
    await c.query(
      `INSERT INTO people (id, given_name, family_name, birth_date) VALUES
         ($1, 'Anna', 'Utlägg', '1985-01-01'), ($2, 'Maja', 'Utlägg', '2015-04-01'),
         ($3, 'Bo', 'Borta', '1980-01-01')`,
      [parent, child, left],
    );
    await c.query(
      "INSERT INTO accounts (person_id, email, email_verified_at) VALUES ($1, $2, now())",
      [parent, `anna-${parent.slice(-8)}@example.test`],
    );
    await c.query(
      `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
       VALUES ($1, 'Utlägg IF', $2, 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK')`,
      [club, `utlagg-${club.slice(-8)}`],
    );
    await c.query(
      "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'club_manager')",
      [club, parent],
    );
    await c.query(
      `INSERT INTO club_memberships (club_id, person_id, status, valid_from) VALUES
         ($1, $2, 'active', now() - interval '1 year'), ($1, $3, 'active', now() - interval '1 year')`,
      [club, parent, child],
    );
    await c.query("INSERT INTO groups (id, club_id, name, kind) VALUES ($1, $2, 'F2015', 'team')", [
      group,
      club,
    ]);
    await c.query("INSERT INTO group_owners (club_id, group_id, person_id) VALUES ($1, $2, $3)", [
      club,
      group,
      parent,
    ]);
    await c.query(
      `INSERT INTO seasons (id, club_id, name, starts_on, ends_on)
       VALUES ($1, $2, 'Säsong', '2015-01-01', '2015-12-31')`,
      [season, club],
    );
    await c.query("COMMIT");
  } finally {
    await c.end();
  }
  retention = createDatabase({ url: t.url("retention"), max: 1 });
});
afterAll(async () => {
  await retention?.close();
  await t?.drop();
});

let receiptNumber = 1;
/** A paid request with its payment, `years` ago, for a duty bought out. */
async function paidBuyout(years: number) {
  const requestId = uuidv7();
  const paymentId = uuidv7();
  const buyoutId = uuidv7();
  const at = new Date(Date.now() - years * 365.25 * 86_400_000).toISOString();
  await admin(
    `INSERT INTO payment_requests (id, club_id, purpose, resource_id, person_id, payer_person_id,
       amount_minor, currency, description, status, paid_at, created_at)
     VALUES ($1, $2, 'duty_buyout', $3, $4, $5, 30000, 'SEK', 'F2015: Friköp av arbetspass', 'paid', $6, $6)`,
    [requestId, club, buyoutId, child, parent, at],
  );
  await admin(
    `INSERT INTO payments (id, club_id, request_id, provider, method, provider_reference,
       payment_reference, status, amount_minor, currency, callback_token_hash, paid_at,
       receipt_number, started_by_person_id, paid_by_person_id)
     VALUES ($1::uuid, $2, $3, 'dev.laganda.fake-payments', 'fake', $1::text, 'REF1', 'paid', 30000,
       'SEK', encode(sha256($1::text::bytea), 'hex'), $4, $5, $6, $6)`,
    [paymentId, club, requestId, at, receiptNumber++, parent],
  );
  await admin(
    `INSERT INTO duty_buyouts (id, club_id, group_id, season_id, counts_for_person_id, shares,
       amount_minor, currency, status, source, payment_request_id, paid_on, created_by_person_id)
     VALUES ($1, $2, $3, $4, $5, 1, 30000, 'SEK', 'paid', 'payment', $6, $7::timestamptz::date, $8)`,
    [buyoutId, club, group, season, child, requestId, at, parent],
  );
  return { requestId, paymentId, buyoutId };
}

const publish = (type: Parameters<typeof outbox.publish>[1], payload: object) =>
  t.db.withSystem("test", { clubId: club }, (tx) => outbox.publish(tx, type, payload as never));
const notified = async (type: Parameters<typeof outbox.publish>[1], payload: object) => {
  const handler = notificationsHandler({
    channels: { email: true, push: false },
    mail: { webUrl: "https://laganda.test", invitationTokenKey: undefined },
  });
  await outbox.dispatch(t.db, await publish(type, payload), [handler]);
  return admin<{ type: string; recipient_person_id: string; params: Record<string, unknown> }>(
    "SELECT type, recipient_person_id, params FROM notifications ORDER BY id DESC LIMIT 1",
  );
};

describe("receipts", () => {
  it("are rendered once for a payment and a refund, queued from the events", async () => {
    const storage = memoryStorage();
    const { paymentId } = await paidBuyout(0);
    const refundId = uuidv7();
    const p = { clubId: club, paymentId, refundId: null };
    expect(await renderPaymentReceipt(t.db, null, p)).toBe("no_storage");
    expect(await renderPaymentReceipt(t.db, storage, p)).toBe("stored");
    expect(await renderPaymentReceipt(t.db, storage, p)).toBe("exists");
    expect(await renderPaymentReceipt(t.db, storage, { ...p, refundId })).toBe("missing");
    expect(
      storage.objects.get(`payments/${club}/${paymentId}.pdf`)?.subarray(0, 5).toString(),
    ).toBe("%PDF-");
    const paid = await publish("payment.paid", {
      clubId: club,
      paymentId,
      requestId: uuidv7(),
      purpose: "duty_buyout",
      resourceId: uuidv7(),
    });
    await outbox.dispatch(t.db, paid, [paymentReceiptsHandler()]);
    const jobs = await admin<{ key: string }>(
      "SELECT key FROM graphile_worker.jobs WHERE task_identifier = 'payments:render_receipt'",
    );
    expect(jobs.map((j) => j.key)).toEqual([`payments:render_receipt:${paymentId}`]);
  });
});

/** A claim of a person, approved, or paid. */
async function claim(personId: string, status: "approved" | "paid"): Promise<string> {
  const id = uuidv7();
  await admin(
    `INSERT INTO expense_claims (id, club_id, kind, claimant_person_id, amount_minor, currency,
       status, decided_by_person_id, decided_at, paid_on, receipt_status, explanation)
     VALUES ($1, $2, 'purchase', $3, 100, 'SEK', $4, $5, now(), $6, 'explained', 'Tappat')`,
    [
      id,
      club,
      personId,
      status,
      personId === left ? parent : left,
      status === "paid" ? "2026-01-02" : null,
    ],
  );
  return id;
}

describe("notices", () => {
  it("tell the claimant, the account's owner and the group's planners, without amounts", async () => {
    const id = await claim(parent, "paid");
    expect(await notified("expense_claim.paid", { clubId: club, claimIds: [id] })).toEqual([
      { type: "expense.paid", recipient_person_id: parent, params: {} },
    ]);
    expect(
      await notified("expense_payout_account.changed", { clubId: club, personId: parent }),
    ).toEqual([
      { type: "expense.payout_account_changed", recipient_person_id: parent, params: {} },
    ]);
    const { buyoutId } = await paidBuyout(0);
    expect(
      await notified("duty.buyout", { clubId: club, buyoutId, kind: "paid", byPersonId: left }),
    ).toEqual([{ type: "duty.buyout", recipient_person_id: parent, params: { kind: "shares" } }]);
  });
});

describe("retention", () => {
  it("deletes a payout account when its owner has left and nothing waits for payment", async () => {
    for (const personId of [parent, left]) {
      await admin(
        `INSERT INTO expense_payout_accounts (club_id, person_id, kind, number_encrypted,
           holder_encrypted, last_digits, fingerprint)
         VALUES ($1, $2, 'bankgiro', 'sealed', 'sealed', '1055', 'fingerprint-of-16')`,
        [club, personId],
      );
    }
    const waiting = await claim(left, "approved");
    const owners = async () =>
      (await admin<{ person_id: string }>("SELECT person_id FROM expense_payout_accounts")).map(
        (r) => r.person_id,
      );
    expect(await runExpensesRetention(retention)).toEqual({ payoutAccounts: 0 });
    await admin("UPDATE expense_claims SET status = 'paid', paid_on = '2026-01-02' WHERE id = $1", [
      waiting,
    ]);
    expect(await runExpensesRetention(retention)).toEqual({ payoutAccounts: 1 });
    expect(await owners()).toEqual([parent]);
  });

  it("deletes receipts nobody attached after two days, never one of a claim", async () => {
    const folder = uuidv7();
    const audience = uuidv7();
    await admin("INSERT INTO audiences (id, club_id) VALUES ($1, $2)", [audience, club]);
    await admin(
      "INSERT INTO document_folders (id, club_id, name, audience_id) VALUES ($1, $2, 'Kvitton', $3)",
      [folder, club, audience],
    );
    await admin("INSERT INTO expense_settings (club_id, receipt_folder_id) VALUES ($1, $2)", [
      club,
      folder,
    ]);
    const receipt = async (hours: number) => {
      const id = uuidv7();
      await admin(
        `INSERT INTO documents (id, club_id, folder_id, name, created_at)
         VALUES ($1, $2, $3, 'k.pdf', now() - make_interval(hours => $4))`,
        [id, club, folder, hours],
      );
      return id;
    };
    const old = await receipt(49);
    await receipt(47);
    const attached = await receipt(49);
    await admin(
      "INSERT INTO expense_claim_receipts (club_id, claim_id, document_id) VALUES ($1, $2, $3)",
      [club, await claim(parent, "approved"), attached],
    );
    expect(await cleanupUnattachedReceipts(t.db)).toBe(1);
    const gone = await admin<{ id: string }>(
      "SELECT id FROM documents WHERE deleted_at IS NOT NULL",
    );
    expect(gone.map((r) => r.id)).toEqual([old]);
    expect(await cleanupUnattachedReceipts(t.db)).toBe(0);
  });

  it("deletes a buy-out, its request and receipt after seven years, and one marked by hand", async () => {
    const storage = memoryStorage();
    const old = await paidBuyout(9);
    const recent = await paidBuyout(1);
    await renderPaymentReceipt(t.db, storage, {
      clubId: club,
      paymentId: old.paymentId,
      refundId: null,
    });
    const manual = uuidv7();
    await admin(
      `INSERT INTO duty_buyouts (id, club_id, group_id, season_id, counts_for_person_id, shares,
         amount_minor, currency, status, source, paid_on)
       VALUES ($1, $2, $3, $4, $5, 1, 30000, 'SEK', 'paid', 'manual', '2015-06-01')`,
      [manual, club, group, season, child],
    );
    await backdate([
      [
        "UPDATE payments SET updated_at = now() - interval '9 years' WHERE id = $1",
        [old.paymentId],
      ],
      ["UPDATE duty_buyouts SET updated_at = now() - interval '9 years' WHERE id = $1", [manual]],
    ]);
    expect(await runPaymentsRetention(retention, new Date(), storage)).toEqual({
      requests: 1,
      buyouts: 2,
    });
    expect(storage.objects.size).toBe(0);
    const kept = await admin<{ id: string }>("SELECT id FROM duty_buyouts");
    const ids = kept.map((r) => r.id);
    expect(ids).toContain(recent.buyoutId);
    expect(ids).not.toContain(old.buyoutId);
  });

  it("keeps an invoice whose payer still has a credit from it, then deletes both", async () => {
    const id = uuidv7();
    await admin(
      `INSERT INTO fee_invoices (id, club_id, kind, number, payer_person_id, issue_date, due_date,
         reference, currency, total_minor, paid_minor, status, bank_account_kind, bank_account)
       VALUES ($1, $2, 'invoice', 1, $3, '2015-01-01', '2015-02-01', '1016', 'SEK', 30000, 30000,
         'paid', 'bankgiro', '50501055')`,
      [id, club, parent],
    );
    await admin(
      `INSERT INTO fee_payer_credits (club_id, payer_person_id, source, amount_minor,
         remaining_minor, currency, invoice_id) VALUES ($1, $2, 'overpayment', 500, 500, 'SEK', $3)`,
      [club, parent, id],
    );
    const old = "now() - interval '9 years'";
    await backdate([
      [`UPDATE fee_invoices SET updated_at = ${old} WHERE id = $1`, [id]],
      [`UPDATE fee_payer_credits SET updated_at = ${old} WHERE invoice_id = $1`, [id]],
    ]);
    expect(await runFeesRetention(retention, null, new Date())).toEqual({ invoices: 0 });
    await backdate([
      ["UPDATE fee_payer_credits SET remaining_minor = 0 WHERE invoice_id = $1", [id]],
    ]);
    expect(await runFeesRetention(retention, null, new Date())).toEqual({ invoices: 1 });
    expect(await admin("SELECT id FROM fee_payer_credits")).toEqual([]);
  });
});
