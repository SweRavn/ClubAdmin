// SPDX-License-Identifier: AGPL-3.0-only
// Short forms (P3.33 part D, ADR 0055 and 0035): a new activity needs a day,
// a time and a place; a series shows the chosen repetition; cancelling says
// how many are told; "Change role" by the name; "Done" in attendance tells
// the parents. On a phone, and the forms without JavaScript too.

import { expect, type Page, test } from "@playwright/test";

import { CLUBS, GROUPS, loginAs, PERSONAS } from "./personas.ts";

test.use({ viewport: { width: 412, height: 900 } });

const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
const more = (page: Page) => page.getByTestId("activity-more");

for (const javaScriptEnabled of [true, false]) {
  test.describe(javaScriptEnabled ? "with JavaScript" : "without JavaScript", () => {
    test.use({ javaScriptEnabled });

    test("a new activity shows only what it needs", async ({ page }) => {
      await loginAs(page, PERSONAS.karin, {
        returnTo: `/groups/${GROUPS.iknF2015}/activities/new`,
      });
      const form = page.getByTestId("new-activity-form");
      const kind = page.getByTestId("activity-kind");
      await kind.selectOption("training");
      await expect(more(page)).not.toHaveAttribute("open");
      const seen = form.locator("input:visible, select:visible, textarea:visible");
      // Kind, day, start, end and place.
      await expect(seen).toHaveCount(5);
      await expect(page.getByTestId("activity-opponent")).toBeHidden();
      await kind.selectOption("match");
      await expect(page.getByTestId("activity-opponent")).toBeVisible();
      await kind.selectOption("training");
      const place = page.getByTestId("activity-locationId");
      await expect(page.getByTestId("activity-locationText")).toBeHidden();
      await place.selectOption("other");
      await page.getByTestId("activity-locationText").fill("Skogen");
      await page.getByTestId("activity-date").fill(day(12));
      await page.getByTestId("activity-startTime").fill("17:00");
      await page.getByTestId("activity-endTime").fill("18:00");
      await page.getByTestId("activity-create").click();
      await page.waitForURL(/\/activities\/.*saved=1/);
      await expect(page.getByTestId("activity-details")).toContainText("Skogen");
    });

    test("a series shows the fields of the chosen repetition", async ({ page }) => {
      await loginAs(page, PERSONAS.karin, { returnTo: `/groups/${GROUPS.iknF2015}/series/new` });
      const parts = ["series-weekly", "series-by-rule", "series-monthly"] as const;
      const shown = async (...ids: string[]) => {
        for (const id of parts) {
          await expect(page.getByTestId(id)).toBeVisible({ visible: ids.includes(id) });
        }
      };
      const repeats = page.getByTestId("series-freq");
      await shown("series-weekly");
      await repeats.selectOption("daily");
      await shown("series-by-rule");
      await repeats.selectOption("monthly");
      await shown("series-by-rule", "series-monthly");
    });
  });
}

test("a refused field under More choices is shown", async ({ page }) => {
  await loginAs(page, PERSONAS.karin, { returnTo: `/groups/${GROUPS.iknF2015}/activities/new` });
  await page.getByTestId("activity-date").fill(day(12));
  await page.getByTestId("activity-startTime").fill("17:00");
  await page.getByTestId("activity-endTime").fill("18:00");
  await more(page).locator("summary").first().click();
  await page.getByTestId("respond-by-date").fill(day(13));
  await page.getByTestId("respond-by-time").fill("18:00");
  await more(page).locator("summary").first().click();
  await page.getByTestId("activity-create").click();
  await expect(page.getByTestId("form-error")).toBeVisible();
  await expect(more(page)).toHaveAttribute("open");
  await expect(page.getByTestId("respond-by-date")).toBeVisible();
});

test("a member's role is changed by the name, and back", async ({ page }) => {
  await loginAs(page, PERSONAS.karin, { returnTo: `/groups/${GROUPS.iknP2012}/members` });
  const change = async (to: RegExp) => {
    await page.getByRole("link", { name: /^Ändra roll: Göran Lund/ }).click();
    const choice = page.getByTestId("change-role-choice");
    const option = choice.locator("option").filter({ hasText: to });
    await choice.selectOption(await option.first().getAttribute("value"));
    await page.getByTestId("change-role-save").click();
    await page.waitForURL(/member=changed/);
    await expect(page.getByTestId("notice")).toHaveText("Rollen är ändrad.");
  };
  const row = page.locator("li").filter({ hasText: "Göran Lund" });
  await change(/^Lagledare/);
  await expect(row.first()).toContainText("Lagledare");
  await change(/^Assisterande tränare/);
  await expect(row.first()).toContainText("Assisterande tränare");
});

test("Done tells the parents once, and that the child came after all", async ({ page }) => {
  await loginAs(page, PERSONAS.karin, { returnTo: `/groups/${GROUPS.iknF2015}/activities/new` });
  const stockholm = (ms: number) =>
    new Date(ms).toLocaleString("sv-SE", { timeZone: "Europe/Stockholm" });
  const [date = "", time = ""] = stockholm(Date.now() - 60_000).split(" ");
  const [endDate, endTime = ""] = stockholm(Date.now() + 3_600_000).split(" ");
  await page.getByTestId("activity-kind").selectOption("match");
  await page.getByTestId("activity-date").fill(date);
  await page.getByTestId("activity-startTime").fill(time.slice(0, 5));
  await page.getByTestId("activity-endTime").fill(endDate === date ? endTime.slice(0, 5) : "23:59");
  await page.getByTestId("activity-create").click();
  await page.waitForURL(/\/activities\/.*saved=1/);
  await page.goto(`${new URL(page.url()).pathname}/attendance`);
  await expect(page.locator("form[data-tapped]")).toBeVisible();

  const maja = page.getByTestId("attendance-row").filter({ hasText: PERSONAS.maja.name });
  const mark = (status: string) =>
    maja.locator("label").filter({ has: page.getByTestId(`mark-${status}`) });
  const tells = page.getByTestId("attendance-done-tells");
  await expect(tells).toContainText("Ingen förälder behöver få veta något nu.");
  await mark("absent").click();
  await expect(tells).toContainText("föräldrarna till 1 barn");
  await page.getByTestId("attendance-done").click();
  await expect(page.getByTestId("notice")).toContainText("Klart. Föräldrarna till 1 barn");
  await expect(tells).toContainText("har redan fått veta");
  // Pressed at once after a tap: the tap is saved first.
  await mark("present").click();
  await page.getByTestId("attendance-done").click();
  await expect(page.getByTestId("notice")).toContainText("barnet kom ändå");
});

test("the club's setting is one tap", async ({ page }) => {
  await loginAs(page, PERSONAS.karin, {
    returnTo: `/clubs/${CLUBS.ikn}/settings`,
    mfa: true,
  });
  const [on, off] = [
    page.getByTestId("absence-notices-on"),
    page.getByTestId("absence-notices-off"),
  ];
  await expect(on).toHaveAttribute("aria-pressed", "true");
  await off.click();
  await expect(off).toHaveAttribute("aria-pressed", "true");
  await on.click();
  await expect(on).toHaveAttribute("aria-pressed", "true");
});
