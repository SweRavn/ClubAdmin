// SPDX-License-Identifier: AGPL-3.0-only
// Payments in the web app (P3.6) on the demo data: Höstcupen costs 150 kr
// and SVK takes payments with the fake provider (no real money). Erik pays
// Maja's fee from "Mina betalningar"; the page follows the payment until it
// is paid and shows the receipt without reloading. As the cup's organiser
// he sees her place paid in the list. Sara (SVK's treasurer) finds the
// payment under the club's "Betalningar", sees its voucher and refunds part
// of it with a second factor.
import { expect, test } from "@playwright/test";

import { CLUBS, GROUPS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

test("a parent pays the cup's fee and gets a receipt", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: "/me/payments" });
  const open = page.getByTestId("payments-open");
  // Maja also has an open share of F2017's cash desk contribution (P3.8).
  const maja = open
    .getByTestId("payment-request")
    .filter({ hasText: PERSONAS.maja.name })
    .filter({ hasText: "Höstcupen i Strandviken" });
  await expect(maja).toContainText("150,00");
  await maja.getByTestId("payment-request-pay").click();

  await page.waitForURL(/\/me\/payments\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("pay-method-fake")).toBeChecked();
  // Swish is not set up in SVK (no certificate): only the fake provider.
  await expect(page.getByTestId("pay-method-swish")).toHaveCount(0);
  await page.getByTestId("pay-submit").click();

  // Pending first, then paid: the page asks the API and updates in place.
  await expect(page.getByTestId("payment-state")).toHaveAttribute("data-status", "paid", {
    timeout: 20_000,
  });
  const receipt = page.getByTestId("payment-receipt");
  await expect(receipt).toContainText("Kvitto nr");
  await expect(receipt).toContainText("Strandvikens Volleybollklubb");
  await expect(receipt.getByTestId("receipt-amount")).toContainText("150,00");
  await expect(receipt).toContainText("Momsfri");
  await expect(receipt).toContainText(PERSONAS.erik.name);
  await expect(page.getByTestId("pay-form")).toHaveCount(0);

  await page.goto("/me/payments");
  await expect(
    page
      .getByTestId("payments-paid")
      .getByTestId("payment-request")
      .filter({ hasText: PERSONAS.maja.name })
      .filter({ hasText: "Höstcupen i Strandviken" }),
  ).toContainText("Betald");
});

test("the organiser sees the place paid", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `/groups/${GROUPS.svkF2017}` });
  await page
    .getByTestId("group-events")
    .getByRole("link", { name: "Höstcupen i Strandviken" })
    .click();
  await expect(page.getByTestId("event-price")).toContainText("150,00");
  const mine = page.getByTestId("event-mine");
  await expect(mine.getByTestId("registration-fee-state")).toContainText("Betald");
  const row = page
    .getByTestId("registrations-table")
    .locator("tr", { hasText: PERSONAS.maja.name });
  await expect(row.getByTestId("registration-paid")).toHaveText("Betald");
  await expect(page.getByTestId("event-payment-counts")).toContainText("Betalt: 2");
});

test("the treasurer refunds part of the payment", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, {
    returnTo: `/clubs/${CLUBS.svk}/payments`,
    mfa: true,
  });
  const payment = page
    .getByTestId("club-payment")
    .filter({ hasText: PERSONAS.maja.name })
    .filter({ hasText: "Betald" });
  await expect(payment).toHaveCount(1);
  await payment.getByRole("link").first().click();

  await page.waitForURL(/\/payments\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("club-payment-status")).toContainText("Betald");
  await expect(page.getByTestId("club-payment-voucher")).toBeVisible();
  await page.getByTestId("refund-amount").fill("50");
  await page.getByTestId("refund-reason").fill("Maja kunde bara spela gruppspelet");
  await page.getByTestId("refund-submit").click();

  await expect(page.getByTestId("notice")).toBeVisible();
  const refund = page.getByTestId("club-payment-refund");
  await expect(refund).toHaveCount(1);
  await expect(refund).toContainText("50,00");
  await expect(refund).toContainText("Återbetald");
  await expect(page.getByTestId("refund-amount")).toHaveValue("100,00");
});
