// SPDX-License-Identifier: AGPL-3.0-only
// Club budgets in the web app (P3.10, ADR 0076) on the demo data: SVK's
// budget of this year is adopted and revised, next year's is a draft where
// only F2017 has filled in its lines. Sara fills in Minivolley's lines and
// accepts F2017's, proposes the budget and adopts it on the annual
// meeting's agenda (a second factor). Mikael, the auditor, follows the
// adopted budget down to the ledger and compares its versions; Erik, a
// leader, reads F2017's. Peter opens IK Norrbacka's proposal.
import { expect, type Page, test } from "@playwright/test";

import { CLUBS, GROUPS, loginAs, openInGroup, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const YEAR = new Date().getUTCFullYear();
const budgets = `/clubs/${CLUBS.svk}/budget`;
const budget = (page: Page, year: number) =>
  page.getByTestId("budget").filter({ hasText: `Budget ${year}` });

test("the treasurer fills in a team, accepts another's lines and proposes", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: budgets });
  await budget(page, YEAR + 1)
    .getByTestId("budget-version")
    .click();
  await expect(page.getByTestId("budget-version-page")).toBeVisible();
  const total = page.getByTestId("budget-total");
  await expect(total).toContainText("78 000");

  // Minivolley has no lines yet: a new row, spread over two months.
  await page.getByTestId("budget-unit").filter({ hasText: "Minivolley" }).click();
  const rows = page.getByTestId("budget-lines").getByTestId("budget-new-row");
  await rows.first().getByRole("combobox").selectOption({ label: "3020 Träningsavgifter" });
  await rows.first().getByRole("textbox").fill("4 500,50");
  await page.getByTestId("budget-lines").getByRole("button", { name: "Spara" }).click();
  await expect(page.getByTestId("notice").first()).toBeVisible();
  await expect(total).toContainText("82 501");
  const row = page.getByTestId("budget-row").filter({ hasText: "3020" });
  await expect(row.getByLabel("3020 Träningsavgifter", { exact: true })).toHaveValue("4500,50");
  await row.getByText("Fördela på månader").click();
  await row.getByLabel(/, jan/).fill("1000");
  await row.getByLabel(/, feb/).fill("3000");
  await row.getByLabel("3020 Träningsavgifter", { exact: true }).fill("4000");
  await page.getByTestId("budget-lines").getByRole("button", { name: "Spara" }).click();
  await expect(total).toContainText("82 000");
  await expect(row.getByText("Fördelat på månader")).toBeVisible();

  // As many rows as wanted: two more, one of them taken out again unsaved.
  const lines = page.getByTestId("budget-lines");
  await expect(rows).toHaveCount(4);
  await lines.getByTestId("budget-row-add").last().click();
  await expect(rows).toHaveCount(5);
  await expect(rows.last().getByRole("combobox")).toBeFocused();
  await rows.last().getByTestId("budget-row-remove").click();
  await expect(rows).toHaveCount(4);
  // A saved line is taken out when saved, and can be kept after all.
  await rows.last().getByRole("combobox").selectOption({ index: 1 });
  await rows.last().getByRole("textbox").fill("700");
  await lines.getByRole("button", { name: "Spara" }).click();
  const saved = lines.getByTestId("budget-row");
  await expect(saved).toHaveCount(2);
  await saved.last().getByTestId("budget-row-remove").click();
  await saved.last().getByTestId("budget-row-undo").click();
  await expect(saved.last().getByRole("textbox").first()).toHaveValue("700,00");
  await saved.last().getByTestId("budget-row-remove").click();
  await lines.getByRole("button", { name: "Spara" }).click();
  await expect(saved).toHaveCount(1);
  await expect(total).toContainText("82 000");

  // One tap accepts F2017's lines; its own page then only shows them.
  await page
    .getByTestId("budget-unit")
    .filter({ hasText: `F${YEAR - 9}` })
    .click();
  await page.getByTestId("budget-group-lock").click();
  await expect(page.getByTestId("budget-group-lock")).toHaveText("Lås upp för laget");
  await page.goto(`/groups/${GROUPS.svkF2017}/budget`);
  await page.getByTestId("group-budget-draft").click();
  await expect(page.getByTestId("group-budget-locked")).toBeVisible();
  await expect(page.getByTestId("group-lines-form")).toHaveCount(0);

  await page.goto(budgets);
  await budget(page, YEAR + 1)
    .getByTestId("budget-version")
    .click();
  await page.getByTestId("budget-propose").getByRole("textbox").fill("Ny cup i september.");
  await page.getByTestId("budget-propose").getByRole("button").click();
  await expect(page.getByTestId("budget-status").first()).toHaveAttribute(
    "data-status",
    "proposed",
  );
  await expect(page.getByTestId("budget-lines")).toHaveCount(0);
});

