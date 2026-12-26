// SPDX-License-Identifier: AGPL-3.0-only
// The club's own look (P3.32, ADR 0092) on the demo data: Lars tries colours
// for Fjordvik, saves them, sees the club's pages change and the other club's
// not, and goes back to the variant. Fjordvik's wine red is put back.
import { expect, type Page, test } from "@playwright/test";

import { axe, tap } from "./helpers.ts";
import { CLUBS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const LOOK = `/clubs/${CLUBS.fil}/look`;
const accent = (page: Page) =>
  page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue("--ca-accent").trim(),
  );
const PRODUCT_LIGHT = "#7650ad";

async function lars(page: Page, returnTo = LOOK) {
  await page.emulateMedia({ colorScheme: "light" });
  await loginAs(page, PERSONAS.lars, { returnTo });
}
async function save(page: Page, primary: string, second: string | null) {
  await page.getByTestId("look-primary-code").fill(primary);
  const one = page.getByTestId("look-one-colour");
  if (second) {
    await one.uncheck();
    await page.getByTestId("look-accent-code").fill(second);
  } else await one.check();
  await page.getByTestId("look-save").click();
}

test("colours are tried in the preview, saved, and are on the club's pages only", async ({
  page,
}) => {
  await lars(page);
  const before = await accent(page);
  await page.getByTestId("look-primary-code").fill("#ffd200");
  // The preview follows; the page itself waits for "Save".
  await expect(page.getByTestId("look-light")).toHaveClass(/cl-ffd200/);
  await expect(page.getByTestId("look-adjusted")).toBeVisible();
  expect(await accent(page)).toBe(before);

  await save(page, "#116644", "#ffd200");
  await expect(page.locator("html")).toContainClass("cl-116644-ffd200");
  await expect.poll(() => accent(page)).toBe("#116644");

  await page.goto(`/clubs/${CLUBS.fil}`);
  expect(await accent(page)).toBe("#116644");
  await page.goto(`/clubs/${CLUBS.svk}`);
  expect(await accent(page)).toBe("#0b4f9c");
  // One's own pages and the help belong to no club.
  for (const path of ["/", "/me/preferences", "/help"]) {
    await page.goto(path);
    expect(await accent(page), path).toBe(PRODUCT_LIGHT);
  }
});

test("nothing is painted before the club's colours are there", async ({ page }) => {
  await lars(page, `/clubs/${CLUBS.fil}`);
  const sheet = page.locator('head link[rel="stylesheet"][href="/club-look/116644-ffd200.css"]');
  await expect(sheet).toHaveCount(1);
  expect(await sheet.evaluate((l) => l.hasAttribute("media"))).toBe(false);
  // No script and no style in the page writes them.
  const html = await (await page.request.get(`/clubs/${CLUBS.fil}`)).text();
  expect(html).not.toMatch(/style="[^"]*--ca-/);
});

test("a wrong code is told at its field", async ({ page }) => {
  await lars(page);
  await save(page, "blue", null);
  await expect(page.getByTestId("form-error")).toBeVisible();
  await expect(page.getByTestId("look-primary-code")).toHaveAttribute("aria-invalid", "true");
});

test("no accessibility violations with a dark, a light and a red colour, in both themes", async ({
  page,
}) => {
  await lars(page);
  for (const colour of ["#101030", "#fff3a0", "#d01010"]) {
    await page.goto(LOOK);
    await save(page, colour, null);
    await expect(page.locator("html")).toContainClass(`cl-${colour.slice(1)}`);
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      for (const path of [LOOK, `/clubs/${CLUBS.fil}`]) {
        await page.goto(path);
        const { violations } = await axe(page);
        expect(
          violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`),
          `${colour} ${colorScheme} ${path}`,
        ).toEqual([]);
      }
    }
    await page.emulateMedia({ colorScheme: "light" });
  }
});

test("the same colours in all clubs is the person's own choice", async ({ page }) => {
  await lars(page, "/me/preferences");
  await page.getByTestId("same-colours").click();
  await expect(page.getByTestId("same-colours")).toHaveAttribute("aria-pressed", "true");
  await page.goto(`/clubs/${CLUBS.fil}`);
  expect(await accent(page)).toBe(PRODUCT_LIGHT);
  await page.goto("/me/preferences");
  await page.getByTestId("same-colours").click();
  await expect(page.getByTestId("same-colours")).toHaveAttribute("aria-pressed", "false");
});

test("back to the variant of what the club does, and another one with one tap", async ({
  page,
}) => {
  await lars(page);
  await page.getByTestId("look-reset-open").click();
  await page.getByTestId("look-reset").click();
  // Handball: the variant for sport.
  await expect(page.locator("html")).toContainClass("cl-2f74a8");
  await expect(page.getByTestId("variant-activity")).toHaveAttribute("aria-pressed", "true");
  await tap(page, "variant-water");
  await expect(page.getByTestId("variant-water")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("html")).not.toContainClass("cl-2f74a8");
  await tap(page, "variant-activity");
  await expect(page.locator("html")).toContainClass("cl-2f74a8");
  await save(page, "#8c1d40", null);
  await expect(page.locator("html")).toContainClass("cl-8c1d40");
  // The preview that waited does not come after what was saved.
  await page.waitForTimeout(500);
  await expect(page).not.toHaveURL(/primary=/);
});
