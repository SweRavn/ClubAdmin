// SPDX-License-Identifier: AGPL-3.0-only
// The books' monthly sums (P3.10, ADR 0076) in the database: a posting adds
// itself once, at its commit, whichever way it is posted; drafts and rolled
// back postings leave nothing; the applications cannot write them. The
// backfill on a live database: vouchers posted before, during and after
// 0100's triggers and 0101 are each counted once, and rebuilding while
// others post loses nothing. The check finds a wrong sum and the rebuild
// mends it; another club's year is not reached. Purging a year takes its
// sums along.

import { readFileSync } from "node:fs";

import { sql } from "@laganda/db";
import { createTestDatabase, type TestDatabase, type TestSession } from "@laganda/db/testing";
import { uuidv7 } from "@laganda/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

let t: TestDatabase;
interface Books {
  club: string;
  year: string;
  series: string;
  bank: string;
  income: string;
  centre: string;
  next: number;
}
let one: Books;
let two: Books;

async function books(session: TestSession, startsOn = "2030-01-01", endsOn = "2030-12-31") {
  const club = uuidv7();
  const id = async (text: string, values: unknown[]) =>
    ((await session.query(text, values)).rows[0] as { id: string }).id;
  await session.query("BEGIN");
  await session.query(
    `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
     VALUES ($1, 'Summa IF', $2, 'SE', 'sv-SE', 'Europe/Stockholm', 'SEK')`,
    [club, `summa-${club.slice(-8)}`],
  );
  const person = await id(
    "INSERT INTO people (given_name, family_name) VALUES ('K', 'R') RETURNING id",
    [],
  );
  await session.query(
    "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'club_manager')",
    [club, person],
  );
  const year = await id(
    `INSERT INTO accounting_fiscal_years (club_id, starts_on, ends_on, currency, method)
     VALUES ($1, $2, $3, 'SEK', 'accrual') RETURNING id`,
    [club, startsOn, endsOn],
  );
  const series = await id(
    `INSERT INTO accounting_series (club_id, fiscal_year_id, code, name)
     VALUES ($1, $2, 'A', 'A') RETURNING id`,
    [club, year],
  );
  const account = (number: string, kind: string) =>
    id(
      `INSERT INTO accounting_accounts (club_id, number, name, kind)
       VALUES ($1, $2, $2, $3) RETURNING id`,
      [club, number, kind],
    );
  const bank = await account("1930", "asset");
  const income = await account("3010", "income");
  const centre = await id(
    `INSERT INTO accounting_objects (club_id, dimension, code, name)
     VALUES ($1, 'cost_centre', '100', 'Lag') RETURNING id`,
    [club],
  );
  await session.query("COMMIT");
  return { club, year, series, bank, income, centre, next: 1 } satisfies Books;
}

/** A voucher posted in one transaction; `commit: false` rolls it back. */
async function post(
  session: TestSession,
  b: Books,
  options: {
    month?: number;
    amount?: number;
    commit?: boolean;
    hold?: () => Promise<unknown>;
  } = {},
) {
  const number = b.next++;
  const amount = options.amount ?? 100;
  const date = `2030-${String(options.month ?? 1).padStart(2, "0")}-15`;
  await session.query("BEGIN");
  const { rows } = await session.query<{ id: string }>(
    `INSERT INTO accounting_vouchers (club_id, fiscal_year_id, series_id, date, text)
     VALUES ($1, $2, $3, $4, 'x') RETURNING id`,
    [b.club, b.year, b.series, date],
  );
  await session.query(
    `INSERT INTO accounting_voucher_lines
       (club_id, voucher_id, position, account_id, cost_centre_id, amount_minor)
     VALUES ($1, $2, 1, $3, NULL, $6), ($1, $2, 2, $4, $5, -$6::integer)`,
    [b.club, rows[0]!.id, b.bank, b.income, b.centre, amount],
  );
  await session.query(
    "UPDATE accounting_vouchers SET status = 'posted', number = $2, posted_at = now() WHERE id = $1",
    [rows[0]!.id, number],
  );
  await options.hold?.();
  await session.query(options.commit === false ? "ROLLBACK" : "COMMIT");
}

const rowsOf = async (b: Books) =>
  (
    await t.query<{
      month: string;
      account: string;
      centre: boolean;
      debit: number;
      credit: number;
    }>(
      "admin",
      `SELECT s.month::text, a.number AS account, s.cost_centre_id IS NOT NULL AS centre,
         debit_minor::integer AS debit, credit_minor::integer AS credit
       FROM accounting_period_sums s JOIN accounting_accounts a ON a.id = s.account_id
       WHERE s.fiscal_year_id = $1 ORDER BY s.month, a.number`,
      [b.year],
    )
  ).rows;
