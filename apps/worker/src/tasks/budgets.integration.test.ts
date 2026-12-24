// SPDX-License-Identifier: AGPL-3.0-only
// The budgets' jobs (P3.10, ADR 0076) against a test database and the local
// object storage: papers become PDFs of their stored figures, once, with
// their real size and hash, readable from then on (not when the document
// was deleted meanwhile); the nightly check leaves right sums alone, mends
// wrong ones and compares adopted years on the first of the month; budgets
// go with the books of their period, by the club's country, with their
// papers' documents, and never earlier, whoever asks.

import { createDatabase, type Database } from "@laganda/db";
import { createTestDatabase, type TestDatabase } from "@laganda/db/testing";
import { loadEnvFiles } from "@laganda/server-kit";
import { ObjectStorage, objectStorageConfig } from "@laganda/server-kit/object-storage";
import { type BudgetPaperContent, uuidv7 } from "@laganda/shared";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { renderBudgetPaper } from "../budget-papers-pdf.ts";
import { runAccountingRetention } from "./accounting.ts";
import { checkPeriodSums, makeBudgetPaper } from "./budgets.ts";

loadEnvFiles();
const config = objectStorageConfig({
  S3_ENDPOINT: process.env.S3_ENDPOINT,
  S3_REGION: process.env.S3_REGION ?? "garage",
  S3_BUCKET_FILES: process.env.S3_BUCKET_FILES ?? "laganda-files",
  S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID,
  S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY,
});
if (!config) throw new Error("S3_* must be set (pnpm dev:services)");
const storage = new ObjectStorage(config);

let t: TestDatabase;
let retention: Database;
const person = uuidv7();
const admin = async <R extends Record<string, unknown>>(text: string, values: unknown[] = []) =>
  (await t.query<R>("admin", text, values)).rows;
const insert = async (text: string, values: unknown[]) =>
  (await admin<{ id: string }>(`${text} RETURNING id`, values))[0]!.id;

const content: BudgetPaperContent = {
  kind: "follow_up",
  title: "Budget 2030",
  versionNumber: 2,
  from: "2030-01-01",
  to: "2030-12-31",
  through: null,
  currency: "SEK",
  columns: ["budget", "outcome", "difference"],
  sections: ["Fotboll", "Innebandy – ungdom"].map((name) => ({
    heading: { text: name },
    rows: [
      { label: { key: "income" as const }, style: "heading" as const, values: [] },
      ...Array.from({ length: 40 }, (_, i) => ({
        label: { names: { sv: `Post ${i}`, en: `Item ${i}`, nb: `Post ${i}` } },
        style: "row" as const,
        values: [100_000 * i, i % 7 === 0 ? null : -50_050 * i, 0],
      })),
      { label: { key: "result" as const }, style: "total" as const, values: [1, -1, 0] },
    ],
  })),
};

async function club(country: "SE" | "NO") {
  const id = uuidv7();
  const c = await t.connect("admin");
  try {
    await c.query("BEGIN");
    await c.query(
      `INSERT INTO clubs (id, name, slug, country, default_locale, time_zone, currency)
       VALUES ($1, 'Budget IF', $2, $3, $4, 'Europe/Stockholm', 'SEK')`,
      [id, `budget-${id.slice(-8)}`, country, country === "SE" ? "sv-SE" : "nb-NO"],
    );
    await c.query(
      "INSERT INTO club_role_assignments (club_id, person_id, role) VALUES ($1, $2, 'club_manager')",
      [id, person],
    );
    await c.query("COMMIT");
  } finally {
    await c.end();
  }
  return id;
}

