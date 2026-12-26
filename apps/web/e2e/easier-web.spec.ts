// SPDX-License-Identifier: AGPL-3.0-only
// Easier to use on a phone (P3.33 part A, ADR 0055): taps that show at once
// and are never lost, errors by the button that was pressed, writing to a
// group's leaders, and no queue for a family that is in already.

import { expect, type Page, test } from "@playwright/test";

import { CLUBS, firstUpcoming, GROUPS, loginAs, PERSONAS } from "./personas.ts";

test.use({ viewport: { width: 360, height: 740 } });

/** F2017's extra session, on since half an hour when the demo is seeded. */
const EXTRA = "/activities/0199a000-0000-7000-8015-000000000001";
const RECORD = "**/actions/record-attendance";
const RESPOND = "**/actions/respond";

/** Each request to the address takes this long; returns how many were sent, and how to stop. */
async function slow(page: Page, address: string, ms: number) {
  const sent: string[] = [];
  await page.route(address, async (route) => {
    sent.push(route.request().postData() ?? "");
    await new Promise((done) => setTimeout(done, ms));
    await route.continue().catch(() => undefined);
  });
  return { sent, stop: () => page.unroute(address, undefined) };
}

const row = (page: Page, name: string) =>
  page.getByTestId("attendance-row").filter({ hasText: name });
const mark = (page: Page, name: string, status: string) =>
  row(page, name)
    .locator("label")
    .filter({ has: page.getByTestId(`mark-${status}`) });
const radio = (page: Page, name: string, status: string) =>
  row(page, name).getByTestId(`mark-${status}`);

/** The names on the list, in order. */
async function names(page: Page): Promise<string[]> {
  await expect(page.locator("form[data-tapped]")).toBeVisible();
  const groups = page.getByTestId("attendance-row").getByRole("radiogroup");
  return groups.evaluateAll((all) => all.map((e) => e.getAttribute("aria-label") ?? ""));
}

test("attendance: quick taps are saved in order, also when the page is left at once", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `${EXTRA}/attendance` });
  const [first = "", second = ""] = (await names(page)).slice(-3);
  // The save button is only for those without JavaScript.
  await expect(page.getByTestId("attendance-save")).toBeHidden();
  const box = await mark(page, first, "present").boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);

  const { sent } = await slow(page, RECORD, 400);
  await mark(page, first, "present").click();
  // Shown before the server has answered.
  await expect(radio(page, first, "present")).toBeChecked({ timeout: 100 });
  await mark(page, second, "present").click();
  await mark(page, first, "absent").click();
  await mark(page, second, "excused").click();
  await mark(page, first, "excused").click();
  await mark(page, first, "absent").click();
  // Away at once: the link waits until everything is saved.
  await page.getByRole("link", { name: "Extrapass inför matchen" }).click();
  await page.waitForURL((url) => url.pathname === EXTRA);
  // The first tap, and then the last mark of each person together.
  expect(sent).toHaveLength(2);
  await page.goto(`${EXTRA}/attendance`);
  await expect(radio(page, first, "absent")).toBeChecked();
  await expect(radio(page, second, "excused")).toBeChecked();
});

test("attendance: a tap that is not saved goes back, and says so by the person", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `${EXTRA}/attendance` });
  const [first = ""] = (await names(page)).slice(-3);
  await mark(page, first, "present").click();
  await expect(radio(page, first, "present")).toBeChecked();
  await page.waitForResponse((r) => r.url().endsWith("/actions/record-attendance"));
  await page.route(RECORD, (route) => route.abort());
  await mark(page, first, "absent").click();
  const message = row(page, first).getByRole("alert");
  await expect(message).toHaveText("Sparades inte. Försök igen.");
  await expect(message).toBeInViewport();
  await expect(radio(page, first, "present")).toBeChecked();
  await page.unroute(RECORD);
  await mark(page, first, "absent").click();
  await expect(message).toHaveCount(0);
  await page.reload();
  await expect(radio(page, first, "absent")).toBeChecked();
});

test("attendance: everyone who answered yes is here, and nobody else", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `${EXTRA}/attendance` });
  await names(page);
  const rows = page.getByTestId("attendance-row");
  const saidYes = rows.filter({ has: page.locator("input[name=saidYes]") });
  const state = () =>
    rows.evaluateAll((all) =>
      all.map((r) => ({
        yes: r.querySelector("input[name=saidYes]") !== null,
        mark: r.querySelector<HTMLInputElement>("input[type=radio]:checked")?.value ?? null,
      })),
    );
  expect(await saidYes.count()).toBeGreaterThan(0);
  const before = await state();
  expect(before.some((r) => r.yes && r.mark === null)).toBe(true);
  const expected = before.map((r) => (r.yes && r.mark === null ? { ...r, mark: "present" } : r));
  const saved = page.waitForResponse((r) => r.url().endsWith("/actions/record-attendance"));
  await page.getByTestId("attendance-everyone").click();
  expect(await state()).toEqual(expected);
  await saved;
  // Nobody is left to mark that way, and it was saved.
  await expect(page.getByTestId("attendance-everyone")).toBeDisabled();
  await page.reload();
  expect(await state()).toEqual(expected);
});

