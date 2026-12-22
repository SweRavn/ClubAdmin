// SPDX-License-Identifier: AGPL-3.0-only
// The challenge on suspicious joining (S.1 part B, ADR 0018) in a real
// browser: the operator lists this machine's own networks, an invitation
// page then solves a puzzle before it answers, an invitation code is used
// through the enhanced form the same way, and a browser without JavaScript
// gets a link instead. The list is emptied again.
import { expect, type Page, test } from "@playwright/test";

import { loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const NETWORKS = ["127.0.0.0/8", "::1", "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16"];
const UNKNOWN_CODE = "ZZZZ-ZZZZ";

async function clear(page: Page) {
  await loginAs(page, PERSONAS.operator, { mfa: true, returnTo: "/ops/suspicious-networks" });
  await expect(page.getByTestId("suspicious-networks")).toBeVisible();
  const rows = page.getByTestId("suspicious-network");
  for (let left = await rows.count(); left > 0; left -= 1) {
    await rows.first().getByRole("button").click();
    await expect(rows).toHaveCount(left - 1);
  }
}

test("the operator lists networks", async ({ page }) => {
  await clear(page);
  const form = page.getByTestId("suspicious-network-add");
  for (const [i, network] of NETWORKS.entries()) {
    await form.locator("[name=network]").fill(network);
    await form.getByRole("button").click();
    await expect(page.getByTestId("suspicious-network")).toHaveCount(i + 1);
  }
});

test("an invitation page solves the challenge and then answers", async ({ page }) => {
  await page.goto(`/join?code=${UNKNOWN_CODE}`);
  await page.waitForURL(/proof=/);
  await expect(page.getByTestId("challenge-gate")).toHaveCount(0);
  // The proof works once: a reload asks for a tap, and then answers again.
  await page.reload();
  await page.getByTestId("challenge-gate").getByRole("button").click();
  await expect(page.getByTestId("challenge-gate")).toHaveCount(0);
});

test("a form solves the challenge and sends itself again", async ({ page }) => {
  // Jonas has no club: the start page has the field for a code.
  await loginAs(page, PERSONAS.jonas);
  await page.getByTestId("invitation-code").fill(UNKNOWN_CODE);
  const answers: number[] = [];
  page.on("response", (response) => {
    if (response.url().endsWith("/actions/accept-invitation")) answers.push(response.status());
  });
  await page.getByTestId("invitation-code").press("Enter");
  // Past the challenge: the invitation's own answer.
  await expect(page.getByTestId("onboarding").or(page.getByRole("alert")).first()).toBeVisible();
  await expect(page.getByRole("alert").first()).toContainText(/inbjudan|invitation/i);
  expect(answers).toHaveLength(2);
});

test("without JavaScript a link lets a few requests through", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  await page.goto(`/join?code=${UNKNOWN_CODE}`);
  await page.getByTestId("challenge-noscript").click();
  await expect(page.getByTestId("challenge-gate")).toHaveCount(0);
  await context.close();
});

test("the list is emptied", async ({ page }) => {
  await clear(page);
});