const totals = async (b: Books) =>
  (
    await t.query<{ wrong: number; credit: number; posted: number }>(
      "admin",
      `SELECT app.accounting_period_sums_mismatches($1) AS wrong,
         (SELECT coalesce(sum(credit_minor), 0)::integer FROM accounting_period_sums
          WHERE fiscal_year_id = $1) AS credit,
         (SELECT count(*)::integer FROM accounting_vouchers
          WHERE fiscal_year_id = $1 AND status = 'posted') AS posted`,
      [b.year],
    )
  ).rows[0]!;

/** Posts on several sessions until told to stop. */
function posting(sessions: TestSession[], all: Books[]) {
  let on = true;
  let posted = 0;
  const loops = sessions.map(async (session, i) => {
    for (let n = 0; on; n++) {
      // Every fifth posting is rolled back.
      const commit = n % 5 !== 4;
      await post(session, all[(i + n) % all.length]!, { month: 1 + ((i + n) % 12), commit });
      if (commit) posted++;
    }
  });
  return {
    count: () => posted,
    until: async (n: number) => {
      while (posted < n) await new Promise((r) => setTimeout(r, 5));
    },
    stop: async () => {
      on = false;
      await Promise.all(loops);
      return posted;
    },
  };
}

const migration = (name: string) =>
  readFileSync(
    new URL(`../../../../../packages/db/migrations/${name}.sql`, import.meta.url),
    "utf8",
  );

/** A transaction as the migration runner makes them. */
const asMigration = (text: string) =>
  `BEGIN; SELECT set_config('app.actor_kind', 'migration', true); ${text} COMMIT;`;

let sessions: TestSession[] = [];
/** The role that runs the migrations, held by row-level security like any other. */
let owner: TestSession;
beforeAll(async () => {
  t = await createTestDatabase();
  sessions = await Promise.all(Array.from({ length: 4 }, () => t.connect("admin")));
  owner = await t.connect("owner");
  one = await books(sessions[0]!);
  two = await books(sessions[0]!);
});
afterAll(async () => {
  await Promise.all([...sessions, owner].map((x) => x?.end()));
  await t?.drop();
});

