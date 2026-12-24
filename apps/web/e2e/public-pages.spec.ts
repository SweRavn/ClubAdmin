// SPDX-License-Identifier: AGPL-3.0-only
// The clubs' public pages (P3.11, ADR 0077) on the demo data: Strandviken's
// page is on and shows F2017's squad; Fjordvik's is off. Anna sets up the
// club's page, Erik the team's.
import { type Browser, expect, type Page, test } from "@playwright/test";

import { CLUBS, GROUPS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const SITE = "/c/strandvikens-vk";
const SQUAD = `${SITE}/teams/f2017/squad`;

/** Somebody who has never been here: no cookies. */
async function visitor(browser: Browser): Promise<Page> {
  return (await browser.newContext({ ignoreHTTPSErrors: true, locale: "sv-SE" })).newPage();
}
const robots = (page: Page) => page.locator('meta[name="robots"]').getAttribute("content");

test("everyone can read the page; it sets no cookie and asks nobody else", async ({ browser }) => {
  const page = await visitor(browser);
  const asked = new Set<string>();
  page.on("request", (r) => {
    if (r.url().startsWith("http")) asked.add(new URL(r.url()).origin);
  });
  const cookies: string[] = [];
  page.on("response", async (r) => {
    if (await r.headerValue("set-cookie")) cookies.push(r.url());
  });
  await page.goto(SITE);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByTestId("public-site")).toHaveAttribute("data-look", "bold");
  for (const path of ["/teams", "/teams/f2017", "/teams/f2017/squad", "/contact", "/privacy"]) {
    expect((await page.goto(SITE + path))?.status(), path).toBe(200);
  }
  expect([...asked]).toEqual([new URL(page.url()).origin]);
  expect(cookies).toEqual([]);
  expect(await page.context().cookies()).toEqual([]);
});

test("a children's squad: first names of those who said yes, and nothing for others to keep", async ({
  browser,
}) => {
  const page = await visitor(browser);
  await page.goto(SQUAD);
  const main = page.getByRole("main");
  await expect(main).toContainText("Elsa");
  await expect(main).toContainText("Maja");
  const html = await page.content();
  for (const hidden of ["Lindqvist", "Johansson", "Alva", "Ahmed"]) {
    expect(html, hidden).not.toContain(hidden);
  }
  expect(await robots(page)).toContain("noindex");
  // A link preview says which team, never who.
  for (const meta of await page.locator("meta").all()) {
    expect((await meta.getAttribute("content")) ?? "").not.toMatch(/Elsa|Maja/);
  }
  await page.goto(`${SITE}/teams/herr-senior/squad`);
  await expect(page.getByRole("main")).toContainText("Johan Nilsson");
  expect(await robots(page)).toContain("index, follow");
});

test("a page that is off answers as one that does not exist", async ({ browser }) => {
  const page = await visitor(browser);
  const off = await page.goto("/c/fjordvik-il");
  const offText = await page.getByRole("main").innerText();
  const unknown = await page.goto("/c/finns-inte");
  expect([off?.status(), unknown?.status()]).toEqual([404, 404]);
  expect(await page.getByRole("main").innerText()).toBe(offText);
});

test("someone signed in sees the same page as everyone", async ({ page }) => {
  await loginAs(page, PERSONAS.anna);
  await page.goto(SITE);
  await expect(page.getByTestId("public-site")).toBeVisible();
  await expect(page.getByTestId("user-menu")).toHaveCount(0);
  // And is still signed in on the member pages.
  await page.goto("/me");
  await expect(page.getByTestId("user-menu")).toBeVisible();
});

test("the club's settings: one tap, seen in the preview and on the page", async ({
  page,
  browser,
}) => {
  await loginAs(page, PERSONAS.anna, {
    returnTo: `/clubs/${CLUBS.svk}/public-site`,
    mfa: true,
  });
  const preview = page.getByTestId("site-preview").getByTestId("public-site");
  await expect(preview).toHaveAttribute("data-look", "bold");
  await page.getByTestId("theme-classic").click();
  await expect(preview).toHaveAttribute("data-look", "classic");
  // The yellow is made darker, and the page says so.
  await expect(page.getByTestId("adjusted-accent")).toBeVisible();
  const outside = await visitor(browser);
  await outside.goto(SITE);
  await expect(outside.getByTestId("public-site")).toHaveAttribute("data-look", "classic");
  await page.getByTestId("theme-bold").click();
  await expect(preview).toHaveAttribute("data-look", "bold");
  // Closed and opened again.
  await page.getByTestId("site-turn-off").click();
  await expect(page.getByTestId("site-will-show")).toBeVisible();
  expect((await outside.goto(SITE))?.status()).toBe(404);
  await page.getByTestId("site-turn-on").click();
  await expect(page.getByTestId("site-link")).toBeVisible();
  expect((await outside.goto(SITE))?.status()).toBe(200);
});

test("the team's page: names or times, never both", async ({ page, browser }) => {
  await loginAs(page, PERSONAS.erik, {
    returnTo: `/groups/${GROUPS.svkF2017}/public-page`,
    mfa: true,
  });
  await expect(page.getByTestId("squad-count")).toBeVisible();
  await expect(page.getByTestId("team-toggle-training_times")).toHaveCount(0);
  await page.getByTestId("shows-times").click();
  await expect(page.getByTestId("shows-times")).toHaveAttribute("aria-pressed", "true");
  const outside = await visitor(browser);
  expect((await outside.goto(SQUAD))?.status()).toBe(404);
  await page.getByTestId("shows-names").click();
  await expect(page.getByTestId("shows-names")).toHaveAttribute("aria-pressed", "true");
  // The names went off with the choice and come back only when somebody says so.
  expect((await outside.goto(SQUAD))?.status()).toBe(404);
  await page.getByTestId("team-toggle-squad").click();
  await expect(page.getByTestId("team-toggle-squad")).toHaveAttribute("aria-pressed", "true");
  expect((await outside.goto(SQUAD))?.status()).toBe(200);
});

test("the guardian's yes beside the child's own", async ({ page }) => {
  await loginAs(page, PERSONAS.anna, { returnTo: "/me/privacy" });
  const waiting = page.getByTestId("consent-waiting").filter({ hasText: "vårdnadshavare" });
  const before = await waiting.count();
  expect(before).toBeGreaterThan(0);
  await page.getByTestId(`confirm-${PERSONAS.oskar.id}-name_publication`).click();
  await expect(waiting).toHaveCount(before - 1);
});
