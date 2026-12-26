// SPDX-License-Identifier: AGPL-3.0-only
// The forms of a sport and their rules (P3.24) on the demo data: Erik's
// F2017 plays levels 5 and 4 of volleyball. A guardian reads and searches the
// card; Erik changes the team's forms; Anna writes the club's words.
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { CLUBS, GROUPS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const NOTE = `Vi räknar själva. ${Date.now().toString(36)}`;

test("a guardian finds a rule from the match", async ({ page }) => {
  await loginAs(page, PERSONAS.mikael, {
    returnTo: "/activities/0199a000-0000-7000-8022-000000000004",
  });
  await page.getByTestId("activity-rules-link").click();
  await expect(page.getByTestId("rule-card")).toContainText("4 mot 4 nivå 5");
  await expect(page.getByTestId("rule-facts")).toContainText("200 cm");
  await expect(page.getByTestId("rule-note")).toBeVisible();
  await expect(page.getByTestId("rule-note-edit")).toHaveCount(0);
  await expect(page.getByTestId("team-form-remove")).toHaveCount(0);
  await expect(page.getByTestId("rule-source")).toContainText("Kontrollerad");

  await page.getByRole("searchbox").fill("studsa");
  await page.getByRole("searchbox").press("Enter");
  await expect(page.getByTestId("rules-bounce")).toBeVisible();
  await expect(page.getByTestId("rules-winning")).toHaveCount(0);
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);

  // The team's other form, a tap away.
  await page.getByTestId("team-form").nth(1).getByRole("link").click();
  await expect(page.getByTestId("rule-card")).toContainText("4 mot 4 nivå 4");
  await expect(page.getByTestId("rules-winning")).toContainText("medalj");
});

test("a coach adds a form, makes it the first and takes it away", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `/groups/${GROUPS.svkF2017}` });
  await page.getByTestId("group-rules-link").click();
  const forms = page.getByTestId("team-form").getByRole("link");
  await expect(forms).toHaveText(["4 mot 4 nivå 5", "4 mot 4 nivå 4"]);
  await page.getByTestId("team-form-new").click();
  await page.getByLabel("Välj spelform").selectOption({ label: "Juniorbeach nivå 4" });
  await page.getByRole("button", { name: "Lägg till" }).click();
  await expect(forms).toHaveCount(3);
  await page.getByTestId("team-form-first").last().click();
  await expect(forms.first()).toHaveText("Juniorbeach nivå 4");
  await page.getByTestId("team-form-remove").first().click();
  await expect(forms).toHaveText(["4 mot 4 nivå 5", "4 mot 4 nivå 4"]);
});

test("a club manager writes the club's words on a card", async ({ page }) => {
  await loginAs(page, PERSONAS.anna, { returnTo: `/clubs/${CLUBS.svk}/match-formats` });
  await page.getByRole("link", { name: "Regler: 4 mot 4 nivå 6" }).click();
  await expect(page.getByTestId("rule-note")).toHaveCount(0);
  await page.getByTestId("rule-note-edit").click();
  await page.locator('textarea[name="note"]').fill(NOTE);
  await page.getByRole("button", { name: "Spara tillägget" }).click();
  await expect(page.getByTestId("rule-note")).toContainText(NOTE);
  // Saved: the box is closed again (ADR 0055, rule 10).
  await expect(page.locator('textarea[name="note"]')).toBeHidden();
  await page.getByTestId("rule-note-edit").click();
  await page.locator('textarea[name="note"]').fill("");
  await page.getByRole("button", { name: "Spara tillägget" }).click();
  await expect(page.getByTestId("rule-note")).toHaveCount(0);
});
