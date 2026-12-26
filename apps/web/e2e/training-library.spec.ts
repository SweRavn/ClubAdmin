// SPDX-License-Identifier: AGPL-3.0-only
// The training library (P3.13 part A) on the demo data: Erik finds an
// exercise, writes one with a picture, builds a session, shows it to the
// club's leaders and takes both away again. Johan reads and copies;
// Mikael, a parent, has no library.
import { fileURLToPath } from "node:url";

import { expect, test } from "@playwright/test";

import { CLUBS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const LIBRARY = `/clubs/${CLUBS.svk}/training`;
const DRAWING = fileURLToPath(
  new URL("../../../docs/demodata/training/triangle-480.webp", import.meta.url),
);
const MARK = Date.now().toString(36);
const EXERCISE = `Passning ${MARK}`;
const SESSION = `Onsdag ${MARK}`;
/** Holds a request until the test lets it go. */
const gate = () => {
  let open = () => {};
  const opened = new Promise<void>((resolve) => (open = resolve));
  return { opened, open: () => open() };
};
let exercisePath = "";
let sessionPath = "";

test("the filters update in place, and a film is only a link", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: LIBRARY });
  await expect(page.getByTestId("nav-training")).toHaveAttribute("aria-current", "page");
  const items = page.getByTestId("training-item");
  await expect(items.filter({ hasText: "Volleyboll 9 år — hösttermin" })).toBeVisible();
  await page.getByTestId("training-filter-kind").selectOption("exercise");
  await expect(items.filter({ hasText: "hösttermin" })).toHaveCount(0);
  await page.getByTestId("training-search").fill("trianglar");
  await expect(items).toHaveCount(1);
  await expect(page).toHaveURL(/q=trianglar/);
  const outside: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("youtube")) outside.push(r.url());
  });
  await items.first().getByRole("link").click();
  const film = page.getByTestId("training-video");
  await expect(film).toHaveText("Film (youtube.com)");
  await expect(film).toHaveAttribute("rel", "noopener noreferrer");
  await expect(page.getByTestId("training-used-in")).toContainText("hösttermin");
  expect(outside).toEqual([]);
});

test("an exercise with a picture is written as a draft", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: LIBRARY });
  await page.getByTestId("new-training-exercise").click();
  await expect(page.getByTestId("training-no-names")).toHaveText("Skriv inga namn på barn.");
  const form = page.getByTestId("training-create-form");
  await form.locator('[name="title"]').fill(EXERCISE);
  // The editor takes the field's place (text-editor.spec.ts tests it).
  await expect(page.getByTestId("editor-instructions")).toHaveAttribute("data-editor", "on");
  await form.getByRole("textbox", { name: "Så här gör ni" }).click();
  await page.keyboard.type("Passa **två och två**.");
  await form.locator('[name="minutes"]').fill("15");
  await page.getByTestId("training-create").click();
  await page.waitForURL(/\/edit\?saved=1/);
  exercisePath = new URL(page.url()).pathname.replace(/\/edit$/, "");

  // What is typed stays while the picture is added.
  await page.getByTestId("training-form").locator('[name="equipment"]').fill("Bollar");
  const upload = page.getByTestId("training-picture-form");
  await page.getByTestId("training-picture-file").setInputFiles(DRAWING);
  await upload.locator('[name="alt"]').fill("Två spelare");
  await page.getByTestId("training-picture-upload").click();
  const picture = page.getByTestId("picture-row");
  await expect(picture).toHaveCount(1);
  await expect(picture.getByLabel("Beskriv bilden för den som inte ser den")).toHaveValue(
    "Två spelare",
  );
  await page.getByTestId("training-save").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await page.getByTestId("training-read").click();
  await expect(page.getByTestId("training-status")).toContainText("Utkast");
  await expect(page.getByTestId("training-version")).toContainText("Bollar");
  await expect(page.getByTestId("training-version").locator("strong")).toHaveText("två och två");
});

test("what is typed before the page's scripts have started is kept", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: exercisePath });
  const scripts = gate();
  await page.route(/\/_next\/static\/.*\.js/, async (route) => {
    await scripts.opened;
    await route.continue();
  });
  const posted: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST") posted.push(r.isNavigationRequest() ? "page" : "in place");
  });
  await page.goto(`${exercisePath}/edit`, { waitUntil: "commit" });
  const equipment = page.getByTestId("training-form").locator('[name="equipment"]');
  await equipment.fill("Bollar och koner");
  await page.getByTestId("training-picture-file").setInputFiles(DRAWING);
  await page.getByTestId("training-picture-upload").click();
  scripts.open();
  // Sent once the scripts are there, in place: the other form is as it was left.
  await expect(page.getByTestId("picture-row")).toHaveCount(2);
  expect(posted).toEqual(["in place"]);
  await expect(equipment).toHaveValue("Bollar och koner");
  // It counts as typed: leaving asks.
  await page.getByTestId("training-read").click();
  await expect(page.getByTestId("unsaved-dialog")).toBeVisible();
});

