// SPDX-License-Identifier: AGPL-3.0-only
// Paying claims and buying out duties (P3.9, ADR 0048, 0050, 0065) on the
// demo data: Erik claims what he bought for F2017 and Höstcupen with a
// receipt, Sara (SVK's treasurer) approves it on the team's cash desk, pays
// it in a batch with a payment file and finds it in the project's income
// statement; Peter pays Anna's claim in IK Norrbacka by
// hand; Anna's account is only shown masked; Anna buys out Elsa's second
// shift; Mikael's credit is used by the next invoices.
import { join } from "node:path";

import { expect, test } from "@playwright/test";

import { CLUBS, GROUPS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const RECEIPT = join(import.meta.dirname, "../../../docs/demodata/receipts/balls.jpg");
const WHAT = "Koner till träningen";

test("a claimant files a purchase claim with a receipt", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `/me/expenses?clubId=${CLUBS.svk}` });
  // The answer in place is the hydrated page's.
  await page.waitForLoadState("networkidle");
  const form = page.getByTestId("purchase-form");
  await form.getByTestId("purchase-group").selectOption(GROUPS.svkF2017);
  await form.getByTestId("purchase-what-0").fill(WHAT);
  await form.getByTestId("purchase-amount-0").fill("245,50");
  // Without a receipt or an explanation nothing is sent, and nothing typed is lost.
  await form.getByTestId("purchase-submit").click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("kvitto");
  await expect(form.getByTestId("purchase-what-0")).toHaveValue(WHAT);

  // The club's active projects by name; nothing about cost centres.
  await form.getByTestId("project-choice").selectOption({ label: "Höstcupen" });
  await expect(page.getByRole("main")).not.toContainText(/kostnadsställe/i);
  await form.getByTestId("purchase-receipt").setInputFiles(RECEIPT);
  await form.getByTestId("purchase-submit").click();
  await expect(page.getByTestId("notice")).toContainText("skickat för attest");
  const claim = page.getByTestId("my-claim").filter({ hasText: WHAT });
  await expect(claim).toContainText("Inskickat");
  await expect(claim).toContainText("245,50");
  await expect(claim).toContainText("Höstcupen");
  await expect(form.getByTestId("purchase-what-0")).toHaveValue("");
});

test("nobody decides their own claim; the treasurer approves it on the cash desk", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.sara, { returnTo: `/clubs/${CLUBS.svk}/expenses`, mfa: true });
  const claim = page.getByTestId("queue-claim").filter({ hasText: WHAT });
  await expect(claim).toContainText(PERSONAS.erik.name);
  // The project can be changed until the claim is booked, and the list be the project's.
  await claim.getByTestId("claim-booking").locator("summary").click();
  await claim.getByTestId("booking-project").selectOption({ label: "Cup i Odense" });
  await claim.getByTestId("booking-save").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(claim.getByTestId("claim-booked-on")).toContainText("Cup i Odense");
  // Saved, the section is folded up again.
  await expect(claim.getByTestId("booking-project")).toBeHidden();
  await claim.getByTestId("claim-booking").locator("summary").click();
  await claim.getByTestId("booking-project").selectOption({ label: "Höstcupen" });
  await claim.getByTestId("booking-save").click();
  await expect(claim.getByTestId("claim-booked-on")).toContainText("Höstcupen");
  const filter = page.getByTestId("claims-project");
  await filter.getByRole("combobox").selectOption({ label: "Höstcupen" });
  await filter.getByRole("button").click();
  await page.waitForURL(/projectId=/);
  await expect(page.getByTestId("queue-claim")).toHaveCount(1);
  await page.waitForLoadState("networkidle");
  await expect(claim.getByTestId("claim-charge-desk")).toBeVisible();
  await claim.getByTestId("claim-charge-desk").check();
  await claim.getByTestId("claim-approve").click();
  await expect(page.getByTestId("notice")).toBeVisible();

  // Her own claim: no buttons, and why.
  await page.goto(`/me/expenses?clubId=${CLUBS.svk}`);
  await page.getByTestId("purchase-group").selectOption("");
  await page.getByTestId("purchase-what-0").fill("Frimärken");
  await page.getByTestId("purchase-amount-0").fill("90");
  await page.getByTestId("purchase-explanation").fill("Automaten gav inget kvitto.");
  await page.getByTestId("purchase-submit").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await page.goto(`/clubs/${CLUBS.svk}/expenses`);
  const own = page.getByTestId("queue-claim").filter({ hasText: "Frimärken" });
  await expect(own.getByTestId("claim-own")).toContainText("Någon annan måste attestera");
  await expect(own.getByTestId("claim-approve")).toHaveCount(0);
});

