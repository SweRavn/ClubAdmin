// SPDX-License-Identifier: AGPL-3.0-only
// Activity profiles on the web (P3.23) on the demo data: Göran, club manager
// of IK Norrbacka, copies the club's own "Gåfotboll" and chooses the copy for
// F2015, which then has its words, its kind of activity and its details and
// no match documentation. Göran also divides P2012, whose attendance follows.
// Everything is put back at the end.
import { expect, type Page, test } from "@playwright/test";

import { CLUBS, GROUPS, loginAs, openInGroup, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const RUN = Date.now().toString(36);
const NAME = `Gåboll ${RUN}`;
const PAGE = `/clubs/${CLUBS.ikn}/activity-profiles`;
const F2015 = `/groups/${GROUPS.iknF2015}`;
const P2012 = `/groups/${GROUPS.iknP2012}`;
const profile = (page: Page, name: string) =>
  page.getByTestId("activity-profile").filter({ has: page.getByRole("heading", { name }) });

test("a club manager makes the club's own from another", async ({ page }) => {
  await loginAs(page, PERSONAS.goran, { returnTo: `/clubs/${CLUBS.ikn}/settings`, mfa: true });
  await page.getByTestId("activity-profiles-link").click();
  await profile(page, "Gåfotboll").getByTestId("profile-copy").click();
  await expect(page.locator('[name="member.many"]')).toHaveValue("Gångare");
  await page.getByTestId("profile-name").fill(NAME);
  // A free text about a member is refused, next to the field, and nothing typed is lost.
  await page.locator('[name="f1.type"]').selectOption("text");
  const save = page.locator('form[action="/actions/activity-profile-save"] button[type="submit"]');
  await save.last().click();
  await expect(page.locator('[name="f1.type"]')).toHaveAttribute("aria-invalid", "true");
  await expect(page.getByTestId("profile-name")).toHaveValue(NAME);
  await page.locator('[name="f1.type"]').selectOption("yes_no");
  await save.last().click();
  await page.waitForURL(/activity-profiles\?saved=1$/);
  await expect(profile(page, NAME)).toContainText("Fikaturnering");

  // A tool is switched with one tap.
  const notes = profile(page, NAME).getByTestId("tool-notes-off");
  await notes.click();
  await expect(notes).toHaveAttribute("aria-pressed", "true");
});

test("the group has its words, its kind and its details", async ({ page }) => {
  await loginAs(page, PERSONAS.goran, { returnTo: F2015 });
  await page.getByTestId("group-profile-link").click();
  await page.getByRole("button", { name: NAME }).click();
  await expect(page.getByTestId("group-profile-now")).toContainText(NAME);
  await page.goto(`${F2015}/members`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Gångare");

  // One member's detail.
  await openInGroup(page, "members", "member-details");
  const first = page.getByTestId("member-details-row").first();
  await first.locator('[name="field.own_skor"]').selectOption("true");
  // Leaving the page before the answer would stop the saving.
  const saved = page.waitForResponse((res) => res.request().method() === "POST");
  await first.getByRole("button", { name: "Spara" }).click();
  await saved;
  await page.goto(`${F2015}/members`);
  await expect(page.getByTestId("member-details-text").first()).toHaveText("Har egna skor: Ja");

  await page.goto(`${F2015}/activities/new`);
  await page.locator('[name="kind"]').selectOption({ label: "Fikaturnering" });
  await page.getByTestId("activity-more").locator("summary").first().click();
  await page.locator('[name="field.own_underlag"]').selectOption({ label: "Gräs" });
  await page.locator('[name="title"]').fill(`Fika ${RUN}`);
  await page
    .getByTestId("activity-date")
    .fill(new Date(Date.now() + 5 * 86_400_000).toISOString().slice(0, 10));
  await page.locator('[name="startTime"]').fill("18:00");
  await page.locator('[name="endTime"]').fill("19:00");
  await page.getByTestId("activity-create").click();
  await page.waitForURL(/\/activities\/[0-9a-f-]{36}/);
  await expect(page.getByTestId("profile-detail")).toContainText("Gräs");
  await expect(page.getByText("Fikaturnering").first()).toBeVisible();
  await expect(page.getByTestId("activity-match-link")).toHaveCount(0);

  // Back to the section's.
  await page.goto(`${F2015}/profile`);
  await page.getByTestId("group-profile-inherit").click();
  await expect(page.getByTestId("group-profile-now")).toContainText(
    /^Nu: Innebandy.* \(från Innebandy\)$/,
  );
});

test("a group in parts, and its attendance by part", async ({ page }) => {
  await loginAs(page, PERSONAS.goran, { returnTo: P2012 });
  await openInGroup(page, "members", "parts");
  const parts = page.getByTestId("group-part");
  await expect(parts).toHaveCount(2);
  await page.getByTestId("part-new").fill(`Blå ${RUN}`);
  await page.getByTestId("part-add").click();
  await expect(parts).toHaveCount(3);
  const row = page.getByTestId("part-member").filter({ hasText: PERSONAS.liam.name });
  await row.locator("select").selectOption({ label: `Blå ${RUN}` });
  await page.getByTestId("parts-save").click();
  await expect(parts.nth(2)).toContainText(PERSONAS.liam.name);

  await page.goto("/activities/0199a000-0000-7000-8022-000000000002/attendance");
  await expect(page.getByTestId("attendance-part").filter({ hasText: `Blå ${RUN}` })).toContainText(
    PERSONAS.liam.name,
  );

  await page.goto(`${P2012}/parts`);
  await page.getByRole("button", { name: `Ta bort Blå ${RUN}` }).click();
  await expect(parts).toHaveCount(2);
  await row.locator("select").selectOption({ label: "Vita" });
  await page.getByTestId("parts-save").click();
  await expect(parts.nth(1)).toContainText(PERSONAS.liam.name);
});

test("a club manager finds what the club does in Administration and chooses volleyball", async ({
  page,
}) => {
  await loginAs(page, PERSONAS.goran, {
    returnTo: `/clubs/${CLUBS.ikn}/administration`,
    mfa: true,
  });
  await page.getByTestId("administration-link-activity").click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Idrott och verksamhet");
  const choice = page.getByTestId("club-activity");
  const before = await choice.locator('button[aria-pressed="true"]').getAttribute("data-testid");
  const volleyball = page.getByTestId("club-profile-volleyball");
  await volleyball.click();
  await expect(volleyball).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("club-activity-brings")).toContainText("Volleyboll");
  // It is on the club's own page, with the way to change it.
  await page.goto(`/clubs/${CLUBS.ikn}`);
  await expect(page.getByTestId("club-activity")).toContainText("Volleyboll");
  await page.getByTestId("club-activity-change").click();
  // As it was.
  await page.getByTestId(before!).click();
  await expect(page.getByTestId(before!)).toHaveAttribute("aria-pressed", "true");
});

test("others read, but neither choose nor divide", async ({ page }) => {
  await loginAs(page, PERSONAS.oskar, { returnTo: P2012 });
  await expect(page.getByTestId("group-activity-profile")).toContainText("Fotboll");
  await expect(page.getByTestId("group-profile-link")).toHaveCount(0);
  await page.goto(PAGE);
  await expect(page.getByTestId("profile-new")).toHaveCount(0);
  await expect(page.getByTestId("club-activity")).toBeVisible();
  await expect(page.getByTestId("club-activity").getByRole("button")).toHaveCount(0);
});

test("the copy is put away again", async ({ page }) => {
  await loginAs(page, PERSONAS.goran, { returnTo: PAGE, mfa: true });
  await profile(page, NAME)
    .getByRole("button", { name: `Ta bort: ${NAME}` })
    .click();
  await expect(profile(page, NAME)).toContainText("Borttagen");
});
