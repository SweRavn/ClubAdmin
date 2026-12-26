// SPDX-License-Identifier: AGPL-3.0-only
// Bookkeeping in the web app (P3.5): Sara (SVK's treasurer) registers a
// voucher, attaches a receipt and posts it, reads the trial balance and
// downloads it as CSV and the year as a SIE file. Mikael (SVK's auditor)
// finds last year's reopening under "Väntar på min signatur" and signs it,
// which reopens the year (Sara and Anna signed in the seed). Sara closes the
// year again, records the annual meeting's adoption, and asks to reopen it
// once more; Anna and Mikael sign and the year opens. Kari sees FIL's books
// in NOK. Sara adds an account, a cost centre and a project, books a cost with
// all three and sees it in the report on the project; Kari makes cost centres
// for FIL's groups with one tap; Mikael reads the lists without forms. Karin,
// who runs a club without books, reads how to get them.
import { expect, type Page, test } from "@playwright/test";

import { CLUBS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const books = `/clubs/${CLUBS.svk}/accounting`;

/** The year page of SVK's previous fiscal year (adopted in the seed). */
async function lastYearPage(page: Page): Promise<string> {
  await page.goto(books);
  const years = page.getByTestId("fiscal-year");
  await expect(years).toHaveCount(2);
  const href = await years.nth(1).getByRole("link").first().getAttribute("href");
  expect(href).toMatch(/\/accounting\/years\//);
  return href!;
}

test("Sara registers a voucher, attaches the receipt and posts it", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: `${books}/vouchers`, mfa: true });
  await expect(page.getByTestId("voucher-row").first()).toBeVisible();
  await page.getByTestId("new-voucher").click();
  await page.waitForURL(/\/vouchers\/new/);

  await page.getByTestId("voucher-text").fill("Domarkostnader seriematch");
  const lines = page.getByTestId("voucher-lines-row");
  await lines
    .nth(0)
    .getByTestId("line-account")
    .selectOption({ label: "1930 Bankkonto för den löpande verksamheten" });
  await lines.nth(0).getByTestId("line-credit").fill("850");
  await lines.nth(1).getByTestId("line-account").selectOption({ index: 0 });
  const expense = await lines
    .nth(1)
    .getByTestId("line-account")
    .locator("option", { hasText: /^4\d{3} / })
    .first()
    .getAttribute("value");
  await lines.nth(1).getByTestId("line-account").selectOption(expense);
  await lines.nth(1).getByTestId("line-debit").fill("850,00");
  await page.getByTestId("voucher-save").click();

  await page.waitForURL(/\/vouchers\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("voucher-status")).toHaveText("Utkast");
  await expect(page.getByTestId("voucher-total")).toContainText("850,00");

  await page.getByTestId("receipt-file").setInputFiles({
    name: "kvitto-domare.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n% kvitto\n%%EOF\n"),
  });
  await page.getByTestId("receipt-upload").click();
  await expect(page.getByTestId("notice")).toHaveText("Underlaget är bifogat.");
  await expect(page.getByTestId("voucher-receipts")).toContainText("kvitto-domare");

  await page.getByTestId("voucher-post").click();
  await expect(page.getByTestId("notice")).toHaveText("Verifikationen är bokförd.");
  await expect(page.getByTestId("voucher-status")).toHaveText("Bokförd");
});

test("Sara reads the trial balance and downloads it and the SIE file", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: `${books}/reports`, mfa: true });
  await expect(page.getByTestId("trial-balance")).toContainText("1930");

  await page.getByTestId("report-select").selectOption("income-statement");
  await page.getByTestId("report-show").click();
  await expect(page.getByTestId("report-result")).toBeVisible();

  const csv = page.waitForEvent("download");
  await page.getByTestId("report-csv").click();
  expect((await csv).suggestedFilename()).toMatch(/\.csv$/);

  await page.goto(books);
  await page.getByTestId("fiscal-year").first().getByRole("link").first().click();
  const sie = page.waitForEvent("download");
  await page.getByTestId("sie-export").click();
  expect((await sie).suggestedFilename()).toMatch(/\.se$/);
});

