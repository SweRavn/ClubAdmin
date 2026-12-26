// SPDX-License-Identifier: AGPL-3.0-only
// Questions about personal data (P3.31, ADR 0091) on the demo data: Mikael is
// SVK's contact and opens and answers Erik's question about Maja, Erik reads
// the answer and writes again; a member asks; the managers choose an officer
// and see no case; somebody without an account asks on the public page.

import { expect, type Page, test } from "@playwright/test";

import { axe } from "./helpers.ts";
import { CLUBS, loginAs, PERSONAS } from "./personas.ts";

const PAGE = `/clubs/${CLUBS.svk}/data-protection`;
const ASK = "/c/strandvikens-vk/privacy/ask";

/** No page scrolls sideways or has an accessibility fault, on a phone and on a computer. */
async function looksRight(page: Page, name: string) {
  for (const width of [412, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, `${name} at ${width}`).toBeLessThanOrEqual(0);
    if (process.env.SHOTS) {
      await page.screenshot({ path: `${process.env.SHOTS}/${name}-${width}.png`, fullPage: true });
    }
  }
  expect((await axe(page)).violations, name).toEqual([]);
}

test("the contact opens a question before reading it, and answers", async ({ page }) => {
  await loginAs(page, PERSONAS.mikael, { returnTo: PAGE, mfa: true });
  await expect(page.getByTestId("privacy-case")).toHaveCount(1);
  await expect(page.getByTestId("privacy-case")).toContainText("Inte öppnad");
  await looksRight(page, "contact-list");
  await page.getByTestId("privacy-case").getByRole("link").click();
  await expect(page.getByTestId("privacy-asker")).toContainText("Erik Johansson");
  await expect(page.getByTestId("privacy-messages")).toHaveCount(0);
  await looksRight(page, "contact-not-opened");
  await page.getByTestId("privacy-open").click();
  await expect(page.getByTestId("privacy-messages")).toContainText("Majas födelsedag är fel");
  await looksRight(page, "contact-opened");
  await page.getByTestId("privacy-answer").fill("Tack! Nu är den rättad.");
  await page.getByTestId("privacy-send").click();
  await expect(page.getByTestId("privacy-messages")).toContainText("Nu är den rättad");
  await page.goto(PAGE);
  await expect(page.getByTestId("privacy-case")).toHaveCount(0);
  await page.getByTestId("privacy-state-answered").click();
  await expect(page.getByTestId("privacy-case")).toHaveCount(2);
});

test("the guardian reads the answer without a name, and writes again", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: "/me/privacy" });
  await page.getByTestId("open-privacy-questions").click();
  await expect(page.getByTestId("my-privacy-cases")).toContainText("Du har fått svar");
  await looksRight(page, "member-list");
  await page.getByTestId("my-privacy-cases").getByRole("link").first().click();
  const conversation = page.getByTestId("privacy-messages");
  await expect(conversation).toContainText("Nu är den rättad");
  await expect(conversation).not.toContainText("Mikael");
  await looksRight(page, "member-case");
  await page.getByTestId("privacy-text").fill("Den är fortfarande fel.");
  await page.getByTestId("privacy-write").click();
  await expect(conversation).toContainText("Den är fortfarande fel.");
  await expect(page.getByTestId("my-privacy-status")).toContainText("Du får svar senast");
});

test("a member asks from the club's privacy notice", async ({ page }) => {
  await loginAs(page, PERSONAS.johan, { returnTo: `/clubs/${CLUBS.svk}/privacy` });
  await page.getByTestId("ask-about-data").click();
  await looksRight(page, "member-ask");
  await page.getByTestId("privacy-kind").selectOption("access");
  await page.getByTestId("privacy-text").fill("Vem ser min adress? <b>Hej</b>");
  await page.getByTestId("privacy-ask").click();
  await expect(page).toHaveURL(/\/me\/privacy\/questions\/[^/]+\/[^/]+$/);
  await expect(page.getByTestId("privacy-messages")).toContainText("<b>Hej</b>");
});

test("the managers choose an officer, and see no question of the contact", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: PAGE, mfa: true });
  await expect(page.getByTestId("privacy-case")).toHaveCount(0);
  await expect(page.getByTestId("privacy-contact")).toContainText("Mikael Lindqvist");
  await page.getByTestId("privacy-officer").click();
  await expect(page.getByTestId("privacy-contact")).toContainText("Dataskyddsombud");
  await looksRight(page, "manager");
  await page.getByTestId("privacy-officer").click();
  await expect(page.getByTestId("privacy-contact")).toContainText("Dataskyddskontakt");
});

test("somebody without an account asks on the public page", async ({ page, context }) => {
  await context.clearCookies();
  await page.goto("/c/strandvikens-vk/privacy");
  await page.getByTestId("public-privacy-link").click();
  await expect(page).toHaveURL(new RegExp(ASK));
  await looksRight(page, "public-form");
  const form = page.getByTestId("public-privacy-form");
  await form.locator('input[type="email"]').fill("utomstaende@example.test");
  await form.locator("textarea").fill("Finns det någon bild på mig?");
  await page.getByTestId("public-privacy-send").click();
  await expect(page.getByTestId("public-privacy-sent")).toContainText("Spara referensen");
  expect(page.url()).not.toContain("utomstaende");
  await looksRight(page, "public-sent");
  expect(await context.cookies()).toEqual([]);

  await loginAs(page, PERSONAS.mikael, { returnTo: PAGE, mfa: true });
  await page
    .getByTestId("privacy-case")
    .filter({ hasText: "Någon utan konto" })
    .first()
    .getByRole("link")
    .click();
  await expect(page.getByTestId("privacy-email")).toHaveCount(0);
  await page.getByTestId("privacy-open").click();
  await expect(page.getByTestId("privacy-email")).toContainText("utomstaende@example.test");
  await looksRight(page, "contact-outsider");
});
