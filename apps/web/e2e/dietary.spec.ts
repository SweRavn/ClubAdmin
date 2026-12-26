// SPDX-License-Identifier: AGPL-3.0-only
// Dietary choices and allergies (P3.4) on the demo data: Anna records
// Elsa's severe nut allergy with the consent; Erik sees SVK F2017's counts
// (Alva vegetarian, Maja's severe milk allergy) and who has which, and
// Höstcupen's kitchen list (it serves food); Sara sees what it shows of Alva.

import { expect, test } from "@playwright/test";

import { GROUPS, loginAs, openInGroup, PERSONAS } from "./personas.ts";

test("a guardian records a child's severe allergy with the consent", async ({ page }) => {
  await loginAs(page, PERSONAS.anna, { returnTo: "/me/dietary" });
  // By ID: the demo also has Elsa's unmerged duplicate.
  const card = (personId: string) =>
    page.locator(`[data-testid="dietary-person"][data-person-id="${personId}"]`);
  const elsa = card(PERSONAS.elsa.id);
  await elsa.getByTestId("dietary-nut_allergy").check();
  await elsa.getByTestId("dietary-severe-nut_allergy").check();
  await elsa.getByTestId("dietary-note").fill("Adrenalinpenna i väskan");
  await elsa.getByTestId("dietary-consent").check();
  await elsa.getByTestId("dietary-save").click();
  await expect(page.getByTestId("notice")).toContainText("sparade");
  await expect(card(PERSONAS.elsa.id).getByTestId("dietary-current")).toContainText(
    "Nötallergi (svår)",
  );
  // Oskar (14) records his own: Anna sees them but cannot change them.
  const oskar = card(PERSONAS.oskar.id);
  await expect(oskar.getByTestId("dietary-form")).toHaveCount(0);
  await expect(oskar.getByTestId("dietary-current")).toContainText("Nötallergi (svår)");
});

test("the coach sees the team's counts and who has which", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `/groups/${GROUPS.svkF2017}` });
  await openInGroup(page, "members", "dietary");
  await expect(page.getByTestId("dietary-count-vegetarian")).toContainText("1");
  await expect(page.getByTestId("dietary-count-milk_allergy")).toContainText("1 svår");
  await expect(page.getByTestId("dietary-table")).toContainText("Alva");
  await expect(page.getByTestId("dietary-table")).toContainText("Mjölkproteinallergi (svår)");
  await expect(page.getByTestId("dietary-export")).toHaveAttribute(
    "href",
    `/api/v1/groups/${GROUPS.svkF2017}/dietary/export`,
  );
});

test("the cup serves food: the family sees what the organiser sees, the organiser the kitchen list", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.sara, { returnTo: `/groups/${GROUPS.svkF2017}` });
  const openCup = () =>
    page.getByTestId("group-events").getByRole("link", { name: "Höstcupen i Strandviken" }).click();
  await openCup();
  await expect(page.getByTestId("event-dietary-mine").first()).toContainText("Vegetarian");
  await loginAs(page, PERSONAS.erik, { returnTo: `/groups/${GROUPS.svkF2017}` });
  await openCup();
  await page.getByTestId("event-dietary").click();
  await expect(page.getByTestId("dietary-count-vegetarian")).toContainText("1");
  await expect(page.getByTestId("dietary-table")).toContainText("Alva");
});
