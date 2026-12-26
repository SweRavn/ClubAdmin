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
/** A tap that is saved: the choice shows as made at once, before the server has it. */
async function tap(page: Page, testId: string): Promise<void> {
  const saved = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().includes("/actions/"),
  );
  await page.getByTestId(testId).click();
  await saved;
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
  await page.goto("/me/profile");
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
  await tap(page, "theme-classic");
  await expect(preview).toHaveAttribute("data-look", "classic");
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
  await tap(page, "shows-times");
  await expect(page.getByTestId("shows-times")).toHaveAttribute("aria-pressed", "true");
  const outside = await visitor(browser);
  expect((await outside.goto(SQUAD))?.status()).toBe(404);
  await tap(page, "shows-names");
  await expect(page.getByTestId("shows-names")).toHaveAttribute("aria-pressed", "true");
  // The names went off with the choice and come back only when somebody says so.
  expect((await outside.goto(SQUAD))?.status()).toBe(404);
  await tap(page, "team-toggle-squad");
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

// --- Posts and pictures (part B) ------------------------------------------------------------

const post = (n: number) => `0199a000-0000-7000-8011-${String(n).padStart(12, "0")}`;
const PICTURE = "../../docs/demodata/pictures/post-volleyball-960.webp";

test("a match report: names of those who said yes, and no trace of a picture that waits", async ({
  browser,
}) => {
  const page = await visitor(browser);
  await page.goto(`${SITE}/news`);
  await expect(page.getByTestId("public-post").first()).toBeVisible();
  await page.getByRole("link", { name: "Tajt match mot Kustens VK" }).click();
  const article = page.getByTestId("public-post-page");
  await expect(article).toContainText("Elsa");
  // Alva has not said yes: "en spelare", and nothing says who.
  await expect(article).toContainText("en spelare");
  const html = await page.content();
  for (const hidden of ["Alva", "Lindqvist", "Ahmed", post(12)]) {
    expect(html, hidden).not.toContain(hidden);
  }
  const picture = page.getByTestId("public-picture");
  await expect(picture).toHaveCount(1);
  await expect
    .poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  expect((await page.request.get(`${SITE}/media/${post(12)}/480`)).status()).toBe(404);
  expect(await robots(page)).toContain("noindex");
});

test("a leader writes a report with a picture, in the browser's own words", async ({
  page,
  browser,
}) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `/groups/${GROUPS.svkF2017}/public-posts` });
  await page.getByTestId("new-blog").click();
  await page.getByTestId("post-title").fill("Träningen i tisdags");
  const body = page.getByTestId("post-body");
  await body.pressSequentially("Vi övade serve. @Els");
  await page.getByTestId("mention-suggestion").first().click();
  await body.pressSequentially("var modig.");
  await expect(body).toHaveValue("Vi övade serve. @Elsa Lindqvist var modig.");
  await page.getByTestId("post-save").click();
  await expect(page.getByTestId("post-state")).toHaveAttribute("data-status", "draft");
  await page.getByTestId("picture-file").setInputFiles(PICTURE);
  await page.getByTestId("recognisable-nobody").check();
  await page.getByTestId("picture-alt").fill("Bollar i ett nät");
  await page.getByTestId("picture-upload").click();
  // The page asks again by itself while the picture is checked.
  await expect(page.getByTestId("post-picture")).toHaveAttribute("data-status", "ready", {
    timeout: 45_000,
  });
  // Hidden with the keyboard; the stored picture is made again.
  await page.getByTestId("picture-hide").click();
  await page.getByTestId("face-add").click();
  const box = page.getByTestId("face-box");
  const before = (await box.boundingBox())!.x;
  await box.focus();
  await page.keyboard.press("ArrowRight");
  expect((await box.boundingBox())!.x).toBeGreaterThan(before);
  await page.getByTestId("face-save").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await page.getByTestId("post-send").click();
  await expect(page.getByTestId("post-state")).toHaveAttribute("data-status", "published", {
    timeout: 45_000,
  });
  const path = (await page.getByTestId("post-public-link").getAttribute("href"))!;
  const outside = await visitor(browser);
  expect((await outside.goto(path))?.status()).toBe(200);
  await expect(outside.getByTestId("public-post-page")).toContainText("Elsa var modig");
  expect(await outside.content()).not.toContain("Lindqvist");
  // Taken away: gone at the next request.
  await page.getByTestId("post-withdraw-open").click();
  await page.getByTestId("post-withdraw").click();
  await expect(page.getByTestId("post-state")).toHaveAttribute("data-status", "withdrawn");
  expect((await outside.goto(path))?.status()).toBe(404);
});

