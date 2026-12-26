// SPDX-License-Identifier: AGPL-3.0-only
// The forms of a sport and their rules (P3.24) on the demo data: Erik's
// F2017 plays levels 5 and 6 of volleyball. A guardian reads and searches the
// card; Erik chooses the team's forms; Anna makes a team with its sport and
// form, and writes the club's words.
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
  await expect(page.getByTestId("rule-card")).toContainText("4 mot 4 nivå 6");
});

test("a coach chooses level 6, and rules, match and group follow", async ({ page }) => {
  const team = `/groups/${GROUPS.svkF2017}`;
  await loginAs(page, PERSONAS.erik, { returnTo: team });
  const line = page.getByTestId("group-activity-profile");
  await expect(line).toContainText("Volleyboll, 4 mot 4 nivå 5, 4 mot 4 nivå 6");
  await page.getByTestId("group-profile-link").click();
  await page.waitForURL(/\/profile$/);
  const forms = page.getByTestId("team-form");
  const five = page.getByTestId("group-form-volleyball_4v4_5");
  const six = page.getByTestId("group-form-volleyball_4v4_6");
  await expect(six).toHaveAttribute("aria-pressed", "true");
  // One tap takes level 5 away; level 6 is what a match suggests.
  await five.click();
  await expect(forms).toHaveCount(1);
  await expect(forms.first()).toContainText("4 mot 4 nivå 6");
  await expect(page.getByTestId("group-has-rules")).toContainText("4 mot 4 nivå 6");
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations).toEqual([]);

  await page.getByTestId("group-has-rules").getByRole("link").click();
  await expect(page.getByTestId("rule-card")).toContainText("4 mot 4 nivå 6");
  await page.goto("/activities/0199a000-0000-7000-8022-000000000004");
  await expect(page.getByTestId("activity-rules-link")).toContainText("4 mot 4 nivå 6");
  await page.goto(team);
  await expect(line).toContainText("Volleyboll, 4 mot 4 nivå 6");

  // As it was: level 5 again, and first.
  await page.goto(`${team}/profile`);
  await five.click();
  await expect(forms).toHaveCount(2);
  await page.getByTestId("team-form-first").click();
  await expect(forms.first()).toContainText("4 mot 4 nivå 5");
});

test("a new team is made with its sport and form in one choice", async ({ page }) => {
  await loginAs(page, PERSONAS.anna, { returnTo: `/clubs/${CLUBS.svk}/groups/new?kind=team` });
  await page.getByTestId("group-name").fill(`Nivå sex ${Date.now().toString(36)}`);
  await page.getByTestId("group-activity").selectOption({ label: "Volleyboll, 4 mot 4 nivå 6" });
  await page.getByTestId("group-create").click();
  await page.waitForURL(/\/groups\/[0-9a-f-]{36}/);
  const team = /\/groups\/[0-9a-f-]{36}/.exec(page.url())![0];
  await page.goto(team);
  const line = page.getByTestId("group-activity-profile");
  await expect(line).toContainText("Volleyboll, 4 mot 4 nivå 6");

  // Another sport: the page says that the forms go, and they do.
  await page.goto(`${team}/profile`);
  await expect(page.getByTestId("group-forms-replaced")).toContainText("4 mot 4 nivå 6");
  await page.getByTestId("group-profile-football").click();
  await expect(page.getByTestId("group-profile-now")).toHaveText("Nu: Fotboll");
  await expect(page.getByTestId("team-form")).toHaveCount(0);
  await expect(page.getByTestId("group-form-football_7")).toBeVisible();

  // A sport that is not in the list has its name from here.
  await page.getByTestId("group-own-sport").getByRole("textbox").fill("Judo");
  await page.getByTestId("group-own-sport").getByRole("button").click();
  await expect(page.getByTestId("group-profile-now")).toContainText("Judo");
  await expect(page.getByTestId("group-sport-missing")).toHaveCount(0);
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
