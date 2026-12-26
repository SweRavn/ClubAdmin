// SPDX-License-Identifier: AGPL-3.0-only
// Sharing between clubs (P3.13 part C) on the demo data: Erik shares an
// exercise of SVK's; Ahmed in IKN finds it, copies it with its credit and
// puts it in a session as it is; Lars's view-only session can be read, not
// copied; Johan may not share. Shared with everyone (part D) it has a page
// without cookies; a visitor reports it, the operator hides it and Erik reads
// why. Put back at the end.
import { type Browser, expect, type Page, test } from "@playwright/test";

import { CLUBS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const SVK = `/clubs/${CLUBS.svk}/training`;
const IKN = `/clubs/${CLUBS.ikn}/training`;
const SESSION = "Volleyboll 9 år — hösttermin";
const VIEW_ONLY = "Håndball 12 år: finter og skudd";
const MARK = Date.now().toString(36);
const EXERCISE = `Delad ${MARK}`;
/** Somebody without an account. */
const visitor = async (browser: Browser): Promise<Page> =>
  (await browser.newContext({ ignoreHTTPSErrors: true, locale: "sv-SE" })).newPage();
let item = "";
let copy = "";
let session = "";

test("an exercise is shared with its terms and both confirmations", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `${SVK}/new?kind=exercise` });
  const create = page.getByTestId("training-create-form");
  await create.locator('[name="title"]').fill(EXERCISE);
  await create.locator('[name="instructions"]').fill("Slå bollen.");
  await page.getByTestId("training-create").click();
  await page.waitForURL(/\/edit\?saved=1/);
  item = new URL(page.url()).pathname.replace(/\/edit$/, "");

  await page.goto(item);
  await page.getByTestId("training-share-open").click();
  await expect(page.getByTestId("training-share-page")).toContainText(
    "Strandvikens Volleybollklubb står som upphov. Ditt namn visas inte.",
  );
  await expect(page.getByTestId("training-share-preview")).toContainText("Slå bollen.");
  // The default says what others may do, and is a choice.
  await expect(page.getByTestId("training-licence-cc_by")).toBeChecked();
  await page.getByTestId("training-licence-cc_by_sa").check();
  await page.getByTestId("training-share-confirmRights").check();
  await page.getByTestId("training-share-confirmNoNames").check();
  // Without pictures nothing is asked about them.
  await expect(page.getByTestId("training-share-confirmPicturesShowNobody")).toHaveCount(0);
  await expect(page.getByTestId("training-reach-clubs")).toBeChecked();
  await page.getByTestId("training-share").click();
  await expect(page.getByTestId("training-publication-status")).toContainText(
    "ändringar delas lika",
  );
  await expect(page.getByTestId("training-status")).toHaveText("Visas för föreningens ledare");
});

test("another club finds it, copies it with its credit, and uses it as it is", async ({ page }) => {
  await loginAs(page, PERSONAS.ahmed, { returnTo: IKN });
  await page.getByTestId("training-tab-shared").click();
  const found = page.getByTestId("shared-training-item");
  await expect(found.filter({ hasText: SESSION })).toBeVisible();
  await page.getByTestId("training-search").fill(MARK);
  await expect(found).toHaveCount(1);
  await expect(found).toContainText("Strandvikens Volleybollklubb · CC BY-SA 4.0");
  await found.getByRole("link").click();
  await expect(page.getByTestId("shared-training-publisher")).toHaveText(
    "Delas av Strandvikens Volleybollklubb",
  );
  await page.getByTestId("training-copy-shared").click();
  await page.waitForURL(/\/edit\?saved=1/);
  copy = new URL(page.url()).pathname.replace(/\/edit$/, "");
  await page.goto(copy);
  const credits = page.getByTestId("training-credits");
  await expect(credits).toContainText(`${EXERCISE} av Strandvikens Volleybollklubb, CC BY-SA 4.0`);
  // What builds on share-alike has one choice.
  await page.getByTestId("training-share-open").click();
  await expect(page.locator('input[type="radio"][name="licence"]')).toHaveCount(1);
  await expect(page.getByTestId("training-licence-cc_by_sa")).toBeChecked();

  await page.goto(`${IKN}/new?kind=session`);
  await page.getByTestId("training-create-form").locator('[name="title"]').fill(`Onsdag ${MARK}`);
  await page.getByTestId("training-create").click();
  await page.waitForURL(/\/edit\?saved=1/);
  session = new URL(page.url()).pathname.replace(/\/edit$/, "");
  await page.getByTestId("training-exercise-from").selectOption("shared");
  await page.getByTestId("training-exercise-search").fill(MARK);
  // Ahmed's own copy has the same name: only the shared one says whose it is.
  const choice = page.getByTestId("training-exercise-choice");
  await expect(choice).toHaveText([/Strandvikens Volleybollklubb/]);
  await expect(choice).toContainText(EXERCISE);
  await page.getByRole("button", { name: `Lägg till ${EXERCISE}` }).click();
  await expect(page.getByTestId("training-block-row")).toContainText(EXERCISE);
  await page.goto(session);
  await expect(page.getByTestId("training-block")).toContainText("Upphov");
});

test("a view-only session is read and not copied, also from its link", async ({ page }) => {
  await loginAs(page, PERSONAS.ahmed, { returnTo: `${IKN}/shared` });
  await page
    .getByTestId("shared-training-item")
    .filter({ hasText: VIEW_ONLY })
    .getByRole("link")
    .click();
  await expect(page.getByTestId("shared-training-hint")).toContainText("inte kopieras");
  await expect(page.getByTestId("training-copy-shared")).toHaveCount(0);
  await expect(page.getByTestId("training-block").nth(1)).toContainText("Finte i to retninger");
  const id = new URL(page.url()).pathname.split("/").at(-1)!;
  await page.goto(`/shared-training/${id}`);
  await expect(page.getByTestId("shared-training-publisher")).toContainText("Fjordvik");
});

