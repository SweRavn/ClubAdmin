// SPDX-License-Identifier: AGPL-3.0-only
// Match documentation on the web (P3.22) on the demo data: IK Norrbacka has
// the sport "Futsal" of its own. Göran, club manager, adds "Kin-ball" with a
// formation he moves with the mouse and the keyboard, takes it away and
// puts it back, and switches playing time off and on. Ahmed, who coaches
// P2012, copies a built-in formation for his team; he corrects a finished match's
// timeline, writes a note and sees the season. A parent sees nothing.
import { expect, type Page, test } from "@playwright/test";

import { CLUBS, GROUPS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const RUN = Date.now().toString(36);
const SPORT = `Kin-ball ${RUN}`;
const PAGE = `/clubs/${CLUBS.ikn}/match-formats`;
/** The demo's latest finished match (apps/api/src/seed/steps/matches.ts). */
const MATCH = "/activities/0199a000-0000-7000-8022-000000000002";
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
  await page.getByTestId("match-score-off").click();
  await expect(page.getByTestId("match-score-off")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("match-score-on").click();
  await expect(page.getByTestId("match-score-on")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("match-notes-off").click();
  await expect(page.getByTestId("match-notes-off")).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("match-playing-time-on")).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("match-notes-on").click();
  await expect(page.getByTestId("match-notes-on")).toHaveAttribute("aria-pressed", "true");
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

test("a coach corrects a finished match, and the playing time follows", async ({ page }) => {
  await loginAs(page, PERSONAS.ahmed, { returnTo: MATCH });
  await page.getByTestId("activity-match-link").click();
  await page.waitForURL(/\/match$/);
  const played = page.getByTestId("match-played");
  const line = page
    .getByTestId("match-log-line")
    .filter({ hasText: "In: " })
    .filter({ hasNotText: "Före" })
    .first();
  const before = await played.innerText();
  await line.getByTestId("match-correct").click();
  // A time that is none: said at the field, and nothing is changed.
  await line.locator('[name="time"]').fill("halv");
  await line.getByRole("button", { name: "Spara tiden" }).click();
  await expect(line).toContainText("Skriv tiden som minuter och sekunder");
  await line.locator('[name="time"]').fill(`3:${String(new Date().getSeconds()).padStart(2, "0")}`);
  await line.getByRole("button", { name: "Spara tiden" }).click();
  await expect(page.getByText("Tidslinjen är rättad.")).toBeVisible();
  await expect(line).toContainText("Rättad");
  await expect.poll(() => played.innerText()).not.toBe(before);
});

test("a coach takes a goal away, and the result follows", async ({ page }) => {
  await loginAs(page, PERSONAS.ahmed, { returnTo: `${MATCH}/match` });
  await expect(page.getByTestId("match-score")).toHaveText("2–1");
  const goals = page.getByTestId("match-log-line").filter({ hasText: "Vårt lag: +1" });
  await expect(goals).toHaveCount(2);
  await goals.last().getByTestId("match-correct").click();
  await goals.last().getByRole("button", { name: "Ta bort händelsen" }).click();
  await expect(page.getByTestId("match-score")).toHaveText("1–1");
  await expect(goals).toHaveCount(1);
});

test("a coach writes, shares and deletes a note", async ({ page }) => {
  await loginAs(page, PERSONAS.ahmed, { returnTo: `${MATCH}/match` });
  const text = `Öva hörnor ${RUN}`;
  const form = page.getByTestId("match-note-new");
  await form.locator("textarea").fill(text);
  await form.getByRole("button").click();
  const note = page.getByTestId("match-note").filter({ hasText: text });
  await expect(note).toContainText("Bara du ser den.");
  await expect(form.locator("textarea")).toHaveValue("");
  await note.getByTestId("match-note-edit").click();
  await note.getByTestId("match-note-share").click();
  await expect(note).toContainText("Delad med lagets tränare");
  await note.getByRole("button", { name: "Ta bort" }).click();
  await expect(note).toHaveCount(0);
});

test("a coach sees the season's playing time", async ({ page }) => {
  await loginAs(page, PERSONAS.ahmed, { returnTo: `/groups/${GROUPS.iknP2012}` });
  await page.getByTestId("group-playing-time-link").click();
  await expect(page.getByTestId("season-players").locator("tbody tr").first()).toBeVisible();
  const period = page.getByTestId("season-period");
  await period.locator('[name="from"]').fill("2020-01-01");
  await period.locator('[name="to"]').fill("2020-12-31");
  await period.getByRole("button").click();
  await expect(page.getByTestId("season-matches")).toContainText("Inga dokumenterade matcher");
});

test("others do not see it", async ({ page }) => {
  await loginAs(page, PERSONAS.anna, { returnTo: `/groups/${GROUPS.iknP2012}` });
  await expect(page.getByTestId("group-match-formats-link")).toHaveCount(0);
  await expect(page.getByTestId("group-playing-time-link")).toHaveCount(0);
  await page.goto(PAGE);
  await expect(page.getByTestId("not-found")).toBeVisible();
  await page.goto(`${MATCH}/match`);
  await expect(page.getByTestId("not-found")).toBeVisible();
});