/** Chooses whom one views as, in the menu at the top. */
async function viewAs(page: Page, name: string) {
  const item = page.getByRole("menuitem", { name });
  await expect(async () => {
    if (!(await item.isVisible())) await page.getByTestId("viewing-as").click();
    await expect(item).toBeVisible({ timeout: 1_000 });
  }).toPass();
  await item.click();
}

test("an answer shows at once and is kept when another person is chosen just after", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.anna, { returnTo: "/?weeks=4" });
  const own = page.getByTestId(`response-${PERSONAS.elsa.id}`);
  const item = await firstUpcoming(page.getByTestId("agenda-item").filter({ has: own }));
  const link = (await item.getByRole("link").first().getAttribute("href")) ?? "";
  const coming = item.locator(own).getByTestId("response-attending");
  const notComing = item.locator(own).getByTestId("response-not-attending");
  // Side by side, and large enough for a thumb.
  const [a, b] = [await coming.boundingBox(), await notComing.boundingBox()];
  expect(a?.y).toBe(b?.y);
  expect(Math.min(a?.height ?? 0, b?.height ?? 0)).toBeGreaterThanOrEqual(44);

  const start = (await notComing.getAttribute("aria-pressed")) === "true";
  const [chosen, other] = start ? [coming, notComing] : [notComing, coming];
  const { stop } = await slow(page, RESPOND, 1500);
  await chosen.click();
  await expect(chosen).toHaveAttribute("aria-pressed", "true", { timeout: 100 });
  await expect(other).toHaveAttribute("aria-pressed", "false", { timeout: 100 });
  await viewAs(page, PERSONAS.oskar.name);
  await expect(page.getByTestId("viewing-as-banner")).toContainText(PERSONAS.oskar.name);
  await stop();
  await page.getByTestId("viewing-as-banner").getByRole("button").click();
  await expect(page.getByTestId("viewing-as-banner")).toHaveCount(0);
  await page.goto(link);
  await expect(
    page
      .getByTestId(`response-${PERSONAS.elsa.id}`)
      .getByTestId(start ? "response-attending" : "response-not-attending"),
  ).toHaveAttribute("aria-pressed", "true");

  // Not saved (no connection): it goes back, with the message by the buttons.
  await page.route(RESPOND, (route) => route.abort());
  const form = page.getByTestId(`response-${PERSONAS.elsa.id}`);
  const refused = form.getByTestId(start ? "response-not-attending" : "response-attending");
  await refused.click();
  await expect(form.getByRole("alert")).toHaveText("Det gick inte att spara. Försök igen.");
  await expect(refused).toHaveAttribute("aria-pressed", "false");
});

test("a missing second factor is said before, and by the button that was pressed", async ({
  page,
}) => {
  const settings = `/clubs/${CLUBS.svk}/settings`;
  await loginAs(page, PERSONAS.sara, { returnTo: settings });
  const form = page.getByTestId("club-settings-form");
  await expect(form.getByTestId("second-factor-needed")).toContainText("tvåstegsverifiering");
  const save = form.locator("button[type=submit]").last();
  await save.scrollIntoViewIfNeeded();
  await save.click();
  const error = page.getByTestId("form-error");
  await expect(error).toBeInViewport();
  await expect(error).toHaveAttribute("role", "alert");
  await expect(error).toContainText("tvåstegsverifiering");
  const [button, message] = [await save.boundingBox(), await error.boundingBox()];
  expect(Math.abs((message?.y ?? 0) - (button?.y ?? 0))).toBeLessThan(200);
  // With it, nothing is said.
  await loginAs(page, PERSONAS.sara, { returnTo: settings, mfa: true });
  await expect(form).toBeVisible();
  await expect(page.getByTestId("second-factor-needed")).toHaveCount(0);
});

test("a parent writes to the leaders from the group and the activity, in one chat", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.mikael, { returnTo: `/groups/${GROUPS.svkF2017}` });
  // His daughter is in the group: no queue for the family, a sibling is under "More" (B10).
  await expect(page.getByTestId("group-ward-is-member").first()).toBeVisible();
  await expect(page.getByTestId("group-join-waitlist")).toHaveCount(0);

  await page.getByTestId("write-to-leaders").getByRole("button").click();
  await expect(page.getByTestId("chat-title")).toContainText("Ledarna i F2017");
  await expect(page.getByTestId("chat-input")).toBeVisible();
  const chat = new URL(page.url()).pathname;
  await page.goto(EXTRA);
  await page.getByTestId("write-to-leaders").getByRole("button").click();
  await expect(page.getByTestId("chat-title")).toBeVisible();
  expect(new URL(page.url()).pathname).toBe(chat);

  // A leader sees who writes, and has no button of their own.
  await loginAs(page, PERSONAS.erik, { returnTo: "/me/chats" });
  await expect(page.getByText(`${PERSONAS.mikael.name} till ledarna i F2017`)).toBeVisible();
  await page.goto(`/groups/${GROUPS.svkF2017}`);
  await expect(page.getByTestId("group-name")).toBeVisible();
  await expect(page.getByTestId("write-to-leaders")).toHaveCount(0);
});