test("the treasurer pays a batch with a payment file", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: `/clubs/${CLUBS.svk}/payouts`, mfa: true });
  // The demo's UB-1 waits for the bank.
  await expect(page.getByTestId("payout-batch").filter({ hasText: "UB-1" })).toContainText(
    "Väntar på banken",
  );
  await page.getByTestId("payout-new").click();
  await expect(page.getByTestId("payout-try-first")).toContainText("liten fil");
  const payment = page.getByTestId("payout-payment").filter({ hasText: PERSONAS.erik.name });
  await expect(payment).toContainText("245,50");
  await expect(payment).toContainText("0038");
  await page.getByTestId("payout-create").click();

  await page.waitForURL(/\/payouts\/[0-9a-f-]{36}\?created=1$/);
  await expect(page.getByTestId("payout-item")).toContainText(PERSONAS.erik.name);
  const download = page.waitForEvent("download");
  await page.getByTestId("payout-file").click();
  expect((await download).suggestedFilename()).toMatch(/^UB-\d+\.xml$/);
  await page.reload();
  await expect(page.getByTestId("payout-batch-page")).toHaveAttribute("data-status", "sent");
  await page.getByTestId("payout-mark-paid").click();
  await expect(page.getByTestId("payout-batch-page")).toHaveAttribute("data-status", "paid");
  await expect(page.getByTestId("payout-voucher")).toBeVisible();

  // The team's cash desk bore it, and the claimant sees it paid.
  await page.goto(`/groups/${GROUPS.svkF2017}/cash-desk`);
  const entry = page.getByTestId("cash-entry").filter({ hasText: "245,50" });
  await expect(entry).toHaveCount(1);
  await expect(entry.getByTestId("cash-entry-project")).toContainText("Höstcupen");
  // The project's income statement has it, on the team's cost centre.
  await page.goto(`/clubs/${CLUBS.svk}/accounting/objects`);
  await page
    .getByTestId("projects")
    .getByTestId("accounting-object")
    .filter({ hasText: "Höstcupen" })
    .getByTestId("object-report")
    .click();
  await expect(page.getByTestId("report-project")).toContainText("Höstcupen");
  await expect(page.getByRole("row").filter({ hasText: "245,50" }).first()).toBeVisible();
  await page.context().clearCookies();
  await loginAs(page, PERSONAS.erik, { returnTo: "/me/expenses" });
  await expect(page.getByTestId("my-claim").filter({ hasText: WHAT })).toContainText("Utbetalt");
});

test("a claimant's account is masked; another treasurer pays by hand from the list", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.anna, {
    returnTo: `/me/expenses?clubId=${CLUBS.ikn}`,
    mfa: true,
  });
  await expect(page.getByTestId("payout-account-current")).toContainText("0048");
  await expect(page.locator("body")).not.toContainText("1200048");
  await page.getByTestId("payout-account-change").click();
  await page.getByTestId("payout-account-number").fill("9150-3400036");
  await page.getByTestId("payout-account-holder").fill(PERSONAS.anna.name);
  await page.getByTestId("payout-account-save").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(page.getByTestId("payout-account-current")).toContainText("0036");

  await page.context().clearCookies();
  await loginAs(page, PERSONAS.peter, {
    returnTo: `/clubs/${CLUBS.ikn}/payouts/new?method=manual`,
    mfa: true,
  });
  const payment = page.getByTestId("payout-payment").filter({ hasText: PERSONAS.anna.name });
  // She changed the account after the claim was approved.
  await expect(payment.locator('[data-note="account_changed"]')).toBeVisible();
  await page.getByTestId("payout-create").click();
  await page.waitForURL(/\/payouts\/[0-9a-f-]{36}\?created=1$/);
  const batch = page.url().split("?")[0]!;
  await page.getByTestId("payout-list").click();
  await expect(page.getByTestId("payout-list-number")).toHaveText("9150-3400036");
  await page.goto(batch);
  await page.getByTestId("payout-mark-paid").click();
  await expect(page.getByTestId("payout-batch-page")).toHaveAttribute("data-status", "paid");
});

