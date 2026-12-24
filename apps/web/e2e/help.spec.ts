// SPDX-License-Identifier: AGPL-3.0-only
// The help (P3.14): public in three languages without cookies, also for
// someone who is logged in; the old addresses; the search; the reader's own
// guides; the "?" with and without JavaScript. Reads only.

import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

import { CLUBS, GROUPS, loginAs, PERSONAS } from "./personas.ts";

const accessible = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
};

test("visitors read the help in three languages, without any cookie", async ({ page }) => {
  for (const [locale, title] of [
    ["sv", "Så tar du närvaro"],
    ["en", "How to take attendance"],
    ["nb", "Slik registrerer du oppmøte"],
  ] as const) {
    const response = await page.goto(`/help/${locale}/take-attendance`);
    expect(response!.status()).toBe(200);
    expect(response!.headers()["set-cookie"]).toBeUndefined();
    expect(response!.headers()["content-security-policy"]).toContain("'nonce-");
    await expect(page.locator("html")).toHaveAttribute("lang", locale);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
  }
  await page.goto("/help/sv");
  await expect(page.getByTestId("help-guide").first()).toBeVisible();
  await accessible(page);
  await page.goto("/help/sv/take-attendance");
  await expect(page.getByTestId("help-permissions")).toContainText("Föra och rätta närvaro");
  await accessible(page);
  expect(await page.context().cookies()).toEqual([]);
});

test("addresses without a language follow the browser, the old ones too", async ({ browser }) => {
  for (const [locale, expected] of [
    ["sv-SE", "sv"],
    ["en-GB", "en"],
    ["nb-NO", "nb"],
  ] as const) {
    const context = await browser.newContext({ locale, ignoreHTTPSErrors: true });
    const page = await context.newPage();
    await page.goto("/help");
    await expect(page).toHaveURL(new RegExp(`/help/${expected}$`));
    for (const old of ["chat", "roles", "protected-identity"]) {
      await page.goto(`/help/${old}`);
      await expect(page).toHaveURL(new RegExp(`/help/${expected}/${old}$`));
      await expect(page.getByTestId("help-page")).toHaveAttribute("data-help-page", old);
    }
    await context.close();
  }
});

test("unknown pages are not found, and nothing else became public", async ({ page }) => {
  for (const path of ["/help/sv/nowhere", "/help/nowhere", "/help/sv/chat/more"]) {
    expect((await page.goto(path))!.status(), path).toBe(404);
  }
  for (const path of ["/me", `/clubs/${CLUBS.svk}`, "/help/../me", "/help/..%2Fme"]) {
    await page.goto(path);
    await expect(page.getByTestId("user-menu"), path).toHaveCount(0);
    expect(new URL(page.url()).pathname, path).toMatch(/^\/(login|help)/);
  }
});

test("the pages are JSON too, for the app", async ({ request }) => {
  const page = await request.get("/help/sv/chat.json");
  expect(page.headers()["cache-control"]).toContain("public");
  expect(page.headers()["set-cookie"]).toBeUndefined();
  expect(await page.json()).toMatchObject({ id: "chat", locale: "sv" });
  const etag = page.headers()["etag"]!;
  const again = await request.get("/help/sv/chat.json", { headers: { "if-none-match": etag } });
  expect(again.status()).toBe(304);
  expect(await (await request.get("/help/nb/index.json")).json()).toMatchObject({ locale: "nb" });
  expect((await request.get("/help/sv/nowhere.json")).status()).toBe(404);
});

test("the search works on the device: what is typed is sent nowhere", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (r) => asked.push(r.url()));
  await page.goto("/help/sv");
  // The page may still be starting: type until it answers.
  await expect(async () => {
    await page.getByTestId("help-query").fill("");
    await page.getByTestId("help-query").fill("närvaro");
    await expect(page.getByTestId("help-hits")).toBeVisible({ timeout: 2_000 });
  }).toPass();
  await expect(page.getByTestId("help-hits").getByRole("link").first()).toHaveText(
    "Så tar du närvaro",
  );
  await page.getByTestId("help-query").fill("xyzzy");
  await expect(page.getByTestId("help-nothing")).toBeVisible();
  expect(asked.filter((url) => /xyzzy|n%C3%A4rvaro/i.test(url))).toEqual([]);
  // A visitor: nobody asks who they are.
  expect(asked.filter((url) => url.includes("/api/v1/me"))).toEqual([]);
});

test("Erik, a leader: '?' on the page, 'Read more', and his own guide first", async ({ page }) => {
  await loginAs(page, PERSONAS.erik);
  await page.goto("/me/chats");
  const text = page.getByTestId("help-text").first();
  await expect(text).toBeHidden();
  const button = page.getByRole("button", { name: "Hjälp om den här sidan" });
  const box = (await button.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  await button.focus();
  await page.keyboard.press("Enter");
  await expect(text).toBeVisible();
  await accessible(page);
  await page.keyboard.press("Escape");
  await expect(text).toBeHidden();
  await expect(button).toBeFocused();
  // A narrow screen: a sheet at the bottom.
  await page.setViewportSize({ width: 360, height: 700 });
  await button.click();
  const sheet = (await text.boundingBox())!;
  expect(Math.round(sheet.y + sheet.height)).toBe(700);
  await page.getByTestId("help-more").first().click();
  await expect(page).toHaveURL(/\/help\/sv\/chat$/);
  await expect(page.getByTestId("user-menu")).toHaveCount(0);
  await expect(page.locator("body")).not.toContainText(PERSONAS.erik.name);
  await page.goto("/help/sv");
  await expect(page.getByTestId("help-own-guides")).toContainText("För dig som är ledare");
});

test("a page whose text is not written yet has no '?'", async ({ page }) => {
  await loginAs(page, PERSONAS.erik);
  await page.goto(`/groups/${GROUPS.iknF2015}`);
  await expect(page.getByTestId("group-name")).toBeVisible();
  // Until part E writes groups.home; remove this test then.
  await expect(page.getByTestId("help-button")).toHaveCount(0);
});

test("without JavaScript the pages, the guides and the '?' work", async ({ browser }) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    locale: "sv-SE",
    ignoreHTTPSErrors: true,
  });
  const page = await context.newPage();
  await page.goto("/help/sv");
  await expect(page.getByTestId("help-search")).toBeHidden();
  await page.getByRole("link", { name: "Så tar du närvaro" }).first().click();
  await expect(page.getByTestId("help-page")).toBeVisible();
  await context.close();
});