test("Mikael signs last year's reopening from Väntar på min signatur", async ({ page }) => {
  await loginAs(page, PERSONAS.mikael, { returnTo: "/me/documents", mfa: true });
  const waiting = page.getByTestId("waiting-reopenings");
  await expect(waiting).toContainText("Strandvikens Volleybollklubb");
  await waiting.getByRole("link").first().click();
  await page.waitForURL(/\/accounting\/years\//);

  const request = page.getByTestId("reopening").first();
  await expect(request.getByTestId("reopening-progress")).toContainText("2 av 3");
  await page.getByTestId("reopening-approve").click();
  await expect(page.getByTestId("notice").first()).toHaveText("Din signatur är registrerad.");
  await expect(page.getByTestId("reopening-status").first()).toHaveText("Öppnat igen");
  await expect(page.getByTestId("year-status")).toHaveText("Öppet");
});

test("Sara closes last year again and records the annual meeting's adoption", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: books, mfa: true });
  await page.goto(await lastYearPage(page));
  await page.getByTestId("year-close").click();
  await expect(page.getByTestId("notice")).toHaveText("Bokslutet är gjort.");
  await expect(page.getByTestId("year-status")).toHaveText("Bokslut gjort");

  const form = page.getByTestId("year-adopt-form");
  const lastDay = await form.locator('input[name="adoptedOn"]').getAttribute("min");
  const adoptedOn = new Date(Date.parse(`${lastDay}T12:00:00Z`) + 70 * 86_400_000);
  await form.locator('input[name="adoptedOn"]').fill(adoptedOn.toISOString().slice(0, 10));
  await form.locator('select[name="discharge"]').selectOption("granted");
  await page.getByTestId("year-adopt").click();
  await expect(page.getByTestId("notice")).toHaveText(
    "Fastställelsen är registrerad och året är låst.",
  );
  await expect(page.getByTestId("year-status")).toHaveText("Fastställt");
  await expect(page.getByTestId("adoption")).toHaveCount(2);
});

test("a reopening signed by Anna and Mikael opens the adopted year", async ({ browser }) => {
  const sara = await browser.newPage();
  await loginAs(sara, PERSONAS.sara, { returnTo: books, mfa: true });
  const yearPage = await lastYearPage(sara);
  await sara.goto(yearPage);
  await sara.getByTestId("reopening-reason").fill("Hallhyran är bokförd på fel konto hela året.");
  const signers = sara.getByTestId("reopening-request-form");
  await signers.getByText(PERSONAS.anna.name).click();
  await signers.getByText(PERSONAS.mikael.name).click();
  await sara.getByTestId("reopening-request").click();
  await expect(sara.getByTestId("notice")).toHaveText(
    "Återöppningen är begärd; signerarna har fått besked.",
  );
  await expect(sara.getByTestId("reopening-status").first()).toHaveText("Väntar på signaturer");
  await sara.close();

  for (const persona of [PERSONAS.anna, PERSONAS.mikael]) {
    const page = await browser.newPage();
    await loginAs(page, persona, { returnTo: yearPage, mfa: true });
    await page.getByTestId("reopening-approve").click();
    await expect(page.getByTestId("notice").first()).toHaveText("Din signatur är registrerad.");
    await page.close();
  }

  const check = await browser.newPage();
  await loginAs(check, PERSONAS.sara, { returnTo: yearPage });
  await expect(check.getByTestId("reopening-status").first()).toHaveText("Öppnat igen");
  await expect(check.getByTestId("year-status")).toHaveText("Öppet");
  await check.close();
});

test("Kari sees FIL's books in NOK", async ({ page }) => {
  await loginAs(page, PERSONAS.kari, { returnTo: `/clubs/${CLUBS.fil}/accounting/vouchers` });
  await expect(page.getByTestId("voucher-row").first()).toContainText("kr");
});

