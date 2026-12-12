// SPDX-License-Identifier: AGPL-3.0-only
// Automations in the web app (P3.18, ADR 0066) on the demo data: SVK runs
// the official welcome letter. Sara (SVK's club manager) changes its text,
// sees the preview, tests it and reads the letter in her own inbox; Johan
// adds a member and the letter goes out (the run log shows it). Sara then
// builds an automation of her own and sends it for review; the platform
// operator approves it and Sara installs it.
import { expect, test } from "@playwright/test";

import { CLUBS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const TEXT = `Hej och välkommen! Träningstiderna finns i kalendern (${Date.now()}).`;

test("the club manager edits, previews and tests the welcome letter", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: `/clubs/${CLUBS.svk}/automations` });
  const row = page.getByTestId("automation").filter({ hasText: "Välkommen" });
  await expect(row.getByTestId("automation-sentence")).toContainText("ny medlem");
  await expect(row.getByTestId("automation-toggle")).toHaveAttribute("aria-checked", "true");
  await row.getByTestId("automation-sentence").click();

  await page.waitForURL(/\/automations\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("automation-runs")).toBeVisible();
  await page.getByTestId("param-text-text-sv").fill(TEXT);
  await page.getByTestId("automation-save").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(page.getByTestId("automation-preview-sv")).toContainText(TEXT);
  await expect(page.getByTestId("automation-preview-sv")).toContainText("Välkommen till");

  await page.getByTestId("automation-test").click();
  await page.waitForURL(/tested=1/);
  await expect(page.getByTestId("notice")).toBeVisible();

  // The test letter came to Sara herself.
  await page.goto("/me/notifications");
  await page
    .getByTestId("notifications")
    .locator("li", { hasText: "Välkommen till" })
    .first()
    .getByRole("button")
    .click();
  await page.waitForURL(/\/me\/messages\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId("automation-message-title")).toContainText("Välkommen till");
  await expect(page.getByTestId("automation-message-body")).toContainText(TEXT);
  await expect(page.getByTestId("automation-message-document").first()).toBeVisible();
});

test("a new member gets the welcome letter", async ({ page }) => {
  await loginAs(page, PERSONAS.johan, { returnTo: `/clubs/${CLUBS.svk}/members/new` });
  await page.getByTestId("add-givenName").fill("Vilgot");
  await page.getByTestId("add-familyName").fill("Automatsson");
  await page.getByTestId("add-birthDate").fill("1990-03-02");
  await page.getByTestId("add-member-submit").click();
  await page.waitForURL(/added=1/);

  await loginAs(page, PERSONAS.sara, { returnTo: `/clubs/${CLUBS.svk}/automations` });
  await page
    .getByTestId("automation")
    .filter({ hasText: "Välkommen" })
    .getByTestId("automation-sentence")
    .click();
  await page.waitForURL(/\/automations\/[0-9a-f-]{36}$/);
  // The worker runs it within seconds.
  await expect(async () => {
    await page.reload();
    await expect(
      page.getByTestId("automation-run").filter({ hasText: "Vilgot Automatsson" }),
    ).toHaveAttribute("data-status", "done");
  }).toPass({ timeout: 30_000 });
});

test("the club manager builds an automation, the operator approves it", async ({ page }) => {
  const name = `Påminn om medlemskort ${Date.now()}`;
  await loginAs(page, PERSONAS.sara, { returnTo: `/clubs/${CLUBS.svk}/automations/applets/new` });
  await page.getByTestId("applet-name-sv").fill(name);
  await page.getByTestId("editor-trigger").selectOption("member.joined");
  const step = page.getByTestId("editor-step").first();
  await step.getByTestId("editor-step-action").selectOption("message");
  await page.getByTestId("step-0-title-sv").fill("Ditt medlemskort");
  await page.getByTestId("step-0-body-sv").fill("Hej {person_givenName}! Kortet finns i appen.");
  await page.getByTestId("applet-save").click();

  await page.waitForURL(/\/automations\/applets\/[0-9a-f-]{36}/);
  await expect(page.getByTestId("own-applet-status")).toBeVisible();
  await expect(page.getByTestId("manifest-step")).toHaveCount(1);
  const applet = page.url().match(/applets\/([0-9a-f-]{36})/)?.[1] ?? "";
  await page.getByTestId("applet-submit").click();
  await page.waitForURL(/submitted=1/);
  await expect(page.getByTestId("notice")).toBeVisible();

  await loginAs(page, PERSONAS.operator, { returnTo: "/ops/applet-reviews", mfa: true });
  await page
    .getByTestId("applet-review")
    .filter({ hasText: name })
    .getByRole("link")
    .first()
    .click();
  await page.waitForURL(new RegExp(`/ops/applet-reviews/${applet}`));
  await expect(page.getByTestId("manifest-view")).toContainText("Ditt medlemskort");
  await page.getByTestId("review-form").locator('input[value="approve"]').check();
  await page.getByTestId("review-submit").click();
  await expect(page.getByTestId("notice")).toBeVisible();

  await loginAs(page, PERSONAS.sara, {
    returnTo: `/clubs/${CLUBS.svk}/automations/catalogue/${applet}`,
  });
  await page.getByTestId("install-submit").click();
  await page.waitForURL(/\/automations\/[0-9a-f-]{36}/);
  await expect(page.getByTestId("automation-title")).toContainText(name);
});
