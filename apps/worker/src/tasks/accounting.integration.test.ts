// SPDX-License-Identifier: AGPL-3.0-only
// accounting:retention (#28, #37) against a test database, today's date and
// books dated years back: a Swedish club's fiscal years past seven years
// after their calendar year are deleted whole (vouchers, lines, attachments,
// series, opening balances, adoptions, reopenings with their signatures),
// a later year's reversal and a payment request lose their reference, the
// year inside its period is told once to those who read the books and the
// one after it is untouched; a Norwegian club follows its own five years;
// a team cash desk's rows through the cutoff go (an entry reversed later
// stays with its reversal), the balance through a date stays right, a
// closed desk with nothing left is deleted, receipts linked nowhere else
// are deleted as files (ADR 0049); payments:retention waits for the share;
// nothing else of the club or another club is touched; the API's role
// cannot reach the system path. A second run does nothing.

import { createDatabase, type Database, outbox, sql } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { uuidv7 } from "@laganda/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { notificationsHandler } from "../notifications/handler.ts";
import { runAccountingRetention } from "./accounting.ts";
import { runPaymentsRetention } from "./payments.ts";

let t: TestDatabase;
let retention: Database;

const admin = async <R extends Record<string, unknown> = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
) => (await t.query<R>("admin", text, values)).rows;

const treasurer = uuidv7();
const manager = uuidv7();
const member = uuidv7();
const se = uuidv7();
const other = uuidv7();
const no = uuidv7();

async function person(id: string) {
  await admin("INSERT INTO people (id, given_name, family_name) VALUES ($1, 'K', 'R')", [id]);
  await admin("INSERT INTO accounts (person_id, email, email_verified_at) VALUES ($1, $2, now())", [
    id,
    `${id}@example.test`,
  ]);
}

async function club(id: string, country: "SE" | "NO") {
  const c = await t.connect("admin");
  try {
    await c.query("BEGIN");
    await c.query(
      `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
       VALUES ($1, 'Kassa IF', $2, $3, $4, $5, $6)`,
      [
        id,
        `kassa-${id.slice(-8)}`,
        country,
        country === "SE" ? "sv-SE" : "nb-NO",
        country === "SE" ? "Europe/Stockholm" : "Europe/Oslo",
        country === "SE" ? "SEK" : "NOK",
      ],
    );
    await c.query(
      "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'club_manager')",
      [id, manager],
    );
    await c.query("COMMIT");
  } finally {
    await c.end();
  }
  await admin(
    `INSERT INTO accounting_accounts (club_id, number, name, kind)
     VALUES ($1, '1930', 'Bank', 'asset'), ($1, '3010', 'Avgifter', 'income')`,
    [id],
  );
}

const account = async (clubId: string, number: string) =>
  (
    await admin<{ id: string }>(
      "SELECT id FROM accounting_accounts WHERE club_id = $1 AND number = $2",
      [clubId, number],
    )
  )[0]!.id;

/** A fiscal year (open), its series A and an opening balance. */
async function fiscalYear(clubId: string, startsOn: string, endsOn: string) {
  const [year] = await admin<{ id: string }>(
    `INSERT INTO accounting_fiscal_years (club_id, starts_on, ends_on, currency, method)
     VALUES ($1, $2, $3, 'SEK', 'accrual') RETURNING id`,
    [clubId, startsOn, endsOn],
  );
  const [series] = await admin<{ id: string }>(
    "INSERT INTO accounting_series (club_id, fiscal_year_id, code, name) VALUES ($1, $2, 'A', 'A') RETURNING id",
    [clubId, year!.id],
  );
  await admin(
    `INSERT INTO accounting_opening_balances (club_id, fiscal_year_id, account_id, amount_minor)
     VALUES ($1, $2, $3, 1000)`,
    [clubId, year!.id, await account(clubId, "1930")],
  );
  return { id: year!.id, series: series!.id };
}