test("a link clicked while the form is being saved waits for the answer", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `${exercisePath}/edit` });
  const equipment = page.getByTestId("training-form").locator('[name="equipment"]');
  const save = /\/actions\/training-save$/;
  await page.waitForLoadState("networkidle");
  // It could not be saved: the page stays, with what was typed, and leaving asks.
  const failure = gate();
  await page.route(save, async (route) => {
    await failure.opened;
    await route.fulfill({ json: { redirect: `${exercisePath}/edit?error=failed` } });
  });
  await equipment.fill("Västar");
  await page.getByTestId("training-save").click();
  await page.getByTestId("training-read").click();
  failure.open();
  await expect(page).toHaveURL(/error=failed/);
  await expect(equipment).toHaveValue("Västar");
  await page.getByTestId("training-read").click();
  await page.getByTestId("unsaved-stay").click();
  // Saved: the link is followed then, and the page shows it.
  const success = gate();
  await page.unroute(save);
  await page.route(save, async (route) => {
    await success.opened;
    await route.continue();
  });
  await page.getByTestId("training-save").click();
  await page.getByTestId("training-read").click();
  success.open();
  await expect(page.getByTestId("training-version")).toContainText("Västar");
});

test("a session is built from exercises and shown to the leaders", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `${LIBRARY}/new?kind=session` });
  const create = page.getByTestId("training-create-form");
  await create.locator('[name="title"]').fill(SESSION);
  await create.locator('[name="minutes"]').fill("90");
  await page.getByTestId("training-create").click();
  await page.waitForURL(/\/edit\?saved=1/);
  sessionPath = new URL(page.url()).pathname.replace(/\/edit$/, "");
  const rows = page.getByTestId("training-block-row");
  await page.locator('[name="newText"]').fill("Samling");
  await page.getByTestId("training-add-text").click();
  await expect(rows).toHaveCount(1);
  await page.getByTestId("training-exercise-search").fill(MARK);
  await expect(page.getByTestId("training-exercise-choice")).toHaveCount(1);
  await page.getByRole("button", { name: `Lägg till ${EXERCISE}` }).click();
  await expect(rows).toHaveCount(2);
  await expect(page.getByTestId("training-planned")).toHaveText("25 av 90 minuter planerade");
  await page.getByRole("button", { name: `Flytta upp ${EXERCISE}` }).click();
  await expect(rows.first()).toContainText(EXERCISE);
  await page.getByTestId("training-read").click();
  await page.getByTestId("training-show").click();
  await expect(page.getByTestId("training-status")).toHaveText("Visas för föreningens ledare");
});

test("another leader reads and copies it, and does not change it", async ({ page }) => {
  await loginAs(page, PERSONAS.johan, { returnTo: sessionPath });
  await expect(page.getByTestId("training-block")).toHaveCount(2);
  await expect(page.getByTestId("training-item-page")).toContainText("Skrevs av Erik Johansson");
  await expect(page.getByTestId("training-edit")).toHaveCount(0);
  await page.getByTestId("training-copy").click();
  await page.waitForURL(/\/edit\?saved=1/);
  await expect(page.getByTestId("training-block-row")).toHaveCount(2);
  await page.getByTestId("training-read").click();
  await page.getByTestId("training-remove").click();
  await expect(page.getByTestId("notice")).toHaveText("Borttaget ur banken.");
});

test("a parent has no training library", async ({ page }) => {
  await loginAs(page, PERSONAS.mikael, { returnTo: `/clubs/${CLUBS.svk}` });
  await expect(page.getByTestId("nav-training")).toHaveCount(0);
  await page.goto(LIBRARY);
  await expect(page.getByTestId("training-library")).toHaveCount(0);
});

test("what was shown is archived", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: sessionPath });
  for (const path of [sessionPath, exercisePath]) {
    await page.goto(path);
    await page.getByTestId("training-remove").click();
    await expect(page.getByTestId("notice")).toHaveText("Borttaget ur banken.");
  }
  await expect(page.getByTestId("training-item").filter({ hasText: MARK })).toHaveCount(0);
});