test("an assistant coach sees that it is shared, and cannot share", async ({ page }) => {
  await loginAs(page, PERSONAS.johan, { returnTo: item });
  await expect(page.getByTestId("training-publication-status")).toBeVisible();
  await expect(page.getByTestId("training-share-open")).toHaveCount(0);
  await expect(page.getByTestId("training-withdraw")).toHaveCount(0);
});

test("taken back, it is not found, and the session and the copy stay", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: item });
  await page.getByTestId("training-withdraw").click();
  await expect(page.getByTestId("training-publication-status")).toHaveText(
    "Delas inte längre med andra.",
  );
  await page.getByTestId("training-remove").click();
  await page.waitForURL(/removed=1/);

  await loginAs(page, PERSONAS.ahmed, { returnTo: `${IKN}/shared?q=${MARK}` });
  await expect(page.getByTestId("shared-training-none")).toBeVisible();
  await page.goto(session);
  await expect(page.getByTestId("training-block")).toContainText(EXERCISE);
  for (const made of [session, copy]) {
    await page.goto(made);
    await page.getByTestId("training-remove").click();
    await page.waitForURL(/removed=1/);
  }
});

test("a session shared with everyone is read without an account or cookies", async ({
  browser,
}) => {
  const page = await visitor(browser);
  const asked = new Set<string>();
  page.on("request", (r) => {
    if (r.url().startsWith("http")) asked.add(new URL(r.url()).origin);
  });
  await page.goto("/training");
  const list = page.getByTestId("public-training");
  await expect(list).toBeVisible();
  // For clubs only.
  await expect(list).not.toContainText(VIEW_ONLY);
  await list.getByRole("link", { name: SESSION }).click();
  const shown = page.getByTestId("public-training-item");
  await expect(shown).toContainText("Strandvikens Volleybollklubb");
  await expect(shown).toContainText("Fingerslag i trianglar");
  await expect(shown).not.toContainText("Erik");
  // Its picture comes from this address too.
  const picture = shown.getByRole("img").first();
  await picture.scrollIntoViewIfNeeded();
  await expect
    .poll(() => picture.evaluate((img) => (img as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
  expect([...asked]).toEqual([new URL(page.url()).origin]);
  expect(await page.context().cookies()).toEqual([]);
  expect((await page.goto("/training/finns-inte-0a1b2c3d"))?.status()).toBe(404);
});

test("a visitor reports it, the operator hides it, and the club reads why", async ({
  page,
  browser,
}) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `${SVK}/new?kind=exercise` });
  const create = page.getByTestId("training-create-form");
  await create.locator('[name="title"]').fill(`Öppen ${MARK}`);
  await create.locator('[name="instructions"]').fill("Slå bollen.");
  await page.getByTestId("training-create").click();
  await page.waitForURL(/\/edit\?saved=1/);
  const open = new URL(page.url()).pathname.replace(/\/edit$/, "");
  await page.goto(`${open}/share`);
  await page.getByTestId("training-reach-public").check();
  await page.getByTestId("training-share-confirmRights").check();
  await page.getByTestId("training-share-confirmNoNames").check();
  await page.getByTestId("training-share").click();
  const link = page.getByTestId("training-public-link");
  await expect(link).toBeVisible();
  const address = (await link.getAttribute("href"))!;

  const visit = await visitor(browser);
  await visit.goto(address);
  await visit.getByTestId("training-report").click();
  await expect(visit.getByTestId("report-form")).toBeVisible();
  await visit.getByTestId("report-reason-dangerous").check();
  await visit.getByTestId("report-form").locator('[name="text"]').fill("Någon kan slå sig.");
  await visit.getByTestId("report-submit").click();
  await visit.waitForURL(/reported=1/);
  await expect(visit.getByTestId("public-training-item")).toBeVisible();

  await loginAs(page, PERSONAS.operator, { returnTo: "/ops/shared-content-reports", mfa: true });
  await page
    .getByTestId("content-report")
    .filter({ hasText: `Öppen ${MARK}` })
    .getByRole("link")
    .click();
  await expect(page.getByTestId("content-report-detail")).toContainText("Någon kan slå sig.");
  await page.getByTestId("decision-hide").check();
  await page.getByTestId("decision-form").locator('[name="reason"]').fill("Tydligt farligt fall.");
  await page.getByTestId("decision-submit").click();
  await page.waitForURL(/saved=1/);
  const reported = page.getByTestId("content-report").filter({ hasText: `Öppen ${MARK}` });
  await expect(reported).toHaveCount(0);
  await page.goto("/ops/shared-content-reports?status=decided");
  await expect(reported).toContainText("Tydligt farligt fall.");
  await reported.getByRole("link").click();
  await expect(page.getByTestId("content-report-state")).toContainText("Dold");
  expect((await visit.goto(address))?.status()).toBe(404);

  await loginAs(page, PERSONAS.erik, { returnTo: open });
  await expect(page.getByTestId("training-hidden")).toContainText("Tydligt farligt fall.");
  await expect(page.getByTestId("training-share-open")).toHaveCount(0);
  await page.getByTestId("training-remove").click();
  await page.waitForURL(/removed=1/);
});