let number = 0;
/** A posted voucher of 100 (bank against income) dated in its year. */
async function voucher(
  clubId: string,
  year: { id: string; series: string },
  date: string,
  options: { reverses?: string; documentId?: string } = {},
) {
  const [v] = await admin<{ id: string }>(
    `INSERT INTO accounting_vouchers (club_id, fiscal_year_id, series_id, date, text, reverses_voucher_id)
     VALUES ($1, $2, $3, $4, 'Avgift', $5) RETURNING id`,
    [clubId, year.id, year.series, date, options.reverses ?? null],
  );
  await admin(
    `INSERT INTO accounting_voucher_lines (club_id, voucher_id, position, account_id, amount_minor)
     VALUES ($1, $2, 1, $3, 100), ($1, $2, 2, $4, -100)`,
    [clubId, v!.id, await account(clubId, "1930"), await account(clubId, "3010")],
  );
  await admin(
    "UPDATE accounting_vouchers SET status = 'posted', number = $2, posted_at = now() WHERE id = $1",
    [v!.id, ++number],
  );
  if (options.documentId) {
    await admin(
      "INSERT INTO accounting_voucher_attachments (club_id, voucher_id, document_id) VALUES ($1, $2, $3)",
      [clubId, v!.id, options.documentId],
    );
  }
  return v!.id;
}

const close = (yearId: string) =>
  admin("UPDATE accounting_fiscal_years SET status = 'closed', closed_at = now() WHERE id = $1", [
    yearId,
  ]);

async function folder(clubId: string, purpose: "files" | "receipts") {
  const [audience] = await admin<{ id: string }>(
    "INSERT INTO audiences (club_id) VALUES ($1) RETURNING id",
    [clubId],
  );
  const [f] = await admin<{ id: string }>(
    "INSERT INTO document_folders (club_id, name, audience_id, purpose) VALUES ($1, $3, $2, $3) RETURNING id",
    [clubId, audience!.id, purpose],
  );
  return f!.id;
}

async function document(clubId: string, folderId: string) {
  const [d] = await admin<{ id: string }>(
    "INSERT INTO documents (club_id, folder_id, name) VALUES ($1, $2, 'Kvitto') RETURNING id",
    [clubId, folderId],
  );
  return d!.id;
}

async function desk(clubId: string, name: string, closedAt: string | null = null) {
  const [g] = await admin<{ id: string }>(
    "INSERT INTO groups (club_id, kind, name) VALUES ($1, 'team', $2) RETURNING id",
    [clubId, name],
  );
  const [d] = await admin<{ id: string }>(
    `INSERT INTO cash_desks (club_id, group_id, name, holding, currency, status, closed_at)
     VALUES ($1, $2, $3, 'cash', 'SEK', $4, $5) RETURNING id`,
    [clubId, g!.id, name, closedAt ? "closed" : "active", closedAt],
  );
  return d!.id;
}

const entryNumbers = new Map<string, number>();
async function entry(
  clubId: string,
  deskId: string,
  date: string,
  kind: string,
  amount: number,
  extra: { reverses?: string; transfer?: string; contribution?: string; share?: string } = {},
) {
  const n = (entryNumbers.get(deskId) ?? 0) + 1;
  entryNumbers.set(deskId, n);
  const [e] = await admin<{ id: string }>(
    `INSERT INTO cash_desk_entries (club_id, desk_id, number, entry_date, kind, amount_minor, currency,
       text, receipt_status, reverses_entry_id, transfer_id, contribution_id, share_id)
     VALUES ($1, $2, $3, $4, $5, $6, 'SEK', 'Kiosk', 'not_needed', $7, $8, $9, $10) RETURNING id`,
    [
      clubId,
      deskId,
      n,
      date,
      kind,
      amount,
      extra.reverses ?? null,
      extra.transfer ?? null,
      extra.contribution ?? null,
      extra.share ?? null,
    ],
  );
  await admin("UPDATE cash_desks SET balance_minor = balance_minor + $2 WHERE id = $1", [
    deskId,
    amount,
  ]);
  return e!.id;
}

const ids = {} as Record<string, string>;

