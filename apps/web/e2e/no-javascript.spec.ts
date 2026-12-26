// SPDX-License-Identifier: AGPL-3.0-only
// Without client JavaScript (ADR 0055, rule 8): pages arrive whole, with their
// heading and forms, and a form that is sent takes effect. Nothing may wait in
// a streamed part, which only a script can move into place.

import { expect, type Page, test } from "@playwright/test";

import { CLUBS, firstUpcoming, GROUPS, loginAs, PERSONAS } from "./personas.ts";

test.use({ javaScriptEnabled: false });

/** Pages to read and choose on, without a form of their own. */
const NO_FORM = /\/(members|rules)(\?|$)/;

/** The page's own heading and a form are there to see, and nothing is hidden for a script. */
async function expectWhole(page: Page, path: string) {
  const main = page.getByRole("main");
  await expect(main.getByRole("heading", { level: 1 }), path).toHaveCount(1);
  await expect(main.getByRole("heading", { level: 1 }), path).toBeVisible();
  if (!NO_FORM.test(path)) {
    await expect(main.locator("form").filter({ visible: true }).first(), path).toBeVisible();
  }
  // React's streamed parts: `<div hidden id="S:0">`, and the placeholders they replace.
  await expect(page.locator('div[hidden][id^="S:"], template[id^="B:"]'), path).toHaveCount(0);
}

test("pages show their heading and forms without JavaScript", async ({ page }) => {
  await loginAs(page, PERSONAS.erik);
  for (const path of [
    "/",
    "/me/profile",
    `/clubs/${CLUBS.svk}/training`,
    `/groups/${GROUPS.svkF2017}`,
    // The roster in several pages: the first one is in the page.
    `/groups/${GROUPS.svkF2017}/members?limit=10`,
    `/groups/${GROUPS.svkF2017}/activities`,
    `/groups/${GROUPS.svkF2017}/manage`,
    `/groups/${GROUPS.svkF2017}/edit`,
    `/groups/${GROUPS.svkF2017}/profile`,
    `/groups/${GROUPS.svkF2017}/rules`,
    `/groups/${GROUPS.svkF2017}/activities/new`,
  ]) {
    await page.goto(path);
    await expectWhole(page, path);
  }
  // All who are in the group's first page, without a script.
  await page.goto(`/groups/${GROUPS.svkF2017}/members?limit=10`);
  await expect(page.getByTestId("group-members").locator("[data-person-id]")).toHaveCount(10);
  // The user menu needs JavaScript: "Min profil" links to all of it.
  await page.goto("/me");
  expect(new URL(page.url()).pathname).toBe("/me/profile");
  await expect(page.getByTestId("my-pages").getByRole("link")).toHaveCount(12);
  // An activity of the group, reached by its link.
  await page.goto(`/groups/${GROUPS.svkF2017}`);
  const item = await firstUpcoming(page.getByTestId("group-calendar").getByTestId("agenda-item"));
  await item.getByRole("link").first().click();
  await page.waitForURL(/\/activities\//);
  await expectWhole(page, "an activity");
  // What only a script can do is not offered (ADR 0055, rule 11).
  await page.goto(`/clubs/${CLUBS.svk}`);
  await expect(page.getByTestId("copy-button").first()).toBeHidden();
});

test("a page that does not exist, or has moved, answers so", async ({ page }) => {
  await loginAs(page, PERSONAS.erik);
  const missing = await page.goto("/groups/0199a000-0000-7000-8002-00000000ffff");
  expect(missing?.status()).toBe(404);
  await page.goto("/schedule?weeks=4");
  expect(new URL(page.url()).pathname).toBe("/");
});

test("a form sent without JavaScript is saved", async ({ page }) => {
  const phone = page.getByTestId("contact-phone");
  await loginAs(page, PERSONAS.erik, { returnTo: "/me/profile" });
  const before = await phone.inputValue();
  const save = async (value: string) => {
    await phone.fill(value);
    await page.getByTestId("contact-save").click();
    await expect(page.getByTestId("notice")).toBeVisible();
    // Read again from the server, not from the form that was sent.
    await page.goto("/me/profile");
    await expect(phone).toHaveValue(value);
  };
  await save("+46 70 174 06 97");
  // Back to the demo number for the tests that follow.
  await save(before);
});

test("attendance and an answer without JavaScript", async ({ page }) => {
  const attendance = "/activities/0199a000-0000-7000-8015-000000000001/attendance";
  await loginAs(page, PERSONAS.erik, { returnTo: attendance });
  const last = page.getByTestId("attendance-row").last();
  await last
    .locator("label")
    .filter({ has: page.getByTestId("mark-present") })
    .click();
  await page.getByTestId("attendance-save").click();
  await expect(page.getByTestId("notice")).toHaveText("Närvaron sparades.");
  await page.goto(attendance);
  await expect(last.getByTestId("mark-present")).toBeChecked();

  await page.goto("/?weeks=4");
  const mine = page.getByTestId(`response-${PERSONAS.erik.id}`);
  const item = await firstUpcoming(page.getByTestId("agenda-item").filter({ has: mine }));
  await item.locator(mine).getByTestId("response-attending").click();
  await expect(page.getByTestId("notice")).toBeVisible();
});
