// SPDX-License-Identifier: AGPL-3.0-only
// Sections and collections (P3.20, ADR 0069) on the demo data: Anna (SVK's
// club manager) creates a section and moves a new team into it, and makes a
// collection by rule after seeing its preview; Mats sends an announcement
// to Volleybollsektionen (the demo's section, with F2017 two levels below
// it) and Erik, F2017's coach, reads it on "Anslagstavlan" without seeing
// the section's roster or its reached members.

import { expect, test } from "@playwright/test";

import { CLUBS, loginAs, openInGroup, PERSONAS } from "./personas.ts";

const suffix = () => String(Date.now()).slice(-6);
const groupIdOf = (url: string) => /\/groups\/([0-9a-f-]{36})/.exec(url)?.[1] ?? "";

test("a club manager creates a section and moves a team into it", async ({ page }) => {
  const n = suffix();
  await loginAs(page, PERSONAS.anna, { returnTo: `/clubs/${CLUBS.svk}/groups` });
  await page.getByTestId("groups-new-section").click();
  await expect(page.getByRole("heading", { name: "Ny sektion" })).toBeVisible();
  await page.getByTestId("group-name").fill(`Sandvolleysektionen ${n}`);
  await page.getByTestId("group-create").click();
  await expect(page).toHaveURL(/\/groups\/[0-9a-f-]{36}\?saved=1/);
  const sectionId = groupIdOf(page.url());
  await expect(page.getByTestId("page-header")).toContainText("Sektion");
  await expect(page.getByTestId("group-tree-empty")).toBeVisible();

  // A new team at the top of the club, then moved under the section with one tap.
  await page.goto(`/clubs/${CLUBS.svk}/groups/new`);
  await page.getByTestId("group-name").fill(`Sandvolley ${n}`);
  await page.getByTestId("group-create").click();
  await expect(page).toHaveURL(/\/groups\/[0-9a-f-]{36}\?saved=1/);
  const teamId = groupIdOf(page.url());
  await openInGroup(page, "settings", "move");
  await expect(page.getByTestId("group-move-page")).toBeVisible();
  await expect(page.getByTestId(`move-to-${teamId}`)).toHaveCount(0);
  await page.getByTestId(`move-to-${sectionId}`).click();
  await expect(page).toHaveURL(new RegExp(`/groups/${teamId}\\?moved=1`));
  await expect(page.getByText("Gruppen är flyttad.")).toBeVisible();

  // The section lists it; the club's tree shows it under the section.
  await page.goto(`/groups/${sectionId}`);
  await expect(page.getByTestId("group-tree")).toContainText(`Sandvolley ${n}`);
  await page.goto(`/clubs/${CLUBS.svk}/groups`);
  const section = page.locator(`[data-section="Sandvolleysektionen ${n}"]`);
  await expect(section.locator("[data-level='2']")).toContainText(`Sandvolley ${n}`);
});

test("a collection by rule, with its preview before saving", async ({ page }) => {
  const year = new Date().getUTCFullYear();
  await loginAs(page, PERSONAS.anna, { returnTo: `/clubs/${CLUBS.svk}/groups` });
  await page.getByTestId("groups-new-collection").click();
  await page.getByTestId("group-name").fill(`Ungdom ${suffix()}`);
  await page.getByTestId("group-create").click();
  await expect(page).toHaveURL(/\/groups\/[0-9a-f-]{36}\/collection\?saved=1/);

  // "Teams born 18 years ago or later": F2017 (born nine years ago), not Herr senior.
  const form = page.getByTestId("collection-form");
  await form.getByTestId("collection-mode-rule").check();
  await form.getByTestId("rule-kind-team").check();
  await form.getByTestId("rule-birthYearFrom").fill(String(year - 18));
  await form.getByTestId("collection-preview-button").click();
  const preview = page.getByTestId("collection-preview");
  await expect(preview).toContainText(`F${year - 9}`);
  await expect(preview).not.toContainText("Herr senior");
  await expect(page.getByText("Samlingen är sparad.")).toHaveCount(0);

  await page.getByTestId("collection-save").click();
  await expect(page.getByText("Samlingen är sparad.")).toBeVisible();
  await expect(page.getByTestId("collection-current")).toContainText(`F${year - 9}`);
  await expect(page.getByTestId("collection-rule")).toBeVisible();
});

test("an announcement to the section reaches the teams below it", async ({ page, context }) => {
  const title = `Sektionsmöte ${suffix()}`;
  await loginAs(page, PERSONAS.mats, { returnTo: `/clubs/${CLUBS.svk}/groups` });
  await page.getByRole("link", { name: "Volleybollsektionen", exact: true }).first().click();
  await expect(page.getByTestId("group-name")).toContainText("Volleybollsektionen");
  const sectionId = groupIdOf(page.url());
  // Its leaders see whom it reaches (F2017's players among them).
  await openInGroup(page, "members", "reached");
  await expect(page.getByTestId("reached-members")).toContainText("Elsa Lindqvist");

  await page.goto(`/clubs/${CLUBS.svk}/announcements/new?groupId=${sectionId}`);
  const composer = page.getByTestId("announcement-composer");
  await expect(composer.locator('input[name="audience"][value="reach"]')).toBeChecked();
  await composer.getByLabel("Rubrik").fill(title);
  await composer.getByLabel("Text").fill("Alla lag i sektionen träffas på torsdag.");
  // Only the board: no push or email from the test.
  await composer.locator('input[name="channel"][value="push"]').uncheck();
  await composer.getByTestId("send-announcement").click();
  await expect(page).toHaveURL(/\/clubs\/[0-9a-f-]{36}\/announcements\/[0-9a-f-]{36}/);

  // Erik leads F2017 two levels below: he gets it, but reach is not insight.
  await context.clearCookies();
  await loginAs(page, PERSONAS.erik, { returnTo: "/me/announcements" });
  await expect(page.getByTestId("announcements").locator("li", { hasText: title })).toBeVisible();
  await page.goto(`/groups/${sectionId}/members`);
  await expect(page.getByTestId("roster-hidden")).toBeVisible();
  await expect(page.getByTestId("group-row-reached")).toHaveCount(0);
});