beforeAll(async () => {
  t = await createTestDatabase();
  retention = createDatabase({ url: t.url("retention"), max: 1 });
  for (const p of [treasurer, manager, member]) await person(p);
  await club(se, "SE");
  await club(other, "SE");
  await club(no, "NO");
  await admin(
    "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'treasurer')",
    [se, treasurer],
  );

  // The Swedish club's books: 2017 and 2018 are past (deleted from 2025-01-01
  // and 2026-01-01), 2019 goes on 2027-01-01 (inside 90 days), 2020 later.
  const files = await folder(se, "files");
  ids.receipt2017 = await document(se, files);
  ids.shared = await document(se, files);
  const y2017 = await fiscalYear(se, "2017-01-01", "2017-12-31");
  const y2018 = await fiscalYear(se, "2018-01-01", "2018-12-31");
  const y2019 = await fiscalYear(se, "2019-01-01", "2019-12-31");
  const y2020 = await fiscalYear(se, "2020-01-01", "2020-12-31");
  Object.assign(ids, { y2017: y2017.id, y2018: y2018.id, y2019: y2019.id, y2020: y2020.id });
  ids.v2017 = await voucher(se, y2017, "2017-03-01", { documentId: ids.receipt2017 });
  await admin(
    "INSERT INTO accounting_voucher_attachments (club_id, voucher_id, document_id) VALUES ($1, $2, $3)",
    [se, ids.v2017, ids.shared],
  );
  // A reversal within the year and one in a later year.
  await voucher(se, y2017, "2017-04-01", { reverses: ids.v2017 });
  ids.v2019 = await voucher(se, y2019, "2019-02-01", {
    reverses: ids.v2017,
    documentId: ids.shared,
  });
  ids.v2020 = await voucher(se, y2020, "2020-02-01");
  for (const y of [y2017, y2018, y2019]) await close(y.id);
  await admin(
    `INSERT INTO accounting_year_adoptions (club_id, fiscal_year_id, body, adopted_on)
     VALUES ($1, $2, 'annual_meeting', '2018-03-15')`,
    [se, y2017.id],
  );
  const [reopening] = await admin<{ id: string }>(
    `INSERT INTO accounting_year_reopenings (club_id, fiscal_year_id, reason, required_signatures,
       requires_auditor, status, expires_at, decided_at)
     VALUES ($1, $2, 'Ett fel i en verifikation', 2, false, 'refused', now(), now()) RETURNING id`,
    [se, y2017.id],
  );
  await admin(
    `INSERT INTO accounting_year_reopening_signatures (club_id, reopening_id, signer_person_id, role,
       decision, level, provider, sha256, signed_at)
     VALUES ($1, $2, $3, 'treasurer', 'refuse', 'simple', 'test', $4, now())`,
    [se, reopening!.id, treasurer, "a".repeat(64)],
  );
  const [request] = await admin<{ id: string }>(
    `INSERT INTO payment_requests (club_id, purpose, resource_id, person_id, amount_minor, currency,
       description, voucher_id, created_at)
     VALUES ($1, 'event_registration', $2, $3, 100, 'SEK', 'Cup', $4, '2017-03-01')
     RETURNING id`,
    [se, uuidv7(), member, ids.v2017],
  );
  ids.request2017 = request!.id;

  // Team cash desks: the cutoff is 2018-12-31 (the years 2017 and 2018).
  const receipts = await folder(se, "receipts");
  ids.deskReceipt = await document(se, receipts);
  ids.desk = await desk(se, "P2010");
  ids.closedDesk = await desk(se, "P2008", "2018-06-01T12:00:00Z");
  const deposit = await entry(se, ids.desk, "2018-03-01", "deposit", 1000);
  await admin(
    "INSERT INTO cash_desk_entry_receipts (club_id, entry_id, document_id) VALUES ($1, $2, $3)",
    [se, deposit, ids.deskReceipt],
  );
  await entry(se, ids.desk, "2018-05-01", "cost", -300);
  ids.reversed = await entry(se, ids.desk, "2018-06-01", "cost", -200);
  ids.reversal = await entry(se, ids.desk, "2019-02-01", "reversal", 200, {
    reverses: ids.reversed,
  });
  ids.recent = await entry(se, ids.desk, "2020-01-01", "deposit", 500);
  await entry(se, ids.closedDesk, "2018-01-10", "deposit", 400);
  const [transfer] = await admin<{ id: string }>(
    `INSERT INTO cash_desk_transfers (club_id, from_desk_id, to_desk_id, amount_minor, currency,
       transfer_date, text)
     VALUES ($1, $2, $3, 100, 'SEK', '2018-04-01', 'Till P2008') RETURNING id`,
    [se, ids.desk, ids.closedDesk],
  );
  const out = await entry(se, ids.desk, "2018-04-01", "transfer_out", -100, {
    transfer: transfer!.id,
  });
  const into = await entry(se, ids.closedDesk, "2018-04-01", "transfer_in", 100, {
    transfer: transfer!.id,
  });
  await admin("UPDATE cash_desk_transfers SET from_entry_id = $2, to_entry_id = $3 WHERE id = $1", [
    transfer!.id,
    out,
    into,
  ]);
  await admin(
    `INSERT INTO cash_desk_reconciliations (club_id, desk_id, through_date, statement_minor,
       desk_balance_minor, difference_minor)
     VALUES ($1, $2, '2018-12-31', 1, 1, 0), ($1, $2, '2020-01-31', 1, 1, 0)`,
    [se, ids.desk],
  );
  const [contribution] = await admin<{ id: string }>(
    `INSERT INTO cash_desk_contributions (club_id, desk_id, title, amount_minor, currency, due_date,
       status, created_at, updated_at)
     VALUES ($1, $2, 'Cup', 250, 'SEK', '2018-04-30', 'closed', '2018-04-01', '2018-05-01') RETURNING id`,
    [se, ids.desk],
  );
  const [shareRequest] = await admin<{ id: string }>(
    `INSERT INTO payment_requests (club_id, purpose, resource_id, person_id, amount_minor, currency,
       description, status, paid_at, created_at)
     VALUES ($1, 'cash_desk_contribution', $2, $3, 250, 'SEK', 'Cup', 'paid', '2018-04-10', '2018-04-01')
     RETURNING id`,
    [se, contribution!.id, member],
  );
  ids.shareRequest = shareRequest!.id;
  const [share] = await admin<{ id: string }>(
    `INSERT INTO cash_desk_contribution_shares (club_id, contribution_id, desk_id, person_id,
       payment_request_id, status, paid_at)
     VALUES ($1, $2, $3, $4, $5, 'paid', '2018-04-10') RETURNING id`,
    [se, contribution!.id, ids.desk, member, shareRequest!.id],
  );
  await entry(se, ids.desk, "2018-04-10", "contribution", 250, {
    contribution: contribution!.id,
    share: share!.id,
  });
  ids.contribution = contribution!.id;

  // Another Swedish club with only kept books and a recent desk.
  const otherYear = await fiscalYear(other, "2020-01-01", "2020-12-31");
  ids.otherYear = otherYear.id;
  ids.otherVoucher = await voucher(other, otherYear, "2020-05-01");
  ids.otherDesk = await desk(other, "F2012");
  await entry(other, ids.otherDesk, "2020-05-01", "deposit", 100);

  // A Norwegian club with broken years: the one ending 2021-06-30 goes on
  // 2026-07-01 (five years), the next on 2027-07-01 (no notice yet).
  const no2021 = await fiscalYear(no, "2020-07-01", "2021-06-30");
  const no2022 = await fiscalYear(no, "2021-07-01", "2022-06-30");
  Object.assign(ids, { no2021: no2021.id, no2022: no2022.id });
  await voucher(no, no2021, "2020-09-01");
  ids.no2022Voucher = await voucher(no, no2022, "2021-09-01");
}, 120_000);

