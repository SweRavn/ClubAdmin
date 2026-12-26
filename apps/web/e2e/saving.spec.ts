// SPDX-License-Identifier: AGPL-3.0-only
// What the user sees when something is saved (ADR 0055, rule 10): an editor
// closes and its button is back, a form that is always there rests again, and
// nothing typed is lost when it was not saved.

import { expect, type Page, test } from "@playwright/test";

import { CLUBS, loginAs, PERSONAS } from "./personas.ts";

/** IK Norrbacka's club manager. */
const GORAN = { id: "0199a000-0000-7000-8000-000000000037", name: "Göran Lund" };
const locations = `/clubs/${CLUBS.svk}/locations`;

/** The place's card, and that the page is the one it was (no reload). */
async function firstPlace(page: Page) {
  await page.evaluate(() => {
    (window as unknown as { sameDocument: boolean }).sameDocument = true;
  });
  return page
    .getByTestId("location")
    .filter({ has: page.getByTestId("location-edit") })
    .first();
}

test("an editor closes when it is saved, and its button is back with the focus", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.sara, { returnTo: locations, mfa: true });
  const place = await firstPlace(page);
  const editor = place.locator("details").filter({ has: page.getByTestId("location-edit") });
  const button = place.getByTestId("location-edit");
  const save = editor.locator("button[type=submit]");

  await button.click();
  // Nothing to save yet: the button rests, but can be pressed.
  await expect(editor.locator("form")).toHaveAttribute("data-edit", "rest");
  await expect(save).toBeEnabled();
  const distance = editor.getByTestId("location-distanceKm");
  const before = await distance.inputValue();
  await distance.fill("17");
  await expect(editor.locator("form")).toHaveAttribute("data-edit", "changed");
  await save.click();

  await expect(editor).not.toHaveAttribute("open");
  await expect(place.getByTestId("location-distance")).toContainText("17");
  await expect(button).toBeFocused();
  await expect(button.getByTestId("saved-mark")).toBeVisible();
  await expect(page.locator("#announcer")).toHaveText("Sparat");
  expect(
    await page.evaluate(() => (window as unknown as { sameDocument?: boolean }).sameDocument),
  ).toBe(true);

  // Opened again it holds what was saved, at rest, and the mark is gone.
  await button.click();
  await expect(distance).toHaveValue("17");
  await expect(editor.locator("form")).toHaveAttribute("data-edit", "rest");
  await expect(page.getByTestId("saved-mark")).toHaveCount(0);
  await distance.fill(before);
  await save.click();
  await expect(editor).not.toHaveAttribute("open");
});

test("an editor that could not be saved stays open with what was typed", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: locations, mfa: true });
  const place = await firstPlace(page);
  const editor = place.locator("details").filter({ has: page.getByTestId("location-edit") });
  const taken = (
    await page.getByTestId("location").nth(1).locator("p.font-medium").innerText()
  ).trim();
  await place.getByTestId("location-edit").click();
  await editor.getByTestId("location-name").fill(taken);
  await editor.getByTestId("location-directions").fill("Skrivet men inte sparat");
  await editor.locator("button[type=submit]").click();
  await expect(page.getByTestId("form-error")).toBeVisible();
  await expect(editor).toHaveAttribute("open", "");
  await expect(editor.getByTestId("location-name")).toHaveValue(taken);
  await expect(editor.getByTestId("location-directions")).toHaveValue("Skrivet men inte sparat");
  await expect(editor.locator("form")).toHaveAttribute("data-edit", "changed");
  await expect(page.getByTestId("saved-mark")).toHaveCount(0);
});

test("a form that is always there rests again when it is saved", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: locations, mfa: true });
  const minutes = page.getByTestId("carpool-club-return-minutes");
  const form = page.locator("form").filter({ has: minutes });
  const save = form.locator("button[type=submit]");
  const before = await minutes.inputValue();
  const value = before === "20" ? "25" : "20";
  await expect(form).toHaveAttribute("data-edit", "rest");
  await minutes.fill(value);
  await expect(form).toHaveAttribute("data-edit", "changed");
  await save.click();
  await expect(form).toHaveAttribute("data-edit", "rest");
  await expect(form.getByTestId("saved-mark")).toHaveText("Sparat");
  await expect(save).toBeFocused();
  await expect(minutes).toHaveValue(value);
  // Changed back again: there is something to save, and the mark is gone.
  await minutes.fill(before);
  await expect(form).toHaveAttribute("data-edit", "changed");
  await expect(form.getByTestId("saved-mark")).toHaveCount(0);
  await save.click();
  await expect(form).toHaveAttribute("data-edit", "rest");
});

test("a form that adds something is empty again", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: locations, mfa: true });
  const form = page.getByTestId("new-location-form");
  const name = `Plan ${Date.now().toString(36)}`;
  await form.getByTestId("location-name").fill(name);
  await form.getByTestId("location-create").click();
  const place = page.getByTestId("location").filter({ hasText: name });
  await expect(place).toBeVisible();
  await expect(form.getByTestId("location-name")).toHaveValue("");
  await expect(form.getByTestId("saved-mark")).toHaveText("Klart");
  await place.getByTestId("location-delete").click();
  await place.getByTestId("location-delete-confirm").click();
  await expect(place).toHaveCount(0);
});

test("what people hand on is copied with the button beside it", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await loginAs(page, PERSONAS.anna, { returnTo: `/clubs/${CLUBS.svk}` });
  const button = page.getByTestId("copy-button").first();
  await expect(button).toHaveAccessibleName(/^Kopiera /);
  const before = await button.boundingBox();
  await button.click();
  await expect(page.getByTestId("copied").first()).toBeVisible();
  await expect(page.locator("#announcer")).toHaveText("Kopierad");
  expect(await button.boundingBox()).toEqual(before);
  // Only what the page shows.
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).not.toBe("");
  await expect(page.getByRole("main")).toContainText(copied);
});

test("the page with calendar links opens", async ({ page }) => {
  await loginAs(page, PERSONAS.anna, { returnTo: "/me/calendar" });
  await expect(page.getByTestId("calendar-feed-form")).toBeVisible();
});

test("emoji in an announcement's title and text, from the panel to the board", async ({ page }) => {
  await loginAs(page, GORAN, { returnTo: `/clubs/${CLUBS.ikn}/announcements/new` });
  const composer = page.getByTestId("announcement-composer");
  const pick = async (field: string, search: string) => {
    await composer.getByTestId(`emoji-${field}`).click();
    await page.getByTestId("emoji-search").fill(search);
    await page.getByTestId("emoji-option").first().click();
    await expect(page.getByTestId("emoji-panel")).toHaveCount(0);
  };
  const title = composer.getByLabel("Rubrik");
  await title.fill("Hej igen");
  // Where the cursor was.
  await title.evaluate((el: HTMLInputElement) => el.setSelectionRange(3, 3));
  await pick("title", "tummen upp");
  await expect(title).toHaveValue("Hej👍 igen");
  await composer.getByLabel("Text").fill("Vi ses");
  await pick("body", "tummen upp");
  await expect(composer.getByLabel("Text")).toHaveValue("Vi ses👍");
  // A draft: nobody else sees it.
  await composer.getByTestId("draft-announcement").click();
  await expect(page).toHaveURL(/\/announcements\/[0-9a-f-]{36}/);
  await expect(page.getByRole("heading", { name: "Hej👍 igen" })).toBeVisible();
  await expect(page.getByTestId("announcement-body")).toContainText("Vi ses👍");
  await page.getByTestId("delete-announcement").getByRole("button").click();
  await expect(page).toHaveURL(/\/announcements(\?|$)/);
});
