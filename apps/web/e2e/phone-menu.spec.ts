// SPDX-License-Identifier: AGPL-3.0-only
// The frame on a phone (P3.33 part B, ADR 0055 rule 13): one row at the top,
// four places at the bottom and the rest under "Mer". Reads only.

import {
  type Browser,
  type BrowserContextOptions,
  expect,
  type Page,
  test,
} from "@playwright/test";

import { axe } from "./helpers.ts";
import { CLUBS, GROUPS, loginAs, PERSONAS } from "./personas.ts";

const ACTIVITY = "/activities/0199a000-0000-7000-8015-000000000001";
const PHONE = { width: 360, height: 740 };

/** One login for the file: Anna manages Strandviken and has children in two clubs. */
let session: Exclude<BrowserContextOptions["storageState"], string | undefined>;

async function anna(browser: Browser, options: BrowserContextOptions = {}): Promise<Page> {
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    locale: "sv-SE",
    timezoneId: "Europe/Stockholm",
    viewport: PHONE,
    ...options,
    ...(session ? { storageState: session } : {}),
  });
  const page = await context.newPage();
  if (!session) {
    await loginAs(page, PERSONAS.anna);
    session = await context.storageState();
  }
  return page;
}

const bar = (page: Page) => page.getByRole("navigation", { name: "Genvägar" });
const more = (page: Page) => page.getByTestId("tab-more");
const menu = (page: Page) => page.locator("#menu");
const sideways = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

async function openMenu(page: Page) {
  await more(page).click();
  await expect(menu(page)).toBeVisible();
}

test("one row at the top and four places at the bottom, at every width", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await anna(browser);
  for (const width of [320, 360, 412]) {
    await page.setViewportSize({ width, height: 740 });
    for (const path of [
      "/",
      `/groups/${GROUPS.svkF2017}`,
      ACTIVITY,
      `${ACTIVITY}/attendance`,
      `/clubs/${CLUBS.svk}`,
      "/me/chats",
    ]) {
      await page.goto(path);
      const at = `${path} at ${width}`;
      expect(await sideways(page), at).toBeLessThanOrEqual(0);
      const header = (await page.locator("body > header").boundingBox())!;
      expect(header.height, at).toBeLessThanOrEqual(64);
      const box = (await bar(page).boundingBox())!;
      expect(box.y + box.height, at).toBe(740);
      expect(box.height, at).toBeLessThanOrEqual(64);
    }
  }
  await page.setViewportSize(PHONE);
  await page.goto("/");
  await expect(bar(page).locator("> *")).toHaveText(["Hem", "Chatt", "Anslagstavlan", "Mer"]);
  // Large enough for a thumb: the bar, and what is in the row at the top.
  for (const target of [
    ...(await bar(page).locator("> *").all()),
    page.getByTestId("club-switcher"),
    page.getByTestId("function-search"),
    page.getByTestId("notifications-bell"),
    page.getByTestId("user-menu"),
  ]) {
    const box = (await target.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  }
  // The end of the page is above the bar, not under it.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const footer = (await page.getByRole("contentinfo").boundingBox())!;
  expect(footer.y + footer.height).toBeLessThanOrEqual((await bar(page).boundingBox())!.y + 1);
  // Nothing smaller than 12 px, headings smaller than on a computer, text as before.
  const size = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((e) => Number.parseFloat(getComputedStyle(e).fontSize));
  expect(await size("main h1")).toBe(22);
  expect(await size("main")).toBe(16);
  expect(await size("[data-testid=tab-home]")).toBe(12);
  expect(await size("[data-testid=function-search]")).toBeGreaterThanOrEqual(16);
  await page.context().close();
});