/** A budget with a version, a line and a paper whose document waits for its PDF. */
async function budget(clubId: string, startsOn: string, endsOn: string, status = "adopted") {
  const audience = await insert("INSERT INTO audiences (club_id) VALUES ($1)", [clubId]);
  const folder = await insert(
    "INSERT INTO document_folders (club_id, name, audience_id) VALUES ($1, $3, $2)",
    [clubId, audience, `Underlag ${startsOn}`],
  );
  const documentId = await insert(
    "INSERT INTO documents (club_id, folder_id, name) VALUES ($1, $2, 'Budget')",
    [clubId, folder],
  );
  const key = `documents/${clubId}/${documentId}/paper`;
  const versionId = await insert(
    `INSERT INTO document_versions (club_id, document_id, number, object_key, file_name, size,
       content_type, status, uploaded_by_person_id)
     VALUES ($1, $2, 1, $3, 'Budget.pdf', 204800, 'application/pdf', 'pending', $4)`,
    [clubId, documentId, key, person],
  );
  const id = await insert(
    `INSERT INTO budgets (club_id, name, starts_on, ends_on, currency, mode, outcome_from)
     VALUES ($1, 'Budget', $2, $3, 'SEK', 'categories', 'modules')`,
    [clubId, startsOn, endsOn],
  );
  const category = await insert(
    `INSERT INTO budget_categories (club_id, kind, names)
     VALUES ($1, 'cost', '{"sv":"F","en":"F","nb":"F"}')`,
    [clubId],
  );
  const version = await insert(
    "INSERT INTO budget_versions (club_id, budget_id, number) VALUES ($1, $2, 1)",
    [clubId, id],
  );
  await admin(
    "INSERT INTO budget_lines (club_id, version_id, category_id, amount_minor) VALUES ($1, $2, $3, 100)",
    [clubId, version, category],
  );
  const paper = await insert(
    `INSERT INTO budget_papers (club_id, budget_version_id, kind, document_id, document_version_id, content)
     VALUES ($1, $2, 'follow_up', $3, $4, $5)`,
    [clubId, version, documentId, versionId, JSON.stringify(content)],
  );
  if (status !== "draft") {
    await admin(
      "UPDATE budget_versions SET status = 'proposed', proposed_at = now() WHERE id = $1",
      [version],
    );
    await admin(
      "UPDATE budget_versions SET status = 'adopted', adopted_on = $2, adopted_by_body = 'board' WHERE id = $1",
      [version, startsOn],
    );
  }
  return { id, version, paper, documentId, versionId, key };
}

let se: string;
beforeAll(async () => {
  t = await createTestDatabase();
  retention = createDatabase({ url: t.url("retention"), max: 1 });
  await admin("INSERT INTO people (id, given_name, family_name) VALUES ($1, 'K', 'R')", [person]);
  se = await club("SE");
});
afterAll(async () => {
  await retention?.close();
  await t?.drop();
});

describe("budgets:papers", () => {
  it("makes the PDF once, publishes it and records its real size", async () => {
    const b = await budget(se, "2030-01-01", "2030-12-31", "draft");
    expect(await makeBudgetPaper(t.db, storage, se, b.paper)).toBe(true);
    const pdf = await storage.getObject(b.key, { maxBytes: 1_000_000 });
    expect(pdf!.subarray(0, 5).toString("latin1")).toBe("%PDF-");
    const [row] = await admin<Record<string, unknown>>(
      `SELECT v.status, v.size::integer, length(v.sha256) AS hash, d.current_version_id = v.id AS current,
         d.published_at IS NOT NULL AS published, p.rendered_at IS NOT NULL AS rendered
       FROM budget_papers p JOIN documents d ON d.id = p.document_id
       JOIN document_versions v ON v.id = p.document_version_id WHERE p.id = $1`,
      [b.paper],
    );
    expect(row).toEqual({
      status: "clean",
      size: pdf!.length,
      hash: 64,
      current: true,
      published: true,
      rendered: true,
    });
    expect(await makeBudgetPaper(t.db, storage, se, b.paper)).toBe(false);
    // Another club's job does not reach it.
    const other = await budget(se, "2031-01-01", "2031-12-31", "draft");
    expect(await makeBudgetPaper(t.db, storage, uuidv7(), other.paper)).toBe(false);
    // Its document was deleted before it was made.
    await admin("UPDATE documents SET deleted_at = now() WHERE id = $1", [other.documentId]);
    expect(await makeBudgetPaper(t.db, storage, se, other.paper)).toBe(false);
  });

  it("lays out every kind in every language, over several pages", async () => {
    for (const locale of ["sv", "en", "nb"] as const) {
      for (const kind of ["proposal", "follow_up", "income_statement", "balance_sheet"] as const) {
        const pdf = await renderBudgetPaper(
          locale,
          "Budget IF",
          { ...content, kind },
          "2030-02-01",
        );
        const pages = pdf.toString("latin1").match(/\/Type \/Page\b/g) ?? [];
        expect(pages.length).toBeGreaterThanOrEqual(2);
        expect(pages.length).toBeLessThanOrEqual(4);
      }
    }
    const empty = await renderBudgetPaper(
      "sv",
      "Budget IF",
      { ...content, sections: [] },
      "2030-02-01",
    );
    expect(empty.toString("latin1").match(/\/Type \/Page\b/g)).toHaveLength(1);
  });
});