test("a parent writes to a leader from the leader's page", async ({ page }) => {
  await loginAs(page, PERSONAS.mikael, {
    returnTo: `/people/${PERSONAS.erik.id}?clubId=${CLUBS.svk}`,
  });
  await page.getByTestId("send-message").getByRole("button").click();
  await expect(page.getByTestId("chat-title")).toContainText(PERSONAS.erik.name);
});

test("a club turns off writing to the leaders", async ({ page }) => {
  const settings = `/clubs/${CLUBS.svk}/settings`;
  await loginAs(page, PERSONAS.sara, { returnTo: settings, mfa: true });
  await page.getByTestId("write-to-leaders-off").click();
  await expect(page.getByTestId("write-to-leaders-off")).toHaveAttribute("aria-pressed", "true");
  await loginAs(page, PERSONAS.mikael, { returnTo: `/groups/${GROUPS.svkF2017}` });
  await expect(page.getByTestId("group-name")).toBeVisible();
  await expect(page.getByTestId("write-to-leaders")).toHaveCount(0);
  await loginAs(page, PERSONAS.sara, { returnTo: settings, mfa: true });
  await page.getByTestId("write-to-leaders-on").click();
  await expect(page.getByTestId("write-to-leaders-on")).toHaveAttribute("aria-pressed", "true");
});

test("the last day to answer has its own label", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `/groups/${GROUPS.svkF2017}/activities/new` });
  const fields = page.locator("fieldset").filter({ has: page.getByTestId("respond-by-date") });
  await expect(fields.locator("legend")).toHaveText("Svara senast");
});

test("someone in two clubs never falls out to all of them (P3.33)", async ({ page }) => {
  test.setTimeout(120_000);
  // Anna's children are in two clubs: she works in the second one.
  await page.setViewportSize({ width: 1280, height: 800 });
  await loginAs(page, PERSONAS.anna);
  const chosen = page.getByTestId("club-switcher-current");
  await page.goto(`/clubs/${CLUBS.ikn}`);
  await expect(chosen).toHaveText("IK Norrbacka");
  const stays = () => expect(chosen, page.url()).toHaveText("IK Norrbacka");

  // The main menu, link by link, and back with the browser's button.
  for (const key of ["home", "chat", "announcements", "tasks", "carpools", "documents"]) {
    await page.getByTestId(`nav-${key}`).click();
    await expect(page.getByTestId(`nav-${key}`)).toHaveAttribute("aria-current", "page");
    await stays();
  }
  await page.goBack();
  await stays();
  await page.getByTestId("notifications-bell").click();
  await expect(page).toHaveURL(/\/me\/notifications/);
  await stays();

  // Something saved about oneself: in place, and after a full load.
  await page.goto("/me/profile");
  const phone = page.getByTestId("contact-phone");
  const before = await phone.inputValue();
  for (const value of ["+46 70 174 06 81", before]) {
    await phone.fill(value);
    const saved = page.waitForResponse((r) => r.request().method() === "POST");
    await page.getByTestId("contact-save").click();
    await saved;
    await expect(page.getByTestId("saved-mark")).toBeVisible();
    await stays();
  }
  await page.reload();
  await stays();

  // The search leads to a page about oneself.
  await page.goto("/search?q=notiser");
  await stays();

  // As a child, who is in one of the clubs, and back to oneself.
  const viewAs = async (id: string) => {
    // By ID: two children may have the same name.
    const item = page.locator(`[role=menuitem][value="${id}"]`);
    await expect(async () => {
      if (!(await item.isVisible())) await page.getByTestId("viewing-as").click();
      await expect(item).toBeVisible({ timeout: 1_000 });
    }).toPass();
    await Promise.all([page.waitForEvent("framenavigated"), item.click()]);
  };
  await viewAs(PERSONAS.oskar.id);
  await stays();
  await viewAs(PERSONAS.elsa.id);
  await expect(chosen).toHaveText("Strandvikens Volleybollklubb");
  await page.goto("/me/chats");
  await expect(chosen).toHaveText("Strandvikens Volleybollklubb");
  await Promise.all([
    page.waitForEvent("framenavigated"),
    page.getByTestId("viewing-as-banner").getByRole("button").click(),
  ]);
  await expect(page.getByTestId("viewing-as-banner")).toHaveCount(0);
  await stays();
});