/** Nothing on the page is wider than a small phone. */
async function expectFits(page: Page) {
  const width = page.viewportSize()!.width;
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
    width,
  );
}

test("Sara books a cost on an account, a cost centre and a project of her own", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.sara, { returnTo: `${books}/accounts`, mfa: true });

  // The chart: a new account, its type from its number.
  await page.getByTestId("add-account").locator("summary").click();
  const add = page.getByTestId("add-account-form");
  await add.locator('input[name="number"]').fill("4145");
  await add.locator('input[name="name"]').fill("Domarkurser");
  await page.getByTestId("add-account-submit").click();
  await expect(page.getByTestId("notice")).toHaveText("Kontot är tillagt.");
  const account = page.locator('[data-testid="account"][data-number="4145"]');
  await expect(account).toContainText("Kostnad");
  await page.getByTestId("account-search").fill("domarkurs");
  await page.getByTestId("account-search").press("Enter");
  await expect(page.getByTestId("account")).toHaveCount(1);

  // One tap makes it inactive, one more active again; it can be renamed.
  await account.getByTestId("account-toggle").click();
  await expect(account).toHaveAttribute("data-active", "false");
  await account.getByTestId("account-toggle").click();
  await expect(account).toHaveAttribute("data-active", "true");
  await account.getByTestId("account-edit").click();
  await account.locator('input[name="name"]').fill("Domarkurser och licenser");
  await account.getByTestId("account-save").click();
  await expect(page.getByTestId("notice")).toHaveText("Kontot är sparat.");
  await expect(account.getByTestId("account-delete")).toBeVisible();

  // An account the system posts to: what for, renamed only.
  await page.goto(`${books}/accounts?q=3010`);
  const fees = page.locator('[data-testid="account"][data-number="3010"]');
  await expect(fees.getByTestId("account-roles")).toContainText("medlemsavgifter");
  await expect(fees.getByTestId("account-toggle")).toHaveCount(0);
  await fees.getByTestId("account-edit").click();
  await expect(fees.getByTestId("account-save")).toBeVisible();
  await expect(fees.getByTestId("account-delete")).toHaveCount(0);

  // A cost centre of the club's own and a project.
  await page.goto(`${books}/objects`);
  await page.getByTestId("add-cost-centre").locator("summary").click();
  const centre = page.getByTestId("add-cost-centre-form");
  await centre.locator('input[name="name"]').fill("Kansliet");
  await centre.getByRole("button").click();
  await expect(page.getByTestId("notice")).toHaveText("Kostnadsstället är tillagt.");
  await expect(page.getByTestId("cost-centres")).toContainText("KANSLIET Kansliet");
  // The teams' hang under their sections'.
  await expect(
    page.getByTestId("cost-centres").getByTestId("accounting-object").filter({ hasText: "F2017" }),
  ).toHaveAttribute("data-level", "2");
  await page.getByTestId("add-project").locator("summary").click();
  const project = page.getByTestId("add-project-form");
  await project.locator('input[name="name"]').fill("Domarhelgen");
  await project.locator('input[name="code"]').fill("DOMAR");
  await project.getByRole("button").click();
  await expect(page.getByTestId("notice")).toHaveText("Projektet är tillagt.");

  // On a phone: the line takes the account, the cost centre and the project.
  await page.setViewportSize({ width: 360, height: 740 });
  await expectFits(page);
  await page.goto(`${books}/vouchers/new`);
  await expectFits(page);
  await page.getByTestId("voucher-text").fill("Domarkurs för F2017");
  const cost = page.getByTestId("voucher-lines-row").nth(0);
  await cost.getByTestId("line-account").selectOption({ label: "4145 Domarkurser och licenser" });
  await cost.getByTestId("line-debit").fill("1200");
  await cost.getByTestId("line-cost-centre").selectOption({ label: "KANSLIET Kansliet" });
  await cost.getByTestId("line-project").selectOption({ label: "DOMAR Domarhelgen" });
  expect((await cost.getByTestId("line-project").boundingBox())!.width).toBeGreaterThan(200);
  const bank = page.getByTestId("voucher-lines-row").nth(1);
  await bank
    .getByTestId("line-account")
    .selectOption({ label: "1930 Bankkonto för den löpande verksamheten" });
  await bank.getByTestId("line-credit").fill("1200");
  await page.getByTestId("voucher-save").click();
  await page.waitForURL(/\/vouchers\/[0-9a-f-]{36}$/);
  await page.getByTestId("voucher-post").click();
  await expect(page.getByTestId("voucher-status")).toHaveText("Bokförd");
  await expectFits(page);

  // The posted voucher says what the line is for, and leads to the project's report.
  const objects = page.getByTestId("line-object");
  await expect(objects).toHaveCount(2);
  await objects.filter({ hasText: "Projekt: DOMAR Domarhelgen" }).getByRole("link").click();
  await expect(page.getByTestId("report-project")).toHaveText("Projekt: DOMAR Domarhelgen");
  await expect(page.getByTestId("report-result")).toContainText("1 200,00");
  await page.getByRole("link", { name: "4145 Domarkurser och licenser" }).click();
  await expect(page.getByTestId("ledger")).toContainText("Domarkurs för F2017");
  await expect(page.getByTestId("report-project")).toBeVisible();

  // Used now: it stays.
  await page.goto(`${books}/accounts?q=4145`);
  await account.getByTestId("account-edit").click();
  await expect(account.getByTestId("account-save")).toBeVisible();
  await expect(account.getByTestId("account-delete")).toHaveCount(0);
});

