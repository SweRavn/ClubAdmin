// SPDX-License-Identifier: AGPL-3.0-only
// Automations in the web app (P3.18, ADR 0066) on the demo data: SVK runs
// the official welcome letter. Sara (SVK's club manager) changes its text,
// sees the preview, tests it and reads the letter in her own inbox; Johan
// adds a member and the letter goes out (the run log shows it). Sara then
// builds an automation of her own and sends it for review; the platform
// operator approves it and Sara installs it. She takes an applet out as a
// file and reads it in again: it waits until she has approved it. Erik adds
// a welcome for his team alone (P3.10), which Sara sees.
import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";

import { CLUBS, GROUPS, loginAs, PERSONAS } from "./personas.ts";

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
  const letter = page
    .getByTestId("notifications")
    .locator("li", { hasText: "Välkommen till" })
    .first();
  // The worker sends it within seconds.
  await expect(async () => {
    await page.goto("/me/notifications");
    await expect(letter).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
  await letter.getByRole("button").click();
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

test("an applet from a file waits until someone has read it", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: `/clubs/${CLUBS.svk}/automations/applets` });
  await page.getByTestId("own-applet").getByRole("link").first().click();
  await page.waitForURL(/\/applets\/[0-9a-f-]{36}/);
  const download = page.waitForEvent("download");
  await page.getByTestId("applet-download").click();
  const text = await readFile(await (await download).path(), "utf8");
  const manifest = JSON.parse(text) as { name: Record<string, string> };
  const name = `Inläst ${Date.now()}`;

  const upload = async (body: string) => {
    await page.goto(`/clubs/${CLUBS.svk}/automations/applets`);
    await page.getByTestId("applet-file").setInputFiles({
      name: "applet.json",
      mimeType: "application/json",
      buffer: Buffer.from(body),
    });
    await page.getByTestId("applet-import").click();
  };
  await upload('{"schemaVersion":1,"steps":[{"action":"run_script"}]}');
  await expect(page.getByTestId("form-error")).toBeVisible();

  await upload(JSON.stringify({ ...manifest, name: { sv: name } }));
  await page.waitForURL(/\/applets\/[0-9a-f-]{36}\?imported=1/);
  await expect(page.getByTestId("applet-review")).toBeVisible();
  await expect(page.getByTestId("own-applet-install")).toHaveCount(0);
  await expect(page.getByTestId("applet-submit")).toHaveCount(0);
  await expect(page.getByTestId("manifest-view")).toBeVisible();
  await page.getByTestId("applet-approve").click();
  await expect(page.getByTestId("own-applet-install")).toBeVisible();
  await expect(page.getByTestId("applet-review")).toHaveCount(0);
});

test("a coach adds a welcome for the team, and the club sees it", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `/groups/${GROUPS.svkF2017}/settings` });
  await page.getByTestId("group-row-automations").click();
  await page
    .locator('[data-testid="group-applet"][data-applet-key="laganda.welcome-group"]')
    .getByRole("link")
    .click();
  await expect(page.getByTestId("manifest-view")).toBeVisible();
  await page.getByTestId("install-submit").click();
  await page.waitForURL(/\/groups\/[0-9a-f-]{36}\/automations\/[0-9a-f-]{36}/);
  await expect(page.getByTestId("automation-toggle")).toHaveAttribute("aria-checked", "true");

  await loginAs(page, PERSONAS.sara, { returnTo: `/clubs/${CLUBS.svk}/automations` });
  const forTeam = page
    .getByTestId("automation")
    .filter({ has: page.getByTestId("automation-group") });
  await expect(forTeam.first()).toContainText("F2017");

  // Elsa's mother sees in her settings what the team sends by itself.
  await loginAs(page, PERSONAS.anna, { returnTo: "/me/notifications/settings" });
  await expect(page.getByTestId("from-clubs")).toContainText("F2017");
});
