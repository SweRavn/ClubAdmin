// SPDX-License-Identifier: AGPL-3.0-only
// The search for functions in the top bar: with the keyboard, on a phone,
// without JavaScript, and only what the person may do.

import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

import { CLUBS, GROUPS, loginAs, PERSONAS } from "./personas.ts";

const field = (page: Page) => page.getByTestId("function-search");
const options = (page: Page) => page.getByTestId("function-search-option");

/** Writes a question; what is written before `next dev` has hydrated the page is picked up on focus. */
async function ask(page: Page, query: string) {
  await expect(async () => {
    await field(page).click();
    await field(page).fill(query);
    await expect(options(page).first()).toBeVisible({ timeout: 3_000 });
  }).toPass({ timeout: 45_000 });
}

test("search with the keyboard, and go straight to the function", async ({ page }) => {
  await loginAs(page, PERSONAS.anna, { returnTo: `/clubs/${CLUBS.svk}` });
  const lists: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/search/functions")) lists.push(r.url());
  });
  await expect(async () => {
    await page.locator("body").press("/");
    await expect(field(page)).toBeFocused({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await page.keyboard.type("bjud in");
  await expect(options(page).first()).toContainText("Bjuda in medlemmar", { timeout: 30_000 });
  await expect(options(page).first()).toHaveAttribute("aria-selected", "true");
  await expect(options(page).nth(1)).toBeVisible();
  const axe = await new AxeBuilder({ page }).include("header").analyze();
  expect(axe.violations).toEqual([]);

  await page.keyboard.press("ArrowDown");
  await expect(options(page).nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(field(page)).toHaveAttribute(
    "aria-activedescendant",
    (await options(page).nth(1).getAttribute("id"))!,
  );
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("function-search-panel")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(field(page)).toHaveValue("");
  await page.locator("main").click({ position: { x: 2, y: 2 } });
  await page.keyboard.press("Control+k");
  await expect(field(page)).toBeFocused();
  await page.keyboard.type("bjda in");
  await expect(options(page).first()).toContainText("Bjuda in medlemmar");
  // Read once, however much is written.
  expect(lists).toHaveLength(1);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/clubs/${CLUBS.svk}/invitations$`));
});

test("a function in several groups: named at once, or chosen", async ({ page }) => {
  await loginAs(page, PERSONAS.anna, { returnTo: `/clubs/${CLUBS.svk}` });
  await ask(page, "närvaro F2017");
  await expect(options(page).first()).toHaveAttribute(
    "href",
    `/groups/${GROUPS.svkF2017}/attendance`,
  );
  await ask(page, "narvaro");
  // The help is a group of its own.
  await expect(page.getByRole("group", { name: "Hjälp" })).toContainText("Så tar du närvaro");
  await expect(options(page).first()).toContainText("Välj grupp");
  await options(page).first().click();
  await expect(page.getByTestId("search-choose")).toBeVisible();
  await page.getByTestId("search-choose").getByRole("link", { name: "F2017" }).click();
  await expect(page).toHaveURL(new RegExp(`/groups/${GROUPS.svkF2017}/attendance$`));
});

test("shows only what the person may do", async ({ page }) => {
  // Liam is an ordinary member of IK Norrbacka, and reads English.
  await loginAs(page, PERSONAS.liam, { returnTo: "/" });
  await ask(page, "pay fees");
  await expect(options(page).first()).toHaveAttribute("href", "/me/payments");
  const index = await page.evaluate(
    async () => (await (await fetch("/search/functions")).json()) as { items: { id: string }[] },
  );
  const ids = index.items.map((i) => i.id);
  expect(ids).toContain("myProfile");
  for (const id of ["clubMembers", "clubInvitations", "clubFeePlans", "opsPlugins"])
    expect(ids).not.toContain(id);
  // Nor by asking about a club he is not in.
  const other = await page.evaluate(
    async (club) => await (await fetch(`/search/functions?club=${club}`)).text(),
    CLUBS.svk,
  );
  expect(other).not.toContain("Strandviken");
});

test("on a phone the field and its answers fit the screen", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await loginAs(page, PERSONAS.anna, { returnTo: "/me/profile" });
  await ask(page, "medlem");
  const panel = (await page.getByTestId("function-search-panel").boundingBox())!;
  expect(panel.x).toBeGreaterThanOrEqual(0);
  expect(panel.x + panel.width).toBeLessThanOrEqual(360);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  for (const option of await options(page).all())
    expect((await option.boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test("without JavaScript the search is a page", async ({ page, browser }) => {
  await loginAs(page, PERSONAS.anna, { returnTo: `/clubs/${CLUBS.svk}` });
  const plain = await browser.newContext({
    javaScriptEnabled: false,
    ignoreHTTPSErrors: true,
    locale: "sv-SE",
    storageState: await page.context().storageState(),
  });
  const still = await plain.newPage();
  await still.goto(`/clubs/${CLUBS.svk}`);
  await field(still).fill("bjud in");
  await field(still).press("Enter");
  await expect(still).toHaveURL(/\/search\?/);
  await still.getByTestId("search-page-functions").getByRole("link").first().click();
  await expect(still).toHaveURL(new RegExp(`/clubs/${CLUBS.svk}/invitations$`));
  await plain.close();
});
