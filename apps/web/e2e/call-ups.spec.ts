// SPDX-License-Identifier: AGPL-3.0-only
// Call-ups across groups (P2.10) on the demo data in SVK F2017: Sara sees
// that Alva's call-up to the practice match was taken back, with the
// reason; Erik sees the guests, the revocation and calls up one more
// player from Minivolley; the Tuesday series has its own call-up with Elsa
// left out of next week's session; "Lägg till gäst" picks the guest role.

import { expect, test } from "@playwright/test";

import { GROUPS, loginAs, PERSONAS } from "./personas.ts";

const FRIENDLY_MATCH = "0199a000-0000-7000-8015-000000000015";
const REASON = "Vi är för många till matchen";

test("a guardian sees the call-up taken back, with the reason", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: "/?weeks=4" });
  await expect(page.getByTestId("agenda-revoked").first()).toContainText(REASON);
  await page.goto(`/activities/${FRIENDLY_MATCH}`);
  const revoked = page.getByTestId("activity-revoked");
  await expect(revoked).toContainText("Kallelsen återkallades");
  await expect(revoked).toContainText(REASON);
  await expect(revoked).toContainText("Erik");
});

test("the leader calls up a player from another group after the call-up went out", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `/activities/${FRIENDLY_MATCH}/invitees` });
  await expect(page.getByTestId("invitees-sent")).toContainText("Kallelsen gick ut");
  await expect(page.getByTestId("invitee-guest").first()).toContainText("Minivolley");
  await expect(page.getByTestId("invitees-revocations")).toContainText(REASON);
  // Removing someone now asks for a reason.
  await expect(page.getByTestId("invitees-reason")).toBeVisible();

  await page.getByTestId("invitees-q").fill("a");
  await page.getByTestId("invitees-search").getByRole("button").click();
  const other = page.getByTestId("invitees-other").filter({ hasText: "Minivolley" }).first();
  await expect(other).toBeVisible();
  const guests = await page.getByTestId("invitee-guest").count();
  await other.getByTestId("invitees-call").click();
  await expect(page.getByTestId("notice")).toContainText("Kallelsen sparades");
  await expect(page.getByTestId("invitee-guest")).toHaveCount(guests + 1);
});

test("the Tuesday series has its own call-up with an exception next week", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `/groups/${GROUPS.svkF2017}` });
  // A session of the Tuesday series (titled just "Träning").
  await page
    .getByRole("listitem")
    .filter({ has: page.getByRole("heading", { name: /^tisdag/ }) })
    .locator('a[href^="/activities/"]', { hasText: /^Träning$/ })
    .first()
    .click();
  await page.getByTestId("activity-recurrence").getByRole("link").click();
  await page.getByTestId("series-invitees-link").click();
  await expect(page.getByTestId("series-invitees-selected")).toBeChecked();
  const grid = page.getByTestId("series-grid");
  await expect(grid).toBeVisible();
  await expect(grid.getByRole("row", { name: /Elsa/ })).toContainText("–");
});

test("adding a guest to the team picks the guest role", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `/groups/${GROUPS.svkF2017}` });
  await page.getByTestId("group-add-guest").click();
  await expect(page.getByTestId("member-role").locator("option:checked")).toHaveText("Gästspelare");
});