test("“Mer” has the rest in two groups, and says where one is", async ({ browser }) => {
  const page = await anna(browser);
  await page.goto(`/groups/${GROUPS.svkF2017}`);
  await expect(more(page)).toHaveAttribute("aria-current", "true");
  await expect(bar(page).locator("a[aria-current]")).toHaveCount(0);
  await expect(menu(page)).toBeHidden();
  await openMenu(page);

  const mine = menu(page).getByRole("list", { name: "Mitt" });
  await expect(mine.getByRole("link")).toHaveText([
    "Mina uppgifter",
    "Mina samåkningar",
    "Mina dokument",
  ]);
  const ofClub = menu(page).getByRole("list", { name: "Strandvikens Volleybollklubb" });
  await expect(ofClub.getByRole("link", { name: "Grupper" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await expect(ofClub.getByRole("link").last()).toHaveText("Administration");
  for (const link of await menu(page).getByRole("link").all())
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // It stands on the bar, whose places can still be pressed.
  const sheet = (await menu(page).boundingBox())!;
  expect(sheet.y + sheet.height).toBeLessThanOrEqual((await bar(page).boundingBox())!.y + 1);

  // Escape closes it and gives the focus back; the next Tab goes into it when it is open.
  await page.keyboard.press("Escape");
  await expect(menu(page)).toBeHidden();
  await expect(more(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await expect(mine.getByRole("link").first()).toBeFocused();
  // A press beside it only closes it.
  const before = page.url();
  await page.mouse.click(180, 20);
  await expect(menu(page)).toBeHidden();
  expect(page.url()).toBe(before);

  await openMenu(page);
  await mine.getByRole("link", { name: "Mina uppgifter" }).click();
  await expect(page).toHaveURL(/\/me\/tasks$/);
  await expect(more(page)).toHaveAttribute("aria-current", "true");
  await page.getByTestId("tab-announcements").click();
  await expect(page).toHaveURL(/\/me\/announcements$/);
  await expect(page.getByTestId("tab-announcements")).toHaveAttribute("aria-current", "page");
  await expect(more(page)).not.toHaveAttribute("aria-current");
  await page.context().close();
});

test("whom one views as is chosen under “Mer” and stays in view", async ({ browser }) => {
  const page = await anna(browser);
  await page.goto("/");
  await openMenu(page);
  const choice = menu(page).getByRole("group", { name: "Visar som" });
  await expect(choice.locator("[aria-current]")).toContainText("Mig själv");
  await Promise.all([
    page.waitForEvent("framenavigated"),
    choice.getByRole("button", { name: PERSONAS.oskar.name }).click(),
  ]);
  const banner = page.getByTestId("viewing-as-banner");
  await expect(banner).toContainText(PERSONAS.oskar.name);
  await page.evaluate(() => window.scrollTo(0, 900));
  await expect(banner).toBeInViewport({ ratio: 1 });
  expect((await banner.boundingBox())!.height).toBeLessThanOrEqual(64);
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  await openMenu(page);
  await expect(choice.locator("[aria-current]")).toHaveText(PERSONAS.oskar.name);
  await page.keyboard.press("Escape");
  await Promise.all([page.waitForEvent("framenavigated"), banner.getByRole("button").click()]);
  await expect(banner).toHaveCount(0);
  await page.context().close();
});

test("search is a button in the row, and opens over it", async ({ browser }) => {
  const page = await anna(browser);
  await page.goto("/");
  const field = page.getByTestId("function-search");
  const width = async () => (await field.boundingBox())!.width;
  expect(await width()).toBe(44);
  await field.click();
  expect(await width()).toBeGreaterThan(280);
  await expect(async () => {
    await field.fill("medlem");
    await expect(page.getByTestId("function-search-option").first()).toBeVisible({
      timeout: 3_000,
    });
  }).toPass({ timeout: 45_000 });
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  // A press on the cross, at the end of the row.
  await page.mouse.click(PHONE.width - 20, 28);
  await expect(page.getByTestId("function-search-panel")).toHaveCount(0);
  expect(await width()).toBe(44);
  // By keyboard: "/" opens it, Escape clears it and then closes it.
  await page.locator("body").press("/");
  await expect(field).toBeFocused();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(field).toHaveValue("");
  expect(await width()).toBe(44);
  await page.context().close();
});

test("with text twice as large on the narrowest phone the frame still fits", async ({
  browser,
}) => {
  const page = await anna(browser, { viewport: { width: 320, height: 740 } });
  await page.goto(`/groups/${GROUPS.svkF2017}`);
  await page.evaluate(() => {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync("html { font-size: 200% !important }");
    document.adoptedStyleSheets = [sheet];
  });
  expect(await sideways(page)).toBeLessThanOrEqual(0);
  expect((await page.locator("body > header").boundingBox())!.height).toBeLessThanOrEqual(100);
  for (const place of await bar(page).locator("> *").all()) {
    const { overflows, right } = await place.evaluate((e) => ({
      overflows: e.scrollWidth > e.clientWidth,
      right: e.getBoundingClientRect().right,
    }));
    expect(overflows).toBe(false);
    expect(right).toBeLessThanOrEqual(320);
  }
  await openMenu(page);
  expect(await menu(page).evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  await page.context().close();
});

test("the bar does not cover what one writes in", async ({ browser }) => {
  const page = await anna(browser);
  await page.goto("/me/chats");
  await page.locator("main").getByRole("link", { name: /F2017/ }).first().click();
  const field = page.getByTestId("chat-input");
  await expect(field).toBeVisible();
  await field.scrollIntoViewIfNeeded();
  await field.focus();
  const inView = async () => {
    const [a, b] = [(await field.boundingBox())!, (await bar(page).boundingBox())!];
    return a.y >= 0 && a.y + a.height <= Math.max(b.y, 0);
  };
  await expect.poll(inView).toBe(true);
  // A browser that makes the page lower for its keyboard: the bar is not in the way.
  await page.setViewportSize({ width: 360, height: 400 });
  await expect(bar(page)).toHaveCSS("position", "static");
  await page.context().close();
});

test("without JavaScript “Mer” opens and leads on", async ({ browser }) => {
  if (!session) await (await anna(browser)).context().close();
  const page = await anna(browser, { javaScriptEnabled: false });
  await page.goto("/");
  await openMenu(page);
  await menu(page).getByRole("link", { name: "Grupper" }).click();
  await expect(page).toHaveURL(new RegExp(`/clubs/${CLUBS.svk}/groups$`));
  await openMenu(page);
  await menu(page).getByRole("button", { name: PERSONAS.oskar.name }).click();
  const banner = page.getByTestId("viewing-as-banner");
  await expect(banner).toContainText(PERSONAS.oskar.name);
  await banner.getByRole("button").click();
  await expect(banner).toHaveCount(0);
  await page.context().close();
});

for (const colorScheme of ["light", "dark"] as const) {
  test(`no accessibility violations, ${colorScheme}`, async ({ browser }) => {
    const page = await anna(browser, { colorScheme });
    await page.goto(`/groups/${GROUPS.svkF2017}`);
    const serious = async () =>
      (await axe(page)).violations
        .filter((v) => v.impact === "serious" || v.impact === "critical")
        .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`);
    expect(await serious()).toEqual([]);
    await openMenu(page);
    expect(await serious()).toEqual([]);
    await page.context().close();
  });
}

test("on a computer the menu stands in the top bar, and nothing at the bottom", async ({
  browser,
}) => {
  const page = await anna(browser, { viewport: { width: 1280, height: 800 } });
  await page.goto("/");
  await expect(bar(page)).toBeHidden();
  await expect(page.getByTestId("nav-home")).toBeVisible();
  await expect(page.getByTestId("nav-administration")).toBeVisible();
  await expect(page.getByTestId("viewing-as")).toBeVisible();
  await expect(menu(page).getByRole("group", { name: "Visar som" })).toBeHidden();
  await page.emulateMedia({ media: "print" });
  await page.setViewportSize(PHONE);
  await expect(bar(page)).toBeHidden();
  await page.context().close();
});
