// SPDX-License-Identifier: AGPL-3.0-only
// Support cases (P3.26 part D, ADR 0084, part D) on the demo data: Kari
// writes from the help, the page she came from follows without its IDs; the
// volunteer Selma sees no member until Kari gives access, each thing she opens
// is in the club's log at once, and nothing opens after it is taken back.
import { expect, type Page, test } from "@playwright/test";

import { CLUBS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const SUBJECT = "En medlem mangler <b>i listen</b>";
const LINK = "https://evil.example/login";
const clubId = CLUBS.fil;
let caseId = "";

const shot = async (page: Page, name: string) => {
  if (!process.env.SUPPORT_SHOTS) return;
  for (const [width, height] of [
    [412, 915],
    [1280, 900],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.screenshot({
      path: `${process.env.SUPPORT_SHOTS}/${name}-${width}.png`,
      fullPage: true,
    });
  }
  await page.setViewportSize({ width: 1280, height: 720 });
};

test("a manager writes from the help, and gives access in the same form", async ({ page }) => {
  await loginAs(page, PERSONAS.kari, { returnTo: "/", mfa: true });
  await page.goto("/ops/support");
  await expect(page.getByTestId("forbidden")).toBeVisible();
  // From a page of the club, to the help about it, to the support.
  await page.goto(`/clubs/${clubId}/look`);
  await page.getByTestId("help-button").first().click();
  await page.getByTestId("help-more").first().click();
  const ask = page.getByTestId("help-ask-support");
  await expect(ask).toBeVisible();
  await shot(page, "help");
  await ask.getByRole("link").first().click();
  const form = page.getByTestId("support-new");
  await expect(page.getByTestId("support-page")).toContainText("/clubs/:id/look");
  await expect(page.getByTestId("support-page").getByRole("checkbox")).toBeChecked();
  // No access unless asked for.
  await expect(form.locator("[name=hours]:checked")).toHaveValue("0");
  await shot(page, "club-new");
  await form.locator("[name=subject]").fill(SUBJECT);
  await form.locator("[name=body]").fill(`Se her: ${LINK} <script>alert(1)</script>`);
  await form.locator("[name=hours][value='1']").check();
  await form.locator("button[type=submit]").last().click();
  await expect(page.getByTestId("support-case-page")).toHaveAttribute("data-status", "open");
  caseId = /\/support\/([0-9a-f-]{36})/.exec(page.url())![1]!;
  await expect(page.getByTestId("support-access-open")).toBeVisible();
  // Taken back at once.
  await page.locator("form[action*='support-access-end'] button").click();
  await expect(page.getByTestId("support-access-closed")).toBeVisible();
});

test("a volunteer answers, and sees nothing of the club without access", async ({ page }) => {
  await loginAs(page, PERSONAS.volunteer, { returnTo: "/ops/support", mfa: true });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Supportärenden");
  await shot(page, "ops-list");
  await page.getByRole("link", { name: /En medlem mangler/ }).click();
  const box = page.getByTestId("ops-support-case-page");
  await expect(box).toHaveAttribute("data-status", "open");
  // What a club writes is text: no link, no markup, and never who wrote it.
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(SUBJECT);
  await expect(page.getByTestId("support-messages")).toContainText(LINK);
  await expect(page.locator(`a[href*='evil.example']`)).toHaveCount(0);
  await expect(box).not.toContainText("Haugen");
  await box.getByRole("button", { name: "Ta hand om ärendet" }).click();
  await expect(page.getByTestId("notice")).toHaveText("Du har hand om ärendet.");
  await expect(page.locator("[data-testid^=view-]")).toHaveCount(0);
  for (const view of ["settings", "groups", "roles", "members"]) {
    await page.goto(`/ops/support/${caseId}/${view}`);
    await expect(page.getByTestId("ops-support-view-shut"), view).toBeVisible();
  }
  await page.goto(`/ops/support/${caseId}`);
  await box.locator("[name=body]").first().fill("Kan vi få se medlemslisten?");
  await box.getByRole("button", { name: "Skicka svaret" }).click();
  await expect(page.getByTestId("notice")).toHaveText("Svaret är skickat.");
  await expect(box).toHaveAttribute("data-status", "waiting");
  // Nothing else in the console is hers.
  for (const path of ["/ops/clubs", "/ops/suspensions", "/ops/operators"]) {
    await page.goto(path);
    await expect(page.getByTestId("forbidden"), path).toBeVisible();
  }
});

test("the club gives access, and what is opened is in its log at once", async ({
  page,
  browser,
}) => {
  await loginAs(page, PERSONAS.kari, { returnTo: `/clubs/${clubId}/support/${caseId}`, mfa: true });
  const box = page.getByTestId("support-case-page");
  await expect(page.getByTestId("support-messages")).toContainText("Kan vi få se");
  await expect(box).toContainText("Support (ideell)");
  await box.locator("[name=hours][value='1']").check();
  await page.locator("form[action$='support-access'] button").click();
  await expect(page.getByTestId("support-access-open")).toBeVisible();

  const context = await browser.newContext();
  const selma = await context.newPage();
  await loginAs(selma, PERSONAS.volunteer, { returnTo: `/ops/support/${caseId}`, mfa: true });
  await expect(selma.getByTestId("ops-support-access-open")).toBeVisible();
  await shot(selma, "ops-case");
  await selma.getByTestId("view-members").click();
  await expect(selma.getByTestId("ops-support-logged")).toBeVisible();
  await expect(selma.getByTestId("ops-support-row").first()).toBeVisible();
  await shot(selma, "ops-members");

  await page.reload();
  await expect(page.getByTestId("support-read").first()).toHaveAttribute("data-view", "members");
  await shot(page, "club-case");
  await page.goto(`/clubs/${clubId}/audit`);
  await expect(page.locator("main")).toContainText("Support (ideell)");

  // Taken back while the list is open: the next page is shut.
  await page.goto(`/clubs/${clubId}/support/${caseId}`);
  await page.locator("form[action*='support-access-end'] button").click();
  await expect(page.getByTestId("support-access-closed")).toBeVisible();
  await selma.reload();
  await expect(selma.getByTestId("ops-support-view-shut")).toBeVisible();
  await expect(selma.getByTestId("ops-support-row")).toHaveCount(0);
  await context.close();
});

test("closing it, and who may not see any of it", async ({ page }) => {
  await loginAs(page, PERSONAS.volunteer, { returnTo: `/ops/support/${caseId}`, mfa: true });
  const close = page.getByTestId("ops-support-close");
  await close.locator("summary").first().click();
  await close.locator("button[type=submit]").click();
  await expect(page.getByTestId("ops-support-case-page")).toHaveAttribute("data-status", "closed");
  // An operator with every capability, the suspensions page, and a leader.
  await loginAs(page, PERSONAS.operator, { returnTo: "/ops/suspensions", mfa: true });
  await expect(page.getByTestId("ops-suspensions")).toBeVisible();
  await shot(page, "ops-suspensions");
  await loginAs(page, PERSONAS.erik, { returnTo: "/" });
  const answer = await page.goto(`/clubs/${clubId}/support/${caseId}`);
  expect(answer?.status()).not.toBe(200);
});