test("a parent buys out a shift", async ({ page }) => {
  await loginAs(page, PERSONAS.anna, { returnTo: `/me/tasks?clubId=${CLUBS.svk}` });
  const elsa = page.getByTestId("duty-quota-row").filter({ hasText: PERSONAS.elsa.name });
  await expect(elsa).toContainText("1 friköpt");
  await elsa.getByTestId("duty-buyout-show").click();
  await expect(elsa.getByTestId("duty-buyout-choice")).toContainText("250,00");
  await elsa.getByTestId("duty-buyout-submit").click();

  await page.waitForURL(/\/me\/payments\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("payment-amount")).toContainText("250,00");
  await page.getByTestId("pay-submit").click();
  await expect(page.getByTestId("payment-state")).toHaveAttribute("data-status", "paid", {
    timeout: 20_000,
  });
  await page.goto(`/me/tasks?clubId=${CLUBS.svk}`);
  await expect(elsa).toContainText("2 friköpta");
  await expect(elsa.getByTestId("duty-buyout-show")).toHaveCount(0);
});

test("the team's leader sees who bought out, and undoes an unpaid one", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `/groups/${GROUPS.svkF2017}/duties` });
  await expect(page.getByTestId("duty-buyout-price")).toHaveValue("250");
  const open = page
    .getByTestId("group-buyout")
    .filter({ hasText: PERSONAS.maja.name })
    .and(page.locator('[data-status="open"]'));
  await open.getByTestId("group-buyout-cancel").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(open).toHaveCount(0);
  await page.getByTestId("duty-buyout-by-hand").locator("summary").click();
  await page.getByTestId("buyout-mark-player").selectOption(PERSONAS.maja.id);
  await page.getByTestId("buyout-mark-submit").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(
    page
      .getByTestId("group-buyout")
      .filter({ hasText: PERSONAS.maja.name })
      .and(page.locator('[data-status="paid"]')),
  ).toContainText("fört in för hand");
});

test("a credit is taken off the next invoice", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: `/clubs/${CLUBS.svk}/fees/credits`, mfa: true });
  const credit = page.getByTestId("fee-credit").filter({ hasText: PERSONAS.mikael.name });
  await expect(credit.getByTestId("fee-credit-left")).toContainText("50,00");

  await page.getByTestId("fees-tab-plans").click();
  await page.getByTestId("fee-plan-name").fill("Stödkort");
  await page.getByTestId("fee-plan-kind").selectOption("other");
  await page.getByTestId("fee-plan-amount").fill("120");
  await page.getByTestId("fee-plan-type-supporting").check();
  await page.getByTestId("fee-plan-submit").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await page.getByTestId("fees-tab-runs").click();
  await page.getByTestId("fee-run-name").fill("Stödkort");
  await page.locator('[data-testid="fee-run-plan"][data-plan-name="Stödkort"]').check();
  await page.getByTestId("fee-run-start").click();
  // The worker works the invoices out, and then sends them (P3.10).
  const run = page.getByTestId("fee-run-page");
  await expect(run).toHaveAttribute("data-status", "previewed", { timeout: 30_000 });
  await expect(page.getByTestId("fee-run-credit")).toContainText("50,00");
  await page.getByTestId("fee-run-send").click();
  await expect(run).toHaveAttribute("data-status", "confirmed", { timeout: 30_000 });

  await page.goto(`/clubs/${CLUBS.svk}/fees/credits`);
  await expect(
    page.getByTestId("fee-credit").filter({ hasText: PERSONAS.mikael.name }),
  ).toHaveCount(0);
});