describe("accounting_period_sums", () => {
  it("get a posting's lines at its commit, per month, account and cost centre", async () => {
    const [x] = sessions;
    await post(x!, one, { month: 1 });
    await post(x!, one, { month: 1, amount: 50 });
    await post(x!, one, { month: 2 });
    await post(x!, one, { month: 2, commit: false });
    expect(await rowsOf(one)).toEqual([
      { month: "2030-01-01", account: "1930", centre: false, debit: 150, credit: 0 },
      { month: "2030-01-01", account: "3010", centre: true, debit: 0, credit: 150 },
      { month: "2030-02-01", account: "1930", centre: false, debit: 100, credit: 0 },
      { month: "2030-02-01", account: "3010", centre: true, debit: 0, credit: 100 },
    ]);
    expect(await rowsOf(two)).toEqual([]);
  });

  it("are written by nobody else, and read by their own club only", async () => {
    const context = { actorKind: "person" as const, clubId: one.club, personId: uuidv7() };
    await expect(
      t.db.withTenant(context, (tx) =>
        tx.execute(sql`UPDATE accounting_period_sums SET debit_minor = 0`),
      ),
    ).rejects.toThrow();
    const seen = await t.db.withTenant({ ...context, clubId: two.club }, (tx) =>
      tx.execute(sql`SELECT 1 FROM accounting_period_sums`),
    );
    expect(seen.rows).toEqual([]);
    // Another club's year is not rebuilt.
    const other = await t.db.withTenant({ ...context, clubId: two.club }, (tx) =>
      tx.execute<{ n: number | null }>(
        sql`SELECT app.rebuild_accounting_period_sums(${one.year}::uuid) AS n`,
      ),
    );
    expect(other.rows[0]!.n).toBeNull();
  });

  it("the check finds a wrong, a missing and an extra sum; the rebuild mends them", async () => {
    await t.query(
      "admin",
      "UPDATE accounting_period_sums SET debit_minor = debit_minor + 1 WHERE fiscal_year_id = $1 AND month = '2030-01-01' AND debit_minor > 0",
      [one.year],
    );
    await t.query(
      "admin",
      "DELETE FROM accounting_period_sums WHERE fiscal_year_id = $1 AND month = '2030-02-01' AND debit_minor > 0",
      [one.year],
    );
    await t.query(
      "admin",
      `INSERT INTO accounting_period_sums (club_id, fiscal_year_id, month, account_id, debit_minor)
       VALUES ($1, $2, '2030-09-01', $3, 5)`,
      [one.club, one.year, one.bank],
    );
    expect((await totals(one)).wrong).toBe(3);
    const before = await t.db.withSystem("test", { clubId: one.club }, (tx) =>
      tx.execute<{ n: number }>(
        sql`SELECT app.rebuild_accounting_period_sums(${one.year}::uuid) AS n`,
      ),
    );
    expect(before.rows[0]!.n).toBe(4);
    expect(await totals(one)).toEqual({ wrong: 0, credit: 250, posted: 3 });
  });

  it("the backfill on a live database counts every posting once", async () => {
    // As before 0100: no triggers and no sums; the older API posts away.
    await t.query(
      "admin",
      `DROP TRIGGER accounting_vouchers_period_sums ON accounting_vouchers;
       DROP TRIGGER accounting_vouchers_period_sums_insert ON accounting_vouchers;`,
    );
    await t.query("admin", "TRUNCATE accounting_period_sums");
    const work = posting(sessions, [one, two]);
    await work.until(20);
    // 0100's last part, then 0101, each in its own transaction, while it posts.
    const structure = migration("0100_accounting_period_sums");
    const triggers = structure.slice(structure.indexOf("CREATE CONSTRAINT TRIGGER"));
    expect(triggers.match(/CREATE CONSTRAINT TRIGGER/g)).toHaveLength(2);
    for (const part of [triggers, migration("0101_accounting_period_sums_backfill")]) {
      const before = work.count();
      await owner.query(asMigration(part));
      await work.until(before + 20);
    }
    await work.stop();
    for (const b of [one, two]) {
      const sum = await totals(b);
      expect(sum.wrong).toBe(0);
      expect(sum.posted).toBeGreaterThan(15);
    }
    // Every posting in `two` is 100: nothing lost, nothing twice.
    const sum = await totals(two);
    expect(sum.credit).toBe(sum.posted * 100);
  }, 60_000);

  it("a posting that is held open during the backfill is counted once", async () => {
    // Posted before the rebuild starts, committed while it runs; and one that starts meanwhile.
    const { posted } = await totals(two);
    let rebuild: Promise<unknown> | undefined;
    await post(sessions[0]!, two, {
      month: 6,
      hold: async () => {
        rebuild = owner.query(asMigration(migration("0101_accounting_period_sums_backfill")));
        await post(sessions[1]!, two, { month: 6 });
      },
    });
    await rebuild;
    const sum = await totals(two);
    expect(sum).toEqual({ wrong: 0, posted: posted + 2, credit: (posted + 2) * 100 });
  });

  it("rebuilding again and again while others post loses nothing", async () => {
    const work = posting(sessions, [one, two]);
    for (let i = 0; i < 10; i++) {
      for (const b of [one, two]) {
        await t.db.withSystem("test", { clubId: b.club }, (tx) =>
          tx.execute(sql`SELECT app.rebuild_accounting_period_sums(${b.year}::uuid)`),
        );
      }
      await work.until(work.count() + 5);
    }
    await work.stop();
    expect((await totals(one)).wrong).toBe(0);
    const sum = await totals(two);
    expect(sum).toMatchObject({ wrong: 0, credit: sum.posted * 100 });
  }, 60_000);

  it("go with their year when retention purges it", async () => {
    const [x] = sessions;
    const old = await books(x!, "2010-01-01", "2010-12-31");
    await t.query(
      "admin",
      `INSERT INTO accounting_period_sums (club_id, fiscal_year_id, month, account_id, debit_minor)
       VALUES ($1, $2, '2010-01-01', $3, 5)`,
      [old.club, old.year, old.bank],
    );
    const retention = await t.connect("retention");
    try {
      await retention.query("BEGIN");
      await retention.query("SELECT set_config('app.club_id', $1, true)", [old.club]);
      await retention.query("SELECT app.purge_fiscal_year($1)", [old.year]);
      await retention.query("COMMIT");
    } finally {
      await retention.end();
    }
    expect(await rowsOf(old)).toEqual([]);
  });
});
