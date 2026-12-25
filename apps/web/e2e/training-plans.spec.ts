// SPDX-License-Identifier: AGPL-3.0-only
// Training plans (P3.13 part B) on the demo data: F2017's series has Erik's
// session. He chooses an exercise of his own for one training, saves the
// exercise, uses the newer version when he wants it, and goes back to the
// series' plan. Mikael, a parent, sees no plan. Put back at the end.
import { expect, type Page, test } from "@playwright/test";

import { CLUBS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const SERIES = "/activity-series/0199a000-0000-7000-8014-000000000001";
const LIBRARY = `/clubs/${CLUBS.svk}/training`;
const SESSION = "Volleyboll 9 år — hösttermin";
const MARK = Date.now().toString(36);
const EXERCISE = `Passa och löp ${MARK}`;
let activity = "";
let exercise = "";
const rows = (page: Page) => page.getByTestId("training-plan-row");

test("the series' plan, now and from a date", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: SERIES });
  const session = page.getByTestId("series-agenda").locator('a[href^="/activities/"]').first();
  activity = (await session.getAttribute("href"))!;
  await page.getByTestId("series-training-plan-link").click();
  const periods = page.getByTestId("series-plan-period");
  await expect(periods).toHaveCount(1);
  await expect(periods.first()).toContainText(SESSION);
  const date = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
  await page.getByTestId("series-plan-date").fill(date);
  await page.getByTestId("series-plan-pick").click();
  await expect(page).toHaveURL(new RegExp(`from=${date}`));
  await rows(page)
    .getByRole("button", { name: `Ta bort ${SESSION} ur planen` })
    .click();
  await expect(periods).toHaveCount(2);
  await expect(periods.nth(1)).toContainText("Ingen plan");
  await page.getByTestId("series-plan-drop").click();
  await expect(periods).toHaveCount(1);
});

test("an activity gets a plan of its own, and the series keeps its plan", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `${LIBRARY}/new?kind=exercise` });
  const create = page.getByTestId("training-create-form");
  await create.locator('[name="title"]').fill(EXERCISE);
  await create.locator('[name="minutes"]').fill("20");
  await page.getByTestId("training-create").click();
  await page.waitForURL(/\/edit\?saved=1/);
  exercise = new URL(page.url()).pathname.replace(/\/edit$/, "");

  await page.goto(activity);
  const summary = page.getByTestId("activity-training-plan");
  await expect(summary).toContainText(SESSION);
  await expect(summary).toContainText("Planen kommer från serien.");
  await page.getByTestId("training-plan-open").click();
  await expect(page.getByTestId("training-plan-item")).toContainText("Fingerslag i trianglar");
  await page.getByTestId("training-plan-change").locator("summary").click();
  await page.getByTestId("training-plan-search").fill(MARK);
  await expect(page.getByTestId("training-plan-choice")).toHaveCount(1);
  await page.getByRole("button", { name: `Lägg till ${EXERCISE}` }).click();
  await expect(rows(page)).toHaveCount(2);
  await expect(page.getByTestId("training-plan-source")).toContainText("bara det här tillfället");
  await page.getByRole("button", { name: `Flytta upp ${EXERCISE}` }).click();
  await expect(rows(page).first()).toContainText(EXERCISE);
  await page.getByLabel(`Anteckning till ${EXERCISE}`).fill("I halva hallen");
  await page.getByTestId("training-plan-save").click();
  await expect(page.getByTestId("training-plan-item").first()).toContainText("I halva hallen");

  await page.goto(`${SERIES}/training-plan`);
  await expect(page.getByTestId("series-plan-period").first()).not.toContainText(EXERCISE);
});

test("a changed exercise changes the plan only when a leader says so", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `${exercise}/edit` });
  // Choosing the draft for the activity showed it to the club's leaders.
  const form = page.getByTestId("training-form");
  await form.locator('[name="title"]').fill(`${EXERCISE} 2`);
  await page.getByTestId("training-save").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await page.goto(`${activity}/training-plan?edit=1`);
  const first = page.getByTestId("training-plan-item").first();
  await expect(first.getByRole("heading", { level: 2 })).toHaveText(EXERCISE);
  await page.getByTestId("plan-use-newer").click();
  await expect(first.getByRole("heading", { level: 2 })).toHaveText(`${EXERCISE} 2`);
  await expect(page.getByTestId("plan-newer")).toHaveCount(0);

  await page.getByTestId("training-plan-follow").click();
  await expect(page.getByTestId("training-plan-source")).toContainText("kommer från serien");
  await expect(rows(page)).toHaveCount(1);
  await page.goto(exercise);
  await page.getByTestId("training-remove").click();
  await expect(page.getByTestId("notice")).toBeVisible();
});

test("a parent sees no plan", async ({ page }) => {
  await loginAs(page, PERSONAS.mikael, { returnTo: activity });
  await expect(page.getByTestId("activity-heading")).toBeVisible();
  await expect(page.getByTestId("activity-training-plan")).toHaveCount(0);
  await expect(page.getByText(SESSION)).toHaveCount(0);
  await page.goto(`${activity}/training-plan`);
  await expect(page.getByTestId("training-plan-page")).toHaveCount(0);
});