afterAll(async () => {
  await retention?.close();
  await t?.drop();
});

const count = async (sqlText: string, values: unknown[]) =>
  Number((await admin<{ n: number }>(sqlText, values))[0]!.n);

describe("accounting:retention", () => {
  it("is not reachable from the API's role", async () => {
    await expect(t.query("app", "SELECT app.purge_fiscal_year($1)", [ids.y2017])).rejects.toThrow(
      /permission denied/,
    );
    await expect(
      t.query("app", "SELECT app.purge_cash_desk($1, '2018-12-31')", [ids.desk]),
    ).rejects.toThrow(/permission denied/);
    // Even with the flag set, a posted voucher stays (the retention role only).
    const c = await t.connect("admin");
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('app.purge_fiscal_year', $1, true)", [ids.y2017]);
      await expect(
        c.query("DELETE FROM accounting_vouchers WHERE id = $1", [ids.v2017]),
      ).rejects.toThrow(/posted and kept/);
    } finally {
      await c.query("ROLLBACK");
      await c.end();
    }
    // The retention role deletes no single voucher outside a purge.
    await expect(
      retention.withSystem("test", { clubId: se }, (tx) =>
        tx.execute(sql`DELETE FROM public.accounting_vouchers WHERE id = ${ids.v2017}::uuid`),
      ),
    ).rejects.toThrow();
  });

  it("payments:retention waits for the cash desk's share", async () => {
    await runPaymentsRetention(retention, new Date());
    expect(
      await count("SELECT count(*)::int AS n FROM payment_requests WHERE id = $1", [
        ids.shareRequest,
      ]),
    ).toBe(1);
  });

  it("deletes past years and cash desk rows, tells about the next year once", async () => {
    const result = await runAccountingRetention(retention, new Date());
    expect(result).toMatchObject({
      noticed: 1,
      fiscalYears: 3,
      cashDesks: 2,
      desksDeleted: 1,
      documents: 2,
    });

    // Fiscal years: 2017, 2018 and the Norwegian 2020/21 are gone with everything in them.
    const years = await admin<{ id: string }>(
      "SELECT id FROM accounting_fiscal_years ORDER BY ends_on, id",
    );
    expect(years.map((y) => y.id).sort()).toEqual(
      [ids.y2019, ids.y2020, ids.otherYear, ids.no2022].sort(),
    );
    for (const table of [
      "accounting_vouchers",
      "accounting_series",
      "accounting_opening_balances",
      "accounting_year_adoptions",
      "accounting_year_reopenings",
    ]) {
      expect(
        await count(
          `SELECT count(*)::int AS n FROM ${table} WHERE fiscal_year_id = ANY ($1::uuid[])`,
          [[ids.y2017, ids.y2018, ids.no2021]],
        ),
        table,
      ).toBe(0);
    }
    expect(
      await count("SELECT count(*)::int AS n FROM accounting_year_reopening_signatures", []),
    ).toBe(0);
    expect(
      await count("SELECT count(*)::int AS n FROM accounting_voucher_lines WHERE voucher_id = $1", [
        ids.v2017,
      ]),
    ).toBe(0);
    // Kept years are whole; the later reversal and the payment lost their reference.
    const kept = await admin<{ id: string; reverses_voucher_id: string | null; lines: number }>(
      `SELECT v.id, v.reverses_voucher_id,
         (SELECT count(*)::int FROM accounting_voucher_lines l WHERE l.voucher_id = v.id) AS lines
       FROM accounting_vouchers v ORDER BY v.id`,
    );
    expect(kept.map((v) => v.id).sort()).toEqual(
      [ids.v2019, ids.v2020, ids.otherVoucher, ids.no2022Voucher].sort(),
    );
    expect(kept.every((v) => v.lines === 2 && v.reverses_voucher_id === null)).toBe(true);
    expect(
      await admin("SELECT voucher_id FROM payment_requests WHERE id = $1", [ids.request2017]),
    ).toEqual([{ voucher_id: null }]);
    expect(
      await count("SELECT count(*)::int AS n FROM accounting_accounts WHERE club_id = $1", [se]),
    ).toBe(2);

    // Receipts linked nowhere else are deleted as files; the one a kept year uses stays.
    const docs = await admin<{ id: string; deleted: boolean }>(
      "SELECT id, deleted_at IS NOT NULL AS deleted FROM documents WHERE club_id = $1",
      [se],
    );
    expect(Object.fromEntries(docs.map((d) => [d.id, d.deleted]))).toEqual({
      [ids.receipt2017!]: true,
      [ids.shared!]: false,
      [ids.deskReceipt!]: true,
    });
    expect(
      await count(
        "SELECT count(*)::int AS n FROM outbox.events WHERE type = 'documents.deleted' AND club_id = $1",
        [se],
      ),
    ).toBe(2);

    // The desk: rows through 2018 are gone except the entry reversed in 2019.
    const entries = await admin<{ id: string }>(
      "SELECT id FROM cash_desk_entries WHERE desk_id = $1 ORDER BY number",
      [ids.desk],
    );
    expect(entries.map((e) => e.id)).toEqual([ids.reversed, ids.reversal, ids.recent]);
    const [deskRow] = await admin<{ balance_minor: string; purged_minor: string }>(
      "SELECT balance_minor, purged_minor FROM cash_desks WHERE id = $1",
      [ids.desk],
    );
    // 1000 - 300 - 100 + 250 deleted; the kept entries and the purged sum make the balance.
    expect(Number(deskRow!.purged_minor)).toBe(850);
    expect(Number(deskRow!.balance_minor)).toBe(850 - 200 + 200 + 500);
    expect(
      await admin<{ through_date: string }>(
        "SELECT through_date::text FROM cash_desk_reconciliations WHERE desk_id = $1",
        [ids.desk],
      ),
    ).toEqual([{ through_date: "2020-01-31" }]);
    for (const table of [
      "cash_desk_contributions",
      "cash_desk_contribution_shares",
      "cash_desk_transfers",
    ]) {
      expect(
        await count(`SELECT count(*)::int AS n FROM ${table} WHERE club_id = $1`, [se]),
        table,
      ).toBe(0);
    }
    // The closed desk had nothing left: deleted.
    expect(
      await count("SELECT count(*)::int AS n FROM cash_desks WHERE id = $1", [ids.closedDesk]),
    ).toBe(0);
    expect(await count("SELECT count(*)::int AS n FROM groups WHERE club_id = $1", [se])).toBe(2);

    // Audited in the purges' transactions, by the system job.
    const events = await admin<{ action: string; resource_id: string; actor_kind: string }>(
      `SELECT action, resource_id, actor_kind FROM audit.events
       WHERE action IN ('accounting.fiscal_year.purged', 'cash_desk.purged') ORDER BY action, resource_id`,
    );
    expect(events).toEqual(
      [
        {
          action: "accounting.fiscal_year.purged",
          resource_id: ids.no2021,
          actor_kind: "system_job",
        },
        {
          action: "accounting.fiscal_year.purged",
          resource_id: ids.y2017,
          actor_kind: "system_job",
        },
        {
          action: "accounting.fiscal_year.purged",
          resource_id: ids.y2018,
          actor_kind: "system_job",
        },
        { action: "cash_desk.purged", resource_id: ids.closedDesk, actor_kind: "system_job" },
        { action: "cash_desk.purged", resource_id: ids.desk, actor_kind: "system_job" },
      ].sort((a, b) => (a.action + a.resource_id).localeCompare(b.action + b.resource_id)),
    );
    // Record history keeps the deleted rows for its own period (ADR 0017).
    expect(
      await count(
        `SELECT count(*)::int AS n FROM history.record_changes
         WHERE table_name = 'public.accounting_vouchers' AND operation = 'DELETE' AND record_id = $1`,
        [ids.v2017],
      ),
    ).toBe(1);

    // Another club: untouched.
    expect(
      await count("SELECT count(*)::int AS n FROM cash_desk_entries WHERE club_id = $1", [other]),
    ).toBe(1);
  });

  it("tells those who read the books once, 90 days before, with no amounts", async () => {
    const notices = await admin<{ id: string; payload: { fiscalYearId: string } }>(
      "SELECT id, payload FROM outbox.events WHERE type = 'accounting.fiscal_year.purge_soon'",
    );
    expect(notices.map((n) => n.payload)).toEqual([{ clubId: se, fiscalYearId: ids.y2019 }]);
    await outbox.dispatch(t.db, notices[0]!.id, [
      notificationsHandler({
        channels: { email: false, push: false },
        mail: { webUrl: "https://laganda.test", invitationTokenKey: undefined },
      }),
    ]);
    const rows = await admin<{ recipient_person_id: string; params: Record<string, string> }>(
      `SELECT recipient_person_id, params FROM notifications
       WHERE type = 'accounting.fiscal_year_purge_soon' ORDER BY recipient_person_id`,
    );
    expect(rows.map((r) => r.recipient_person_id).sort()).toEqual([manager, treasurer].sort());
    expect(rows[0]!.params).toEqual({
      date: "2027-01-01",
      startsOn: "2019-01-01",
      endsOn: "2019-12-31",
    });
  });

  it("does nothing more on the next run; payments:retention then deletes the request", async () => {
    const again = await runAccountingRetention(retention, new Date());
    expect(again).toEqual({
      noticed: 0,
      fiscalYears: 0,
      vouchers: 0,
      cashDesks: 0,
      cashDeskEntries: 0,
      desksDeleted: 0,
      documents: 0,
      budgets: 0,
    });
    expect(
      await count(
        "SELECT count(*)::int AS n FROM outbox.events WHERE type = 'accounting.fiscal_year.purge_soon'",
        [],
      ),
    ).toBe(1);
    await runPaymentsRetention(retention, new Date());
    expect(
      await count("SELECT count(*)::int AS n FROM payment_requests WHERE id = $1", [
        ids.shareRequest,
      ]),
    ).toBe(0);
  });
});