test("the budget is adopted on the meeting's agenda, with its decision", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: budgets, mfa: true });
  await budget(page, YEAR).getByTestId("budget-version").last().click();
  // Version 1 was adopted by the annual meeting: its agenda.
  await page.getByTestId("budget-meeting-link").click();
  const section = page.getByTestId("meeting-budget");
  await expect(section).toContainText(`Budget ${YEAR + 1}`);
  // The item's decision was about version 1; this one is new.
  await expect(section.getByRole("textbox")).toHaveValue(
    `Mötet fastställer Budget ${YEAR + 1} enligt förslaget.`,
  );
  await section.getByRole("textbox").fill(`Årsmötet fastställer budgeten för ${YEAR + 1}.`);
  await section.getByRole("button", { name: "Fastställ budget" }).click();
  await expect(section.getByTestId("budget-status")).toHaveAttribute("data-status", "adopted");
  await expect(page.getByTestId("agenda-editor")).toContainText(
    `Årsmötet fastställer budgeten för ${YEAR + 1}.`,
  );
  await section.getByRole("link", { name: `Budget ${YEAR + 1}` }).click();
  await expect(page.getByTestId("budget-adoption")).toContainText("årsmötet");
  await expect(page.getByTestId("budget-meeting-link")).toHaveText("Mötets beslut");
});

test("the auditor follows the budget to the ledger and compares versions", async ({ page }) => {
  await loginAs(page, PERSONAS.mikael, { returnTo: budgets });
  await expect(page.getByTestId("budget-create")).toHaveCount(0);
  await budget(page, YEAR).getByTestId("budget-follow-up").click();
  await expect(page.getByTestId("follow-up-table")).toContainText("Medlemsavgifter");
  await page.getByTestId("follow-up-group").filter({ hasText: "Minivolley" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("Minivolley");
  await page.getByTestId("follow-up-line").getByRole("link", { name: /^3020/ }).click();
  await expect(page.getByTestId("reports-page")).toBeVisible();
  await expect(page.getByTestId("report-select")).toHaveValue("ledger");
  await expect(page.getByTestId("reports-page")).toContainText("Minivolleyns träningsavgifter");

  await page.goto(budgets);
  await budget(page, YEAR).getByRole("link", { name: "Jämför versionerna" }).click();
  const changed = page.getByTestId("compare-items").locator("tr[data-changed=true]");
  await expect(changed.filter({ hasText: "5010" })).toContainText("+2 400");
});

test("a leader reads the team's budget from the group's page", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `/groups/${GROUPS.svkF2017}` });
  await openInGroup(page, "money", "budget");
  await expect(page.getByTestId("follow-up-total-income")).toContainText("76 000");
  await expect(page.getByTestId("group-budget-draft")).toHaveCount(0);
});

test("a club without books: who adopts it in one tap, and the proposal", async ({ page }) => {
  await loginAs(page, PERSONAS.peter, { returnTo: `/clubs/${CLUBS.ikn}/budget` });
  const board = page.getByTestId("adopting-body-board");
  await board.click();
  await expect(board).toHaveAttribute("aria-pressed", "true");
  await page.getByTestId("adopting-body-annual_meeting").click();
  await expect(board).toHaveAttribute("aria-pressed", "false");
  await page.getByTestId("budget-version").click();
  await expect(page.getByTestId("budget-papers")).toContainText("Förslag till budget");
  await expect(page.getByTestId("budget-whole")).toContainText("Hallhyror");
});
