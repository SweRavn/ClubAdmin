// SPDX-License-Identifier: AGPL-3.0-only
// The bottom of every page, "Om" and what belongs there: the operators set
// who runs the installation and visitors see it; About works without a
// login; one page for privacy and protection; and changing one's own name.
// What is changed is put back at the end.

import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

import { loginAs, PERSONAS } from "./personas.ts";

const serious = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations.filter(
    (v) => v.impact === "serious" || v.impact === "critical",
  );

test("About, without a login: version, source, licences and the manifesto", async ({ page }) => {
  await page.goto("/login");
  const footer = page.locator("footer");
  await expect(footer.getByTestId("footer-logo")).toHaveText("Laganda");
  await expect(footer.getByTestId("philosophy")).toHaveText(
    "Laganda: säkert, demokratiskt och transparent föreningsliv för alla.",
  );
  await expect(footer.getByTestId("source-link")).toHaveAttribute("href", /^https:/);
  await expect(footer.getByTestId("version")).toHaveCount(0);

  await footer.getByTestId("about-link").click();
  await expect(page).toHaveURL(/\/about$/);
  await expect(page.getByTestId("version")).not.toBeEmpty();
  await expect(page.getByTestId("about-source")).toHaveAttribute("href", /^https:/);
  await expect(page.getByTestId("manifesto")).toContainText("Så använder vi manifestet");
  // The manifesto's links lead to the source, not to pages that are not here.
  for (const link of await page.getByTestId("manifesto").getByRole("link").all()) {
    await expect(link).toHaveAttribute("href", /^https:/);
  }
  expect(await serious(page)).toEqual([]);

  await page.getByTestId("third-party").click();
  await expect(page).toHaveURL(/\/about\/licences$/);
  await expect(page.getByTestId("licences")).toContainText("react");
  await expect(page.getByTestId("licences")).toContainText("MIT");
});

test("the operators set who runs the installation, and every page shows it", async ({
  page,
  browser,
}) => {
  await loginAs(page, PERSONAS.operator, { returnTo: "/ops/hosting", mfa: true });
  await page.locator("input[name=name]").fill("Exempelföreningen");
  await page.locator("input[name=url]").fill("https://exempel.example");
  await page
    .locator("textarea[name='text.sv']")
    .fill("Vi driver tjänsten åt föreningarna i kommunen.");
  await page.getByTestId("hosting-save").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  expect(await serious(page)).toEqual([]);

  const visitor = await (await browser.newContext({ locale: "nb-NO" })).newPage();
  await visitor.goto("/login");
  const hosting = visitor.locator("footer").getByTestId("hosting");
  await expect(hosting.getByRole("link", { name: "Exempelföreningen" })).toHaveAttribute(
    "href",
    "https://exempel.example",
  );
  // No Norwegian text: another one, marked with its language.
  await expect(hosting.getByTestId("hosting-text")).toHaveAttribute("lang", "sv");
  await visitor.context().close();

  for (const field of ["input[name=name]", "input[name=url]", "textarea[name='text.sv']"]) {
    await page.locator(field).fill("");
  }
  await page.getByTestId("hosting-save").click();
  await expect(page.locator("footer").getByRole("link", { name: "Exempelföreningen" })).toHaveCount(
    0,
  );
  await expect(page.locator("footer").getByTestId("hosting-text")).toHaveCount(0);
});

test("others do not reach the operators' page", async ({ page }) => {
  await loginAs(page, PERSONAS.anna);
  expect((await page.goto("/ops/hosting"))?.status()).toBe(403);
});

test("privacy and protection are one page, and old links lead there", async ({ page }) => {
  await loginAs(page, PERSONAS.anna);
  await page.goto("/me/protection");
  await expect(page).toHaveURL(/\/me\/privacy#protected-identity$/);
  await expect(page.getByTestId("protection-section")).toBeVisible();
  await expect(page.getByTestId("my-access-log")).toBeVisible();
  await expect(page.getByTestId("exports")).toBeVisible();
  await expect(page.getByTestId("deletion")).toBeVisible();
  expect(await serious(page)).toEqual([]);

  await page.getByTestId("user-menu").click();
  await page.getByRole("menuitem", { name: "Min profil" }).click();
  await expect(page.getByRole("menuitem", { name: /^Integritet/ })).toHaveCount(1);
  await page.getByRole("menuitem", { name: "Om", exact: true }).click();
  await expect(page).toHaveURL(/\/about$/);
  // Still signed in: the menu is there.
  await expect(page.getByTestId("user-menu")).toBeVisible();
});

test("Erik changes his own name; a name nobody chose is asked for", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: "/me/profile" });
  const rename = async (given: string) => {
    await page.getByTestId("name-givenName").fill(given);
    await page.getByTestId("name-save").click();
    await expect(page.getByTestId("notice")).toBeVisible();
    await expect(page.getByTestId("own-name").getByTestId("name-givenName")).toHaveValue(given);
    await expect(page.locator("main")).toContainText(`${given} Johansson`);
  };
  await rename("Eskil");

  // The installer's name for the first account: the start page asks for one's own.
  await page.goto("/me/profile");
  await page.getByTestId("name-givenName").fill("Operator");
  await page.getByTestId("name-familyName").fill("Laganda");
  await page.getByTestId("name-save").click();
  await expect(page.locator("main")).toContainText("Operator Laganda");
  await page.reload();
  await expect(page.getByTestId("name-givenName")).toHaveValue("");
  await page.goto("/");
  const ask = page.getByTestId("ask-name");
  await ask.getByTestId("name-givenName").fill("Erik");
  await ask.getByTestId("name-familyName").fill("Johansson");
  await ask.getByTestId("name-save").click();
  await expect(ask).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Erik Johansson");
});
