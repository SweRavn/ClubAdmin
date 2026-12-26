// SPDX-License-Identifier: AGPL-3.0-only
// Badges on the web (P3.23 part C) on the demo data: Aron leads Spejarna. He
// adds a badge, gives it to two scouts at once and takes one back. Camilla
// sees Sofie's badges on her page, and not who else has them.
import { expect, test } from "@playwright/test";

import { CLUBS, GROUPS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const BADGE = `Paddling ${Date.now().toString(36)}`;
const TROOP = `/groups/${GROUPS.spejarna}`;
const SOFIE = `/people/0199a000-0000-7000-8000-000000000018?clubId=${CLUBS.sjs}`;

test("a badge is added to the club's list", async ({ page }) => {
  await loginAs(page, PERSONAS.aron, { returnTo: `/clubs/${CLUBS.sjs}/badges` });
  await expect(page.getByTestId("badge").filter({ hasText: "Knopar" })).toContainText("pålstek");
  const form = page.getByTestId("new-badge-form");
  await form.locator('[name="name"]').fill(BADGE);
  await form.locator('[name="description"]').fill("Paddlar en kilometer");
  await form.getByTestId("badge-add").click();
  await expect(page.getByTestId("badge").filter({ hasText: BADGE })).toBeVisible();
});

test("given to two at once, by patrol, and one taken back", async ({ page }) => {
  await loginAs(page, PERSONAS.aron, { returnTo: TROOP });
  // The tab has one page: it leads straight there.
  await page.getByTestId("group-tab-match").click();
  const form = page.getByTestId("give-badge-form");
  await form.locator('[name="badgeId"]').selectOption({ label: BADGE });
  await form.getByRole("group", { name: "Räven" }).getByLabel("Sofie Dahl").check();
  await form.getByRole("group", { name: "Bävern" }).getByRole("checkbox").first().check();
  await form.getByTestId("badge-give").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  const have = page.getByTestId("group-badge").filter({ hasText: BADGE });
  await expect(have.getByRole("listitem")).toHaveCount(2);
  const other = have.getByRole("listitem").filter({ hasNotText: "Sofie Dahl" });
  await other.getByRole("button").click();
  await expect(have.getByRole("listitem")).toHaveCount(1);
  await expect(have).toContainText("Sofie Dahl");
});

test("the parent sees the child's badges, and not the group's", async ({ page }) => {
  await loginAs(page, PERSONAS.camilla, { returnTo: SOFIE });
  const badges = page.getByTestId("person-badge");
  await expect(badges).toHaveCount(3);
  await expect(badges.filter({ hasText: BADGE })).toContainText("Paddlar en kilometer");
  await page.goto(TROOP);
  await expect(page.getByTestId("group-tab-match")).toHaveCount(0);
  await page.goto(`${TROOP}/badges`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.getByTestId("group-badges")).toHaveCount(0);
});

test("a badge is no longer used; what was given is taken back", async ({ page }) => {
  await loginAs(page, PERSONAS.aron, { returnTo: `/clubs/${CLUBS.sjs}/badges` });
  const row = page.getByTestId("badge").filter({ hasText: BADGE });
  await row.getByText("Ändra", { exact: true }).click();
  await row.getByTestId("badge-archive").click();
  await expect(row).toContainText("Används inte längre");
  await page.goto(`${TROOP}/badges`);
  await page.getByRole("button", { name: `Ta tillbaka ${BADGE} från Sofie Dahl` }).click();
  await expect(page.getByTestId("group-badge").filter({ hasText: BADGE })).toHaveCount(0);
});
