// SPDX-License-Identifier: AGPL-3.0-only
// Messages to the clubs (P3.26 part C, ADR 0084) on the demo data: the
// operator writes a security message to one club, sees who gets it and sends
// it; the club's manager confirms; the operator sees that the club has, never
// who. Then somebody without the capability gets nowhere.
import { expect, test } from "@playwright/test";

import { loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const TITLE = "Trinn to for alle";
let messageId = "";

test("the operator writes to one club, reads it through and sends it", async ({ page }) => {
  await loginAs(page, PERSONAS.operator, { returnTo: "/ops/messages", mfa: true });
  // The seed's message: every club but one has confirmed.
  await expect(page.getByTestId("ops-message").first()).toContainText("har bekräftat");
  await expect(page.getByTestId("ops-contact-list")).toContainText("skrivs inte");
  // The template for an incident is there, in every language.
  await page.goto("/ops/messages/new?template=incident");
  await expect(page.locator("[name='title.nb']")).toHaveValue(/\[dato\]/);

  await page.goto("/ops/messages/new");
  await page.getByRole("radio", { name: /^Säkerhet/ }).check();
  await page.getByRole("radio", { name: /^Bara några/ }).check();
  await page.locator("[name='title.sv']").fill("Tvåstegsverifiering för alla");
  await page.locator("[name='body.sv']").fill("Slå på **tvåstegsverifiering**.");
  await page.locator("[name='title.nb']").fill(TITLE);
  await page.locator("[name='body.nb']").fill("Slå på **totrinnsverifisering**.");
  await page.getByRole("button", { name: "Spara utkastet" }).click();
  await expect(page.getByTestId("notice")).toHaveText("Utkastet är sparat.");
  messageId = /\/ops\/messages\/([0-9a-f-]{36})/.exec(page.url())![1]!;
  const clubs = page.getByTestId("ops-message-clubs");
  await clubs.getByLabel("Sök en förening på namn").fill("Fjordvik");
  await clubs.getByRole("button", { name: "Sök" }).click();
  await page
    .getByTestId("ops-message-club-hits")
    .getByRole("button", { name: "Lägg till" })
    .click();
  await expect(page.getByTestId("notice")).toHaveText("Föreningarna är sparade.");
  await expect(clubs.getByRole("button", { name: /^Ta bort Fjordvik/ })).toBeVisible();

  // The worker counts it within seconds. How many, never who.
  await expect(page.getByTestId("ops-message-count")).toContainText("i 1 förening", {
    timeout: 60_000,
  });
  await expect(page.getByTestId("ops-message-page")).not.toContainText("Haugen");
  await expect(page.getByTestId("ops-message-preview-nb").locator("strong")).toHaveText(
    "totrinnsverifisering",
  );
  const send = page.getByTestId("ops-message-send");
  await send.getByLabel("Intern anledning").fill("Läckan i förra veckan");
  await send.getByRole("button", { name: /^Skicka till \d+ person.* i 1 förening$/ }).click();
  await expect(page.getByTestId("notice")).toHaveText("Meddelandet skickas nu.");
  await expect(page.getByTestId("ops-message-confirmed")).toHaveText(
    "0 av 1 föreningar har bekräftat.",
    { timeout: 60_000 },
  );
  await expect(page.getByTestId("ops-unconfirmed-club")).toContainText("Fjordvik");
});

test("the club's manager reads it in the club's language and confirms", async ({ page }) => {
  await loginAs(page, PERSONAS.kari, { returnTo: `/me/platform-messages/${messageId}` });
  await expect(page.getByRole("heading", { level: 1 })).toContainText(TITLE);
  const confirm = page.getByTestId("platform-message-confirm");
  await confirm.getByRole("button").click();
  await expect(confirm.getByRole("status")).toBeVisible();
  await expect(confirm.getByRole("button")).toHaveCount(0);
});

test("the operator sees that the club has confirmed; nobody else sees the message", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.operator, { returnTo: `/ops/messages/${messageId}`, mfa: true });
  await expect(page.getByTestId("ops-message-confirmed")).toHaveText(
    "1 av 1 föreningar har bekräftat.",
  );
  await expect(page.getByTestId("ops-message-unconfirmed")).toContainText(
    "Alla föreningar har bekräftat.",
  );
  await expect(page.getByTestId("ops-message-page")).not.toContainText("Haugen");
  // It is not for operators to read as a recipient.
  expect((await page.goto(`/me/platform-messages/${messageId}`))?.status()).toBe(404);
});

test("a volunteer with support does not reach the messages", async ({ page }) => {
  await loginAs(page, PERSONAS.volunteer, { returnTo: "/ops/messages", mfa: true });
  await expect(page.getByTestId("forbidden")).toBeVisible();
  await page.goto("/ops/messages/new");
  await expect(page.getByTestId("forbidden")).toBeVisible();
});
