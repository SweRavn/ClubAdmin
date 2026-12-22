// SPDX-License-Identifier: AGPL-3.0-only
// Match documentation on the web (P3.22) on the demo data: IK Norrbacka has
// the sport "Futsal" of its own. Göran, club manager, adds "Kin-ball" with a
// formation he moves with the mouse and the keyboard, takes it away and
// puts it back, and switches playing time off and on. Ahmed, who coaches
// P2012, copies a built-in formation for his team. A parent sees nothing.
import { expect, type Page, test } from "@playwright/test";

import { CLUBS, GROUPS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const RUN = Date.now().toString(36);
const SPORT = `Kin-ball ${RUN}`;
const PAGE = `/clubs/${CLUBS.ikn}/match-formats`;
const sport = (page: Page, name: string) =>
  page.getByTestId("match-format").filter({ has: page.getByRole("heading", { name }) });

test("a club manager adds a sport and a formation", async ({ page }) => {
  await loginAs(page, PERSONAS.goran, { returnTo: PAGE });
  await expect(sport(page, "Futsal")).toContainText("1-2-1");
  await page.getByTestId("match-format-new").click();
  const form = page.locator('form[action="/actions/match-format-create"]');
  await form.locator('[name="name"]').fill(SPORT);
  await form.locator('[name="periodCount"]').fill("3");
  await form.locator('[name="playersOnPitch"]').fill("4");
  // A period in time needs a length: said at the field, and nothing typed is lost.
  await form.getByRole("button").click();
  await expect(form).toContainText("Fyll i fältet.");
  await expect(form.locator('[name="name"]')).toHaveValue(SPORT);
  await form.locator('[name="periodMinutes"]').fill("13");
  await form.getByRole("button").click();
  const added = sport(page, SPORT);
  await expect(added).toContainText("4 spelare på planen, 3 × 13 min");

  await added.getByTestId("match-formation-new").click();
  await page.waitForURL(/match-formats\/formation\?/);
  await page.locator('[name="name"]').fill("Romb");
  for (const [i, name] of ["Bak", "Vänster", "Höger", "Fram"].entries()) {
    await page.locator(`[name="p${i}-name"]`).fill(name);
  }
  // The mouse: the first position to the middle of the pitch.
  await page.getByTestId("formation-pitch").scrollIntoViewIfNeeded();
  const pitch = (await page.getByTestId("formation-pitch").boundingBox())!;
  const mark = (await page.getByTestId("formation-mark-0").boundingBox())!;
  await page.mouse.move(mark.x + mark.width / 2, mark.y + mark.height / 2);
  await page.mouse.down();
  await page.mouse.move(pitch.x + pitch.width / 2, pitch.y + pitch.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('[name="p0-x"]')).toHaveValue("50");
  await expect(page.locator('[name="p0-y"]')).toHaveValue("50");
  // The keyboard: one step right, ten up.
  await page.getByTestId("formation-mark-0").focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Shift+ArrowUp");
  await expect(page.locator('[name="p0-x"]')).toHaveValue("51");
  await expect(page.locator('[name="p0-y"]')).toHaveValue("40");
  await expect(page.getByTestId("formation-mark-0")).toHaveAttribute(
    "aria-label",
    "Bak, 51 procent i sidled, 40 procent i längdled",
  );
  // The numbers move the position too.
  await page.locator('[name="p3-x"]').fill("20");
  await expect(page.getByTestId("formation-mark-3")).toHaveAttribute("aria-label", /20 procent/);
  await page.getByTestId("formation-save").click();
  await page.waitForURL(/match-formats\?saved=1$/);
  const romb = sport(page, SPORT).getByTestId("match-formation");
  await expect(romb).toContainText("Alla klubbens lag");

  // Saved as it was drawn; changed again.
  await romb.getByRole("link", { name: "Ändra uppställning" }).click();
  await expect(page.locator('[name="p0-x"]')).toHaveValue("51");
  await page.locator('[name="name"]').fill("Drake");
  await page.getByTestId("formation-save").click();
  await expect(sport(page, SPORT).getByTestId("match-formation")).toContainText("Drake");
});

test("what is removed can be put back, and playing time switched off and on", async ({ page }) => {
  await loginAs(page, PERSONAS.goran, { returnTo: PAGE, mfa: true });
  const added = sport(page, SPORT);
  const drake = added.getByTestId("match-formation");
  await drake.getByRole("button", { name: "Ta bort från listorna" }).click();
  await expect(drake).toHaveAttribute("data-archived", "true");
  await drake.getByRole("button", { name: "Lägg tillbaka" }).click();
  await expect(drake).toHaveAttribute("data-archived", "false");

  await page.goto(`/clubs/${CLUBS.ikn}/settings`);
  await page.getByTestId("match-playing-time-off").click();
  await expect(page.getByTestId("match-playing-time-off")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("match-playing-time-on").click();
  await expect(page.getByTestId("match-playing-time-on")).toHaveAttribute("aria-pressed", "true");
});

test("a coach copies a formation for the own team only", async ({ page }) => {
  await loginAs(page, PERSONAS.ahmed, { returnTo: `/groups/${GROUPS.iknP2012}` });
  await page.getByTestId("group-match-formats-link").click();
  await expect(page.getByTestId("match-format-new")).toHaveCount(0);
  const seven = sport(page, "Fotboll 7 mot 7");
  await seven.getByRole("link", { name: "Kopiera: 2-3-1" }).click();
  // The built-in one's texts in the coach's language.
  await expect(page.locator('[name="p0-name"]')).toHaveValue("Målvakt");
  await expect(page.locator('[name="groupId"] option')).toHaveCount(1);
  await page.locator('[name="name"]').fill(`Låg ${RUN}`);
  await page.getByTestId("formation-save").click();
  await page.waitForURL(/match-formats\?saved=1$/);
  const own = page.getByTestId("match-formation").filter({ hasText: `Låg ${RUN}` });
  await expect(own).toContainText("P2012");
  await expect(own.getByRole("link", { name: "Ändra uppställning" })).toBeVisible();
});

test("others do not see it", async ({ page }) => {
  await loginAs(page, PERSONAS.anna, { returnTo: `/groups/${GROUPS.iknP2012}` });
  await expect(page.getByTestId("group-match-formats-link")).toHaveCount(0);
  await page.goto(PAGE);
  await expect(page.getByTestId("not-found")).toBeVisible();
});