test("Kari makes cost centres for FIL's groups with one tap", async ({ page }) => {
  const fil = `/clubs/${CLUBS.fil}/accounting`;
  await loginAs(page, PERSONAS.kari, { returnTo: `${fil}/objects` });
  const missing = page.getByTestId("group-cost-centres");
  const centres = page.getByTestId("cost-centres").getByTestId("accounting-object");
  const before = await centres.count();
  const groups = await missing.getByRole("checkbox").count();
  expect(groups).toBeGreaterThan(0);
  await missing.getByTestId("group-cost-centres-submit").click();
  await expect(missing).toHaveCount(0);
  await expect(centres).toHaveCount(before + groups);
});

test("Mikael, who only reads the books, sees the lists without forms", async ({ page }) => {
  await loginAs(page, PERSONAS.mikael, { returnTo: `${books}/accounts` });
  await expect(page.getByTestId("account").first()).toBeVisible();
  for (const id of ["add-account", "account-edit", "account-toggle"]) {
    await expect(page.getByTestId(id)).toHaveCount(0);
  }
  await page.goto(`${books}/objects`);
  await expect(page.getByTestId("projects")).toContainText("Höstcupen");
  await expect(page.getByTestId("object-report").first()).toBeVisible();
  for (const id of ["add-project", "add-cost-centre", "object-edit", "object-toggle"]) {
    await expect(page.getByTestId(id)).toHaveCount(0);
  }
});

test("a club manager reads what bookkeeping is and who turns it on", async ({ page }) => {
  await loginAs(page, PERSONAS.karin, { returnTo: `/clubs/${CLUBS.ikn}/administration` });
  const entry = page.locator("li", { has: page.getByTestId("administration-link-accounting") });
  // She reads the books, and does not keep them.
  await expect(entry).toHaveAttribute("data-kind", "view");
  await page.getByTestId("administration-link-accounting").click();
  const off = page.getByTestId("accounting-off");
  await expect(off).toContainText("Bokföringen är inte påslagen");
  await expect(off).toContainText("”Bokföra”");
  await expect(page.getByTestId("accounting-roles")).toContainText("Kassör");
  await expect(page.getByTestId("accounting-enable-form")).toHaveCount(0);
  await page.getByTestId("accounting-give-role").click();
  await expect(page.getByTestId("role-matrix")).toBeVisible();
});
