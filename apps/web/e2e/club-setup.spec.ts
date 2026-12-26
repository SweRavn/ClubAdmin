// SPDX-License-Identifier: AGPL-3.0-only
// A new club: several administrators in one field, the guide for new clubs
// (ADR 0087) with and without JavaScript, and an invitation in the club's
// language with English below for a browser that asks for English.
// Makes clubs of its own, and an invitation link of SVK's; runs last.

import { expect, type Page, test } from "@playwright/test";

import { CLUBS, loginAs, PERSONAS } from "./personas.ts";

const unique = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function createClub(page: Page, slug: string, administrators: string) {
  await page.goto("/clubs/new");
  const form = page.getByTestId("create-club-form");
  await form.locator('[name="name"]').fill(`Provföreningen ${slug}`);
  await form.locator('[name="slug"]').fill(slug);
  await form.getByTestId("administrator-emails").fill(administrators);
  await form.getByRole("button", { name: "Skapa föreningen" }).click();
}

test("creates a club with several administrators and goes through the guide", async ({ page }) => {
  // Every page here is compiled on its first visit: 40 s in CI, more on a slow runner.
  test.setTimeout(120_000);
  await loginAs(page, PERSONAS.erik, { mfa: true });
  const slug = `prov-${unique()}`;
  // What is not an address is named, and nothing typed is lost.
  await createClub(page, slug, "Ett Namn <ett@example.test>, inte-en-adress; TVA@example.test");
  await expect(page.getByTestId("emails-invalid")).toContainText("inte-en-adress");
  const form = page.getByTestId("create-club-form");
  await expect(form.locator('[name="slug"]')).toHaveValue(slug);
  await expect(form.getByTestId("administrator-emails")).toHaveValue(/TVA@example\.test/);
  await form
    .getByTestId("administrator-emails")
    .fill("Ett Namn <ett@example.test>, tva@example.test; TVA@example.test");
  await form.getByRole("button", { name: "Skapa föreningen" }).click();

  // The new club's guide.
  await page.waitForURL(/\/clubs\/[0-9a-f-]{36}\/setup\?created=1/);
  const club = new URL(page.url()).pathname.replace(/\/setup$/, "");
  await expect(page.getByTestId("setup-progress")).toHaveText("0 av 8 steg klara");
  await page.getByTestId("setup-continue").click();

  // 1: the language, with one tap.
  await expect(page.getByTestId("setup-position")).toHaveText("Steg 1 av 8");
  await expect(page.getByTestId("setup-locale-sv")).toHaveAttribute("aria-pressed", "true");
  // The page follows the club's language: Erik has not chosen one of his own.
  await page.getByTestId("setup-locale-nb").click();
  await expect(page.getByTestId("setup-locale-nb")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("setup-locale-sv").click();
  await expect(page.getByTestId("setup-locale-sv")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("setup-next").click();

  // 2: the sport.
  await page.waitForURL(/\/setup\/activity/);
  await page.getByTestId("setup-profile-volleyball").click();
  await expect(page.getByTestId("setup-profile-volleyball")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.getByTestId("setup-next").click();

  // 3: skipped.
  await page.waitForURL(/\/setup\/year/);
  await page.getByTestId("setup-skip").click();

  // 4: two groups, one after the other.
  await page.waitForURL(/\/setup\/groups/);
  const groups = page.getByTestId("setup-group-form");
  for (const [name, kind] of [
    ["Damlaget", "team"],
    ["Styrelsen", "board"],
  ] as const) {
    await groups.locator('[name="name"]').fill(name);
    await groups.locator('[name="kind"]').selectOption(kind);
    await page.getByTestId("setup-group-add").click();
    await expect(page.getByTestId("setup-group-list")).toContainText(name);
  }
  await page.getByTestId("setup-next").click();

  // 5: the documents need a role the founder does not have, and it says so.
  await page.waitForURL(/\/setup\/organisation/);
  await expect(page.getByTestId("setup-needs-permission")).toBeVisible();
  await page.goto(club);

  // Resumed from the club's page where it stopped: at the skipped step.
  await expect(page.getByTestId("club-setup-banner")).toContainText("3 av 8 steg klara");
  await page.getByTestId("club-setup-banner-open").click();
  await page.waitForURL(/\/setup$/);
  await expect(page.getByTestId("setup-done-groups")).toBeVisible();
  await page.getByTestId("setup-continue").click();
  await page.waitForURL(/\/setup\/year/);

  // The administrators named were invited, each once.
  await page.goto(`${club}/invitations`);
  await expect(page.getByText("ett@example.test", { exact: true })).toHaveCount(1);
  await expect(page.getByText("tva@example.test", { exact: true })).toHaveCount(1);

  // The last step finishes the guide; the club page stops asking.
  await page.goto(`${club}/setup/help`);
  await page.getByTestId("setup-next").click();
  await page.waitForURL(new RegExp(`${club}\\?setup=finished`));
  await expect(page.getByTestId("club-name")).toBeVisible();
  await expect(page.getByTestId("club-setup-banner")).toHaveCount(0);
});

test.describe("without JavaScript", () => {
  test.use({ javaScriptEnabled: false });

  test("the guide saves, goes on, and can be hidden", async ({ page }) => {
    await loginAs(page, PERSONAS.erik, { mfa: true });
    await createClub(page, `utan-${unique()}`, "");
    await page.waitForURL(/\/setup\?created=1/);
    const club = new URL(page.url()).pathname.replace(/\/setup$/, "");
    await page.getByTestId("setup-step-activity").click();
    const choir = page.getByTestId("setup-profile-choir");
    await choir.click();
    await expect(choir).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("setup-next").click();
    await expect(page.getByTestId("setup-year")).toBeVisible();
    await page.goto(club);
    await page.getByTestId("club-setup-hide").click();
    await page.waitForURL(/setup=dismissed/);
    await expect(page.getByTestId("club-setup-banner")).toHaveCount(0);
  });
});

test("an invitation is in the club's language, with English below", async ({ page, browser }) => {
  await loginAs(page, PERSONAS.anna, { mfa: true });
  await page.goto(`/clubs/${CLUBS.svk}/invitations`);
  await page.getByTestId("create-invitation").click();
  const link = (await page.getByTestId("invitation-value").textContent())?.trim() ?? "";

  const context = await browser.newContext({ ignoreHTTPSErrors: true, locale: "en-GB" });
  const visitor = await context.newPage();
  await visitor.goto(new URL(link).pathname);
  await expect(visitor.locator("html")).toHaveAttribute("lang", "sv");
  const own = visitor.getByTestId("in-club-language");
  const english = visitor.getByTestId("in-english");
  await expect(own).toHaveAttribute("lang", "sv");
  await expect(own).toContainText("Du har bjudits in");
  await expect(english).toHaveAttribute("lang", "en");
  await expect(english).toContainText("You have been invited");
  // The login goes on in the same language.
  await visitor.getByTestId("login-to-accept").click();
  await visitor.waitForURL(/\/login\?/);
  await expect(visitor.locator("html")).toHaveAttribute("lang", "sv");
  await context.close();
});
