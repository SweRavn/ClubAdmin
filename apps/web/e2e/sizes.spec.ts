// SPDX-License-Identifier: AGPL-3.0-only
// Clothing sizes and jersey numbers (P2.11) on the demo data: SVK checks
// the sizes this month, so Sara is asked about Alva's and confirms them in
// one tap; Erik gives Elsa a number in F2017 (a taken one is refused) and
// exports the team's list; Johan, the club's kit manager, sees every
// member's sizes.

import { expect, test } from "@playwright/test";

import { CLUBS, GROUPS, loginAs, openInGroup, PERSONAS } from "./personas.ts";

test("a guardian confirms the child's sizes in one tap", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: "/me/sizes" });
  const alva = page.getByTestId("sizes-person").filter({ hasText: "Alva" });
  await expect(alva.getByTestId("sizes-due")).toBeVisible();
  await alva.getByTestId("sizes-confirm").click();
  await expect(page.getByTestId("notice")).toContainText("bekräftade");
  await expect(
    page.getByTestId("sizes-person").filter({ hasText: "Alva" }).getByTestId("sizes-due"),
  ).toHaveCount(0);
});

test("the coach gives a jersey number; a taken one is refused", async ({ page }) => {
  await loginAs(page, PERSONAS.erik, { returnTo: `/groups/${GROUPS.svkF2017}` });
  await openInGroup(page, "members", "sizes");
  const elsa = page.getByTestId("sizes-row").filter({ hasText: "Elsa" });
  await elsa.getByTestId("sizes-number").fill("99");
  await elsa.getByTestId("sizes-number-save").click();
  await expect(page.getByTestId("notice")).toContainText("Numret sparades");
  // Alva has number 3: Elsa cannot have it too.
  const elsaAgain = page.getByTestId("sizes-row").filter({ hasText: "Elsa" });
  await elsaAgain.getByTestId("sizes-number").fill("3");
  await elsaAgain.getByTestId("sizes-number-save").click();
  await expect(page.getByTestId("form-error")).toContainText("Numret används redan");
  await expect(page.getByTestId("sizes-export")).toHaveAttribute(
    "href",
    `/api/v1/groups/${GROUPS.svkF2017}/sizes/export`,
  );
});

test("the kit manager sees the club's sizes", async ({ page }) => {
  await loginAs(page, PERSONAS.johan, { returnTo: `/clubs/${CLUBS.svk}` });
  await page.getByTestId("nav-members").click();
  await page.getByTestId("club-sizes-link").click();
  await expect(page.getByTestId("sizes-row").first()).toBeVisible();
  await expect(page.getByTestId("sizes-table")).toContainText("Alva");
});
