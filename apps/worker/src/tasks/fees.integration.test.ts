// SPDX-License-Identifier: AGPL-3.0-only
// Member fees in the worker (P3.7 part B): the PDFs of an invoice and a
// reminder rendered and stored once; the payer told of an invoice, a credit
// note and a reminder (never the child the fee is for); the daily job's
// notice before the due date and the overdue mark, each once; settled
// invoices and their PDFs deleted after seven years, open ones kept.

import { createDatabase, type Database, outbox } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { uuidv7 } from "@laganda/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { notificationsHandler } from "../notifications/handler.ts";
import {
  feesDocumentsHandler,
  renderFeeDocument,
  runFeeRuns,
  runFeesDaily,
  runFeesRetention,
} from "./fees.ts";

let t: TestDatabase;
let retention: Database;
const club = uuidv7();
const parent = uuidv7();
const child = uuidv7();
const DAY = 86_400_000;

const admin = async <T extends Record<string, unknown>>(text: string, values: unknown[] = []) =>
  (await t.query<T>("admin", text, values)).rows;

const iso = (offsetDays: number) =>
  new Date(Date.now() + offsetDays * DAY).toISOString().slice(0, 10);

let nextNumber = 1;
/** An invoice of the child's fee to the parent, issued and due as given. */
async function invoice(o: {
  issued: number;
  due: number;
  status?: "open" | "partly_paid" | "paid";
}): Promise<string> {
  const id = uuidv7();
  const number = nextNumber++;
  const status = o.status ?? "open";
  await admin(
    `INSERT INTO fee_invoices (id, club_id, kind, number, payer_person_id, issue_date, due_date,
       reference, currency, total_minor, paid_minor, status, bank_account_kind, bank_account)
     VALUES ($1, $2, 'invoice', $3, $4, $5, $6, $7, 'SEK', 30000, $8, $9, 'bankgiro', '50501055')`,
    [
      id,
      club,
      number,
      parent,
      iso(o.issued),
      iso(o.due),
      `10${number}`.padEnd(4, "0"),
      status === "paid" ? 30000 : 0,
      status,
    ],
  );
  await admin(
    `INSERT INTO fee_invoice_lines (club_id, invoice_id, person_id, period_start, period_end,
       description, base_minor, amount_minor, vat_code)
     VALUES ($1, $2, $3, '2030-01-01', '2030-12-31', 'Medlemsavgift', 30000, 30000, 'se.exempt')`,
    [club, id, child],
  );
  return id;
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
         ($1, 'Anna', 'Avgift', '1985-01-01'), ($2, 'Maja', 'Avgift', '2015-04-01')`,
      [parent, child],
    );
    await c.query(
      "INSERT INTO accounts (person_id, email, email_verified_at) VALUES ($1, $2, now())",
      [parent, `anna-${parent.slice(-8)}@example.test`],
    );
    await c.query(
      `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
       VALUES ($1, 'Avgift IF', $2, 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK')`,
      [club, `avgift-${club.slice(-8)}`],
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
    await c.query(
      `INSERT INTO fee_settings (club_id, bank_account_kind, bank_account, terms, due_notice_days)
       VALUES ($1, 'bankgiro', '50501055', 'Betalning inom 30 dagar.', 3)`,
      [club],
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

const publish = (type: Parameters<typeof outbox.publish>[1], payload: object) =>
  t.db.withSystem("test", { clubId: club }, (tx) => outbox.publish(tx, type, payload as never));

const handler = () =>
  notificationsHandler({
    channels: { email: true, push: false },
    mail: { webUrl: "https://laganda.test", invitationTokenKey: undefined },
  });

const notices = async (personId: string) =>
  admin<{ type: string; subject_type: string; subject_id: string }>(
    `SELECT type, subject_type, subject_id FROM notifications WHERE recipient_person_id = $1
     ORDER BY id`,
    [personId],
  );

describe("documents", () => {
  it("renders an invoice's and a reminder's PDF once, and queues them from the events", async () => {
    const storage = memoryStorage();
    const id = await invoice({ issued: -40, due: -20 });
    expect(await renderFeeDocument(t.db, null, { clubId: club, invoiceId: id })).toBe("no_storage");
    expect(await renderFeeDocument(t.db, storage, { clubId: club, invoiceId: id })).toBe("stored");
    const key = `fees/${club}/${id}.pdf`;
    expect(storage.objects.get(key)?.subarray(0, 5).toString()).toBe("%PDF-");
    const [row] = await admin<{ pdf_object_key: string; pdf_sha256: string }>(
      "SELECT pdf_object_key, pdf_sha256 FROM fee_invoices WHERE id = $1",
      [id],
    );
    expect(row).toMatchObject({ pdf_object_key: key });
    expect(row!.pdf_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(await renderFeeDocument(t.db, storage, { clubId: club, invoiceId: id })).toBe("exists");

    const reminderId = uuidv7();
    await admin(
      `INSERT INTO fee_invoice_reminders (id, club_id, invoice_id, step, sent_on, due_date,
         balance_minor, fee_minor) VALUES ($1, $2, $3, 1, $4, $5, 30000, 6000)`,
      [reminderId, club, id, iso(-5), iso(5)],
    );
    expect(await renderFeeDocument(t.db, storage, { clubId: club, reminderId })).toBe("stored");
    expect(storage.objects.has(`fees/${club}/${id}-r1.pdf`)).toBe(true);

    // The events queue one job per document.
    const issued = await publish("invoice.issued", { clubId: club, invoiceIds: [id] });
    await outbox.dispatch(t.db, issued, [feesDocumentsHandler()]);
    const reminded = await publish("invoice.reminded", { clubId: club, reminderIds: [reminderId] });
    await outbox.dispatch(t.db, reminded, [feesDocumentsHandler()]);
    const jobs = await admin<{ key: string }>(
      `SELECT key FROM graphile_worker.jobs WHERE task_identifier = 'fees:render_pdf' ORDER BY key`,
    );
    expect(jobs.map((j) => j.key).sort()).toEqual(
      [`fees:pdf:${id}`, `fees:pdf:${reminderId}`].sort(),
    );
  });
});

describe("notices", () => {
  it("tells the payer of an invoice and a reminder, never the child", async () => {
    const id = await invoice({ issued: 0, due: 30 });
    await outbox.dispatch(
      t.db,
      await publish("invoice.issued", { clubId: club, invoiceIds: [id] }),
      [handler()],
    );
    const reminderId = uuidv7();
    await admin(
      `INSERT INTO fee_invoice_reminders (id, club_id, invoice_id, step, sent_on, due_date,
         balance_minor) VALUES ($1, $2, $3, 1, $4, $5, 30000)`,
      [reminderId, club, id, iso(0), iso(10)],
    );
    await outbox.dispatch(
      t.db,
      await publish("invoice.reminded", { clubId: club, reminderIds: [reminderId] }),
      [handler()],
    );
    const mine = (await notices(parent)).filter((n) => n.subject_id === id);
    expect(mine.map((n) => [n.type, n.subject_type])).toEqual([
      ["fee.invoice", "fee_invoice"],
      ["fee.reminder", "fee_invoice"],
    ]);
    expect(await notices(child)).toEqual([]);
  });

  it("the daily job sends a notice before the due date and marks overdue invoices, once each", async () => {
    await admin(
      "UPDATE fee_invoices SET status = 'paid', paid_minor = total_minor WHERE club_id = $1",
      [club],
    );
    const overdue = await invoice({ issued: -40, due: -1 });
    const soon = await invoice({ issued: -20, due: 2 });
    const justIssued = await invoice({ issued: 0, due: 2 });
    const later = await invoice({ issued: -5, due: 20 });
    const paid = await invoice({ issued: -40, due: -5, status: "paid" });
    const now = new Date();
    expect(await runFeesDaily(t.db, now)).toEqual({ notices: 1, overdue: 1 });
    const events = await admin<{ type: string; payload: { invoiceIds: string[] } }>(
      `SELECT type, payload FROM outbox.events
       WHERE club_id = $1 AND type IN ('invoice.overdue', 'invoice.due_soon') ORDER BY id`,
      [club],
    );
    expect(events.map((e) => [e.type, e.payload.invoiceIds])).toEqual([
      ["invoice.overdue", [overdue]],
      ["invoice.due_soon", [soon]],
    ]);
    expect(await runFeesDaily(t.db, now)).toEqual({ notices: 0, overdue: 0 });
    const flags = await admin<{ id: string; overdue: boolean; noticed: boolean }>(
      `SELECT id, overdue_at IS NOT NULL AS overdue, due_notice_sent_at IS NOT NULL AS noticed
       FROM fee_invoices WHERE id = ANY ($1::uuid[])`,
      [[justIssued, later, paid]],
    );
    expect(flags.every((f) => !f.overdue && !f.noticed)).toBe(true);
  });
});

describe("fee runs (P3.10)", () => {
  const run = async (status: string, ageMinutes: number, verified = false) => {
    const id = uuidv7();
    await admin(
      `INSERT INTO fee_invoice_runs (id, club_id, name, plan_ids, on_date, grouping, issue_date,
         currency, by_person_id, status, invoice_count,
         total_minor, verified_at)
       VALUES ($1, $2, 'Avgifter', $3, now(), 'per_payer', now(), 'SEK', $4, $5, 9, 90,
         CASE WHEN $6 THEN now() END)`,
      [id, club, [uuidv7()], parent, status, verified],
    );
    await admin(
      `INSERT INTO fee_run_drafts (club_id, run_id, position, batch, payer_person_id, due_date, lines)
       VALUES ($1, $2, 1, 0, $3, now(), '[]')`,
      [club, id, parent],
    );
    // updated_at is the trigger's: set it back as the owner, past it.
    await admin("ALTER TABLE fee_invoice_runs DISABLE TRIGGER USER");
    await admin(
      "UPDATE fee_invoice_runs SET updated_at = now() - make_interval(mins => $2) WHERE id = $1",
      [id, ageMinutes],
    );
    await admin("ALTER TABLE fee_invoice_runs ENABLE TRIGGER USER");
    return id;
  };

  it("takes up runs whose job was lost, and drops those nobody confirmed for a week", async () => {
    const week = 7 * 24 * 60 + 5;
    const [working, lost, shown, old, broken] = [
      await run("confirming", 0, true),
      await run("confirming", 10, true),
      await run("previewed", 60),
      await run("previewed", week),
      await run("failed", week, true),
    ];
    expect(await runFeeRuns(t.db, new Date())).toEqual({ woken: 1, deleted: 1 });
    const jobs = await admin<{ key: string }>(
      "SELECT key FROM graphile_worker.jobs WHERE key LIKE 'fees:run:%'",
    );
    expect(jobs.map((j) => j.key)).toEqual([`fees:run:${lost}`]);
    const left = await admin<{ id: string; status: string; drafts: number; n: number }>(
      `SELECT r.id, r.status, r.invoice_count AS n,
         (SELECT count(*)::int FROM fee_run_drafts d WHERE d.run_id = r.id) AS drafts
       FROM fee_invoice_runs r WHERE r.id = ANY ($1) ORDER BY r.id`,
      [[working, lost, shown, old, broken]],
    );
    expect(left).toEqual([
      { id: working, status: "confirming", drafts: 1, n: 9 },
      { id: lost, status: "confirming", drafts: 1, n: 9 },
      { id: shown, status: "previewed", drafts: 1, n: 9 },
      // What it sent (nothing here) is what it is; the rest is dropped.
      { id: broken, status: "confirmed", drafts: 0, n: 0 },
    ]);
  });
});

describe("retention", () => {
  it("deletes settled invoices and their PDFs after seven years, never an open one", async () => {
    const storage = memoryStorage();
    const old = await invoice({ issued: -9 * 366, due: -9 * 366 + 30, status: "paid" });
    const stillOpen = await invoice({ issued: -9 * 366, due: -9 * 366 + 30 });
    await renderFeeDocument(t.db, storage, { clubId: club, invoiceId: old });
    // Back-date the last change (the update trigger would set it to now).
    const c = await t.connect("admin");
    try {
      await c.query("SET session_replication_role = replica");
      await c.query(
        "UPDATE fee_invoices SET updated_at = now() - interval '9 years' WHERE id IN ($1, $2)",
        [old, stillOpen],
      );
    } finally {
      await c.end();
    }
    expect(storage.objects.size).toBe(1);
    expect(await runFeesRetention(retention, storage, new Date())).toEqual({ invoices: 1 });
    const left = await admin<{ id: string }>("SELECT id FROM fee_invoices WHERE id IN ($1, $2)", [
      old,
      stillOpen,
    ]);
    expect(left.map((r) => r.id)).toEqual([stillOpen]);
    expect(storage.objects.size).toBe(0);
  });
});
