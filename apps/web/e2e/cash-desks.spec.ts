// SPDX-License-Identifier: AGPL-3.0-only
// Team cash desks in the web app (P3.8) on the demo data: SVK F2017 has a
// desk kept by Sara with an opening balance, a cup's prize money, a cup
// fee with its receipt and a contribution "Cup i Göteborg". Sara, SVK's
// treasurer, creates a desk for Herr senior (second factor), reconciles it
// and moves money to it from the club; as F2017's keeper she records a
// cost with a receipt and asks the families for a contribution; Anna pays
// Elsa's share with the fake provider (no real money).
import { fileURLToPath } from "node:url";

import { expect, type Page, test } from "@playwright/test";

import { CLUBS, GROUPS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const RECEIPT = fileURLToPath(
  new URL("../../../docs/demodata/receipts/cup-fee.jpg", import.meta.url),
);
// Unique per run: the contribution Anna pays is found by its title.
const TITLE = `Matchställ ${Date.now().toString(36)}`;

/** A calendar date `days` from today (UTC), as YYYY-MM-DD. */
const dayFromToday = (days: number) =>
  new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

test("the treasurer creates a desk, reconciles it and moves money to it", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: `/clubs/${CLUBS.svk}/cash-desks`, mfa: true });
  const f2017 = page.getByTestId("cash-desk-row").filter({ hasText: "F2017" });
  // 500 kr of F2017's money went to Volleybollsektionen's desk (P3.20).
  await expect(f2017.getByTestId("cash-desk-balance")).toContainText("4 150,00");
  await expect(f2017.getByTestId("cash-desk-held")).toContainText("600,00");
  await expect(page.getByTestId("cash-desks-export")).toBeVisible();

  // A desk for Herr senior, held in the club's account, without an opening balance.
  await page.getByTestId("create-group").selectOption(GROUPS.svkHerr);
  await page.getByTestId("create-holding").selectOption("club_account");
  await page.getByTestId("create-submit").click();
  await page.waitForURL(new RegExp(`/groups/${GROUPS.svkHerr}/cash-desk\\?created=1$`));
  await expect(page.getByTestId("notice").first()).toBeVisible();
  await expect(page.getByTestId("cash-desk-balance")).toContainText("0,00");

  // Reconciled through yesterday against a statement of zero.
  await page.getByTestId("reconcile-date").fill(dayFromToday(-1));
  await page.getByTestId("reconcile-statement").fill("0");
  await page.getByTestId("reconcile-submit").click();
  await expect(page.getByTestId("cash-desk-reconciliation")).toHaveCount(1);
  await expect(page.getByTestId("cash-desk-reconciled")).toBeVisible();

  // 500 kr from the club to the new desk, today.
  await page.goto(`/clubs/${CLUBS.svk}/cash-desks`);
  await page.getByTestId("transfer-from").selectOption("club");
  const herr = page.getByTestId("cash-desk-row").filter({ hasNotText: "F2017" }).filter({
    hasText: /Herr/,
  });
  const herrId = await herr.getAttribute("data-desk-id");
  expect(herrId).toBeTruthy();
  await page.getByTestId("transfer-to").selectOption(herrId ?? "");
  await page.getByTestId("transfer-amount").fill("500");
  await page.getByTestId("transfer-text").fill("Startbidrag");
  await page.getByTestId("transfer-submit").click();
  await expect(page.getByTestId("notice").first()).toBeVisible();
  await expect(herr.getByTestId("cash-desk-balance")).toContainText("500,00");
});

test("the keeper records a cost with a receipt and asks for a contribution", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: `/groups/${GROUPS.svkF2017}/cash-desk` });
  await expect(page.getByTestId("cash-desk-balance")).toContainText("4 150,00");

  await page.getByTestId("entry-kind-cost").check();
  await page.getByTestId("entry-amount").fill("350");
  await page
    .getByTestId("entry-category")
    .selectOption({ label: await costCategory(page, "cost.material") });
  await page.getByTestId("entry-text").fill("Koner och västar");
  await page.getByTestId("project-choice").selectOption({ label: "Cup i Odense" });
  await page.getByTestId("entry-receipt").setInputFiles(RECEIPT);
  await page.getByTestId("entry-submit").click();
  await page.waitForURL(/[?&]saved=1/);
  const entry = page.getByTestId("cash-entry").filter({ hasText: "Koner och västar" });
  await expect(entry).toHaveAttribute("data-receipt", "attached");
  await expect(entry.getByTestId("cash-entry-amount")).toContainText("350,00");
  await expect(entry.getByTestId("cash-entry-project")).toContainText("Cup i Odense");
  await expect(page.getByTestId("cash-desk-balance")).toContainText("3 800,00");

  // "Be om lagbidrag": preview, then send.
  await page.getByTestId("cash-contribution-new").click();
  await page.getByTestId("contribution-title").fill(TITLE);
  await page.getByTestId("contribution-amount").fill("150");
  await page.getByTestId("contribution-due").fill(dayFromToday(14));
  await page.getByTestId("contribution-preview").click();
  await expect(
    page.getByTestId("contribution-recipient").filter({ hasText: PERSONAS.elsa.name }),
  ).toBeVisible();
  await page.getByTestId("contribution-confirm").click();
  await page.waitForURL(/\/cash-desk\/contributions\/[0-9a-f-]{36}\?created=1$/);
  await expect(
    page.getByTestId("contribution-share").filter({ hasText: PERSONAS.elsa.name }),
  ).toContainText("Obetald");
});

test("a parent pays the contribution", async ({ page }) => {
  await loginAs(page, PERSONAS.anna, { returnTo: "/me/payments" });
  const request = page
    .getByTestId("payments-open")
    .getByTestId("payment-request")
    .filter({ hasText: `Lagkassa F2017: ${TITLE}` });
  await expect(request).toContainText("150,00");
  await request.getByTestId("payment-request-pay").click();

  await page.waitForURL(/\/me\/payments\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`Lagkassa F2017: ${TITLE}`);
  await page.getByTestId("pay-submit").click();
  await expect(page.getByTestId("payment-state")).toHaveAttribute("data-status", "paid", {
    timeout: 20_000,
  });

  // The keeper sees the share paid.
  await loginAs(page, PERSONAS.sara, { returnTo: `/groups/${GROUPS.svkF2017}/cash-desk` });
  await page.getByTestId("cash-contribution").filter({ hasText: TITLE }).getByRole("link").click();
  await expect(
    page.getByTestId("contribution-share").filter({ hasText: PERSONAS.elsa.name }),
  ).toContainText("Betald");
});

/** The label of the category whose pack key is given (the option carries it). */
async function costCategory(page: Page, packKey: string): Promise<string> {
  const option = page.locator(`[data-testid="entry-category"] option[data-pack-key="${packKey}"]`);
  return (await option.textContent())?.trim() ?? "";
}

test("another leader reads the desk and a family sees the summary", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `/groups/${GROUPS.svkF2017}` });
  await page.getByTestId("group-cash-desk-link").click();
  await expect(page.getByTestId("cash-desk-balance")).toBeVisible();
  await expect(page.getByTestId("cash-entry").first()).toBeVisible();
  await expect(page.getByTestId("cash-entry-form")).toHaveCount(0);

  await loginAs(page, PERSONAS.maja, { returnTo: `/groups/${GROUPS.svkF2017}` });
  await expect(page.getByTestId("group-cash-desk-link")).toHaveCount(0);
  await expect(page.getByTestId("cash-desk-summary-balance")).toBeVisible();
});