test("what a member wrote waits for a leader, who publishes what they have read", async ({
  page,
  browser,
}) => {
  await loginAs(page, PERSONAS.anna, { returnTo: `/clubs/${CLUBS.svk}/public-posts`, mfa: true });
  await page
    .getByTestId("posts-waiting")
    .getByRole("link", { name: "Så laddar vi för säsongen" })
    .click();
  await expect(page.getByTestId("post-waiting")).toBeVisible();
  const address = page.url();
  // The same page without a script.
  const plain = await browser.newContext({
    ignoreHTTPSErrors: true,
    locale: "sv-SE",
    javaScriptEnabled: false,
    storageState: await page.context().storageState(),
  });
  const plainPage = await plain.newPage();
  await plainPage.goto(address);
  // Johan changes it and sends it in again while both are open.
  const johan = await visitor(browser);
  await loginAs(johan, PERSONAS.johan, { returnTo: new URL(address).pathname });
  await johan.getByTestId("post-title").fill("Så laddar vi om");
  // Contact details: somebody else has to read it, though Johan may publish himself.
  await johan.getByTestId("post-body").fill("Mejla lag@example.com om du vill vara med.");
  await johan.getByTestId("post-save").click();
  await expect(johan.getByTestId("post-state")).toHaveAttribute("data-status", "draft");
  await johan.getByTestId("post-send").click();
  await expect(johan.getByTestId("post-waiting")).toBeVisible({ timeout: 45_000 });
  await expect(johan.getByTestId("post-title")).toHaveValue("Så laddar vi om");
  // Nobody publishes what they have not read: the new text comes first.
  for (const reader of [plainPage, page]) {
    await reader.getByTestId("post-approve").click();
    await expect(reader.getByTestId("form-error")).toContainText("har ändrats sedan du öppnade");
    await expect(reader.getByRole("main")).toContainText("lag@example.com");
    await expect(reader.getByTestId("post-waiting")).toBeVisible();
  }
  await page.getByTestId("post-approve").click();
  await expect(page.getByTestId("post-state")).toHaveAttribute("data-status", "published", {
    timeout: 45_000,
  });
});

test("a visitor reports a picture without a login or a script, and it is hidden at once", async ({
  browser,
}) => {
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    locale: "sv-SE",
    javaScriptEnabled: false,
  });
  const page = await context.newPage();
  await page.goto(`${SITE}/news`);
  await page.getByRole("link", { name: "Tajt match mot Kustens VK" }).click();
  await page.getByTestId("public-post-report").click();
  await page.getByTestId("report-picture").check();
  await page.getByRole("radio", { name: "Det handlar om mig eller mitt barn" }).check();
  await page.getByTestId("report-send").click();
  await expect(page.getByTestId("report-answer")).toContainText("Bilden är dold");
  expect(await context.cookies()).toEqual([]);
  await page.getByRole("link", { name: "Tillbaka till inlägget" }).click();
  await expect(page.getByTestId("public-post-page")).toBeVisible();
  await expect(page.getByTestId("public-picture")).toHaveCount(0);
});

test("“Här syns du”: a guardian takes the child's name out, and it is gone", async ({
  page,
  browser,
}) => {
  const outside = await visitor(browser);
  await outside.goto(`${SITE}/news`);
  await outside.getByRole("link", { name: "Tajt match mot Kustens VK" }).click();
  await expect(outside.getByTestId("public-post-page")).toContainText("Elsa");
  await loginAs(page, PERSONAS.anna, { returnTo: "/me/privacy" });
  const mention = page
    .getByTestId("appearance")
    .filter({ hasText: "Tajt match mot Kustens VK" })
    .and(page.locator('[data-kind="mention"]'));
  await mention.getByTestId("appearance-remove").click();
  await expect(mention).toHaveCount(0);
  await outside.reload();
  await expect(outside.getByTestId("public-post-page")).not.toContainText("Elsa");
});