describe("accounting:check_period_sums", () => {
  it("mends sums that differ; adopted years on the first of the month", async () => {
    const year = await insert(
      `INSERT INTO accounting_fiscal_years (club_id, starts_on, ends_on, currency, method)
       VALUES ($1, '2030-01-01', '2030-12-31', 'SEK', 'accrual')`,
      [se],
    );
    const account = await insert(
      "INSERT INTO accounting_accounts (club_id, number, name, kind) VALUES ($1, '1930', 'Bank', 'asset')",
      [se],
    );
    const night = new Date("2030-05-12T02:11:00Z");
    expect(await checkPeriodSums(t.db, night)).toEqual({ checked: 1, repaired: [] });
    const spoil = () =>
      admin(
        `INSERT INTO accounting_period_sums (club_id, fiscal_year_id, month, account_id, debit_minor)
         VALUES ($1, $2, '2030-03-01', $3, 5)`,
        [se, year, account],
      );
    await spoil();
    expect(await checkPeriodSums(t.db, night)).toEqual({
      checked: 1,
      repaired: [{ clubId: se, fiscalYearId: year }],
    });
    expect(await checkPeriodSums(t.db, night)).toMatchObject({ repaired: [] });
    await admin(
      "UPDATE accounting_fiscal_years SET status = 'adopted', closed_at = now() WHERE id = $1",
      [year],
    );
    await spoil();
    expect(await checkPeriodSums(t.db, night)).toEqual({ checked: 0, repaired: [] });
    expect((await checkPeriodSums(t.db, new Date("2030-06-01T02:11:00Z"))).repaired).toHaveLength(
      1,
    );
  });
});

describe("accounting:retention, budgets", () => {
  it("deletes budgets as long after their period as the club's books, with their papers", async () => {
    const no = await club("NO");
    const old = await budget(se, "2017-07-01", "2018-06-30");
    const kept = await budget(se, "2020-01-01", "2020-12-31");
    const norwegian = await budget(no, "2019-07-01", "2020-06-30");
    // Nobody deletes a kept version, not even retention before five years.
    await expect(admin("DELETE FROM budget_versions WHERE id = $1", [old.version])).rejects.toThrow(
      /is kept/,
    );
    const result = await runAccountingRetention(retention, new Date("2026-12-24T03:37:00Z"));
    expect(result).toMatchObject({ budgets: 2, documents: 2 });
    const left = (await admin<{ id: string }>("SELECT id FROM budgets")).map((r) => r.id);
    expect(left).toContain(kept.id);
    expect(left).not.toContain(old.id);
    expect(left).not.toContain(norwegian.id);
    const [document] = await admin<{ deleted: boolean }>(
      "SELECT deleted_at IS NOT NULL AS deleted FROM documents WHERE id = $1",
      [old.documentId],
    );
    expect(document!.deleted).toBe(true);
    const audited = await admin(
      "SELECT 1 FROM audit.events WHERE action = 'budget.purged' AND resource_id = $1",
      [old.id],
    );
    expect(audited).toHaveLength(1);
    expect(await runAccountingRetention(retention, new Date("2026-12-24T03:37:00Z"))).toMatchObject(
      { budgets: 0 },
    );
  });
});
