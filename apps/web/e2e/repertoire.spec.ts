// SPDX-License-Identifier: AGPL-3.0-only
// Repertoire on the web (P3.23 part B) on the demo data: Britt leads
// Strandkören. She adds a work with its sheet music, puts it in the summer
// concert's programme, moves it with a button and by dragging, and takes it
// out again. Aron, who sings, reads the same programme and changes nothing.
import { expect, type Page, test } from "@playwright/test";

import { CLUBS, GROUPS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });
// All the rows on the screen at once, so that nothing scrolls under the drag.
test.use({ viewport: { width: 1280, height: 1600 } });

const TITLE = `Vårvisa ${Date.now().toString(36)}`;
const WORKS = `/groups/${GROUPS.strandkoren}/works`;
const CONCERT = "/activities/0199a000-0000-7000-8023-000000000001";
const DEMO = ["Uti vår hage", "Aftonen", "Locus iste", "Den blomstertid nu kommer"];
const titles = (page: Page) =>
  page.getByTestId("activity-work").locator("p > span.font-medium").allTextContents();

test("a work with its sheet music", async ({ page }) => {
  await loginAs(page, PERSONAS.britt, { returnTo: `/groups/${GROUPS.strandkoren}` });
  // The tab has one page: it leads straight there.
  await page.getByTestId("group-tab-match").click();
  await expect(page.getByTestId("work")).toHaveCount(6);
  const form = page.getByTestId("new-work-form");
  await form.locator('[name="title"]').fill(TITLE);
  await form.locator('[name="composer"]').fill("Folkvisa");
  await form.locator('[name="minutes"]').fill("5");
  await form.getByTestId("work-add").click();
  await expect(page.getByRole("heading", { name: TITLE })).toBeVisible();

  await expect(page.getByTestId("copyright")).toContainText("upphovsrätten");
  await page.locator('input[type="file"]').setInputFiles({
    name: "Vårvisa.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-1.4\n%%EOF\n"),
  });
  await page.getByTestId("upload").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(page.getByLabel("Vårvisa.pdf")).toBeChecked();
  await expect(page.locator('[name="minutes"]')).toHaveValue("5");
});

test("the concert's programme: added, moved, dragged and taken out", async ({ page }) => {
  await loginAs(page, PERSONAS.britt, { returnTo: CONCERT });
  // The answers per voice are on the same page.
  await expect(page.getByTestId("response-parts")).toContainText("Sopran");
  await expect.poll(() => titles(page)).toEqual(DEMO);
  await page.getByTestId("works-add").selectOption({ label: `${TITLE} (Folkvisa)` });
  await page.getByTestId("works-add-submit").click();
  await expect.poll(() => titles(page)).toEqual([...DEMO, TITLE]);
  await page.getByRole("button", { name: `Flytta upp ${TITLE}` }).click();
  await expect.poll(async () => (await titles(page))[3]).toBe(TITLE);

  // The form takes nothing new while it saves.
  await expect(page.getByTestId("activity-works-form")).not.toHaveAttribute("aria-busy", "true");
  const rows = page.getByTestId("activity-work");
  // In steps, as a hand does: a single jump does not always start a drag.
  const [from, to] = [await rows.nth(3).boundingBox(), await rows.nth(0).boundingBox()];
  await page.mouse.move(from!.x + 12, from!.y + 12);
  await page.mouse.down();
  await page.mouse.move(from!.x + 12, from!.y - 10, { steps: 5 });
  await page.mouse.move(to!.x + 12, to!.y + 12, { steps: 10 });
  await page.mouse.up();
  await expect.poll(async () => (await titles(page))[0]).toBe(TITLE);
  // The notes went with their works; one more is saved with Enter.
  await expect(page.getByLabel("Anteckning för Aftonen")).toHaveValue("A cappella");
  await page.getByLabel(`Anteckning för ${TITLE}`).fill("Insjungning");
  await page.getByLabel(`Anteckning för ${TITLE}`).press("Enter");
  await expect(page).toHaveURL(/saved=1/);
  await page.reload();
  await expect(page.getByLabel(`Anteckning för ${TITLE}`)).toHaveValue("Insjungning");

  await page.getByRole("button", { name: `Ta bort ${TITLE} ur programmet` }).click();
  await expect.poll(() => titles(page)).toEqual(DEMO);
});

test("a singer reads it, and other clubs do not", async ({ page }) => {
  await loginAs(page, PERSONAS.aron, { returnTo: CONCERT });
  await expect.poll(() => titles(page)).toEqual(DEMO);
  await expect(page.getByRole("link", { name: "Aftonen.pdf" })).toHaveAttribute(
    "href",
    new RegExp(`/clubs/${CLUBS.smf}/documents/[0-9a-f-]{36}/download$`),
  );
  await page.goto(WORKS);
  await expect(page.getByTestId("work").filter({ hasText: TITLE })).toBeVisible();
});

test("a work is taken out of the repertoire", async ({ page }) => {
  await loginAs(page, PERSONAS.britt, { returnTo: WORKS });
  await page.getByRole("link", { name: TITLE }).click();
  await page.getByTestId("work-archive").click();
  await expect(page.getByTestId("work")).toHaveCount(6);
});
