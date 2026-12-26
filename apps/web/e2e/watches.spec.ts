// SPDX-License-Identifier: AGPL-3.0-only
// Watches in the web app (P3.19 part A) on the demo data: SVK follows
// Riksidrottsförbundet and the fixture feed "Svenska Volleybollförbundet"
// (docs/demodata/feeds). Anna (the chair) opens Bevakningar from the
// administration, marks an item read in place and forwards another to
// Herr senior, landing on the announcement draft; Sara (the club manager) adds the
// district's feed with a keyword and sees it under Källor; the platform
// operator sees the sources with their followers.
import { expect, test } from "@playwright/test";

import { CLUBS, loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

const FORWARDED = "Ungdoms-SM i beachvolley flyttas till Halmstad";
const READ = "Trygg idrott: nytt utbildningsmaterial för ledare";

test("the chair reads the news and forwards an item to a group as a draft", async ({ page }) => {
  await loginAs(page, PERSONAS.anna, { returnTo: `/clubs/${CLUBS.svk}/administration` });
  await page.getByTestId("administration-link-watches").click();
  await page.waitForURL(new RegExp(`/clubs/${CLUBS.svk}/watches$`));

  const items = page.getByTestId("watch-item");
  await expect(items.first()).toBeVisible();
  // Both sources, newest first; the item matching none of the feed's keywords is not there.
  await expect(page.getByTestId("watches-source-filter")).toHaveCount(2);
  await expect(page.getByText("Förbundsmötet 2027", { exact: false })).toHaveCount(0);
  const link = items.filter({ hasText: FORWARDED }).getByTestId("watch-item-link");
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("href", /^https:\/\/feeds\.laganda\.localhost\//);

  // Marked read in place (one tap, no reload).
  const read = items.filter({ hasText: READ });
  if ((await read.getAttribute("data-unread")) === "true") {
    await read.getByTestId("watch-item-read").click();
    await expect(read).toHaveAttribute("data-unread", "false");
  }
  await page.getByTestId("watches-state-unread").click();
  await expect(page).toHaveURL(/state=unread/);
  await expect(items.filter({ hasText: READ })).toHaveCount(0);
  await page.getByTestId("watches-state-all").click();

  // Skicka vidare: to Herr senior, then on to the draft it made.
  const item = items.filter({ hasText: FORWARDED });
  await item.getByTestId("watch-item-forward").locator("summary").click();
  await item.getByTestId("watch-forward-audience").selectOption({ label: "Herr senior" });
  await item.getByTestId("watch-forward-submit").click();
  await page.waitForURL(new RegExp(`/clubs/${CLUBS.svk}/announcements/[0-9a-f-]{36}$`));
  await expect(page.getByRole("heading", { level: 1 })).toContainText(FORWARDED);
  await expect(page.getByTestId("announcement-body")).toContainText(
    "Läs mer hos Svenska Volleybollförbundet",
  );
  await expect(page.getByTestId("announcement-manage")).toContainText("Utkast");
  const draft = page.url();

  await page.goto(`/clubs/${CLUBS.svk}/watches?state=handled`);
  const handled = page.getByTestId("watch-item").filter({ hasText: FORWARDED });
  await expect(handled.getByTestId("watch-item-forwarded")).toBeVisible();
  await expect(handled.getByTestId("watch-item-forwarded").getByRole("link")).toHaveAttribute(
    "href",
    new URL(draft).pathname,
  );
});

test("the club manager adds a feed with a keyword and sees it under Källor", async ({ page }) => {
  // A run of its own: the address is new each time (the file ignores the query).
  const url = `https://feeds.laganda.localhost/volleyboll-region-syd.xml?e2e=${Date.now()}`;
  await loginAs(page, PERSONAS.sara, { returnTo: `/clubs/${CLUBS.svk}/watches/sources` });
  const rf = page.getByTestId("watch-source").filter({ hasText: "Riksidrottsförbundet" });
  await expect(rf).toHaveAttribute("data-followed", "true");
  await expect(rf.getByTestId("watch-source-status")).toHaveAttribute("data-status", "active");
  const feed = page.getByTestId("watch-source").filter({ hasText: "Svenska Volleybollförbundet" });
  await expect(feed.getByTestId("watch-keywords")).toHaveValue("ungdom, domare, tävling");

  await page.getByTestId("watch-add-url").fill(url);
  await page.getByTestId("watch-add-keywords").fill("ungdom");
  await page.getByTestId("watch-add-submit").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  const added = page
    .getByTestId("watch-source")
    .filter({ has: page.getByText(url, { exact: true }) });
  await expect(added).toHaveAttribute("data-followed", "true");
  await expect(added.getByTestId("watch-source-status")).toHaveAttribute("data-status", "pending");
  await expect(added.getByTestId("watch-keywords")).toHaveValue("ungdom");

  // Keywords saved in place.
  await added.getByTestId("watch-keywords").fill("ungdom, läger");
  await added.getByTestId("watch-keywords-save").click();
  await expect(page.getByTestId("notice")).toBeVisible();
  await expect(added.getByTestId("watch-keywords")).toHaveValue("ungdom, läger");

  // Stop following it with one tap.
  await added.getByTestId("watch-source-toggle").click();
  await expect(
    page.getByTestId("watch-source").filter({ has: page.getByText(url, { exact: true }) }),
  ).toHaveCount(0);
});

test("the operator sees the sources with their health and followers", async ({ page }) => {
  await loginAs(page, PERSONAS.operator, { returnTo: "/ops/club-types", mfa: true });
  await page.getByRole("link", { name: "Automatiseringar och källor" }).click();
  await page.getByRole("link", { name: "Bevakade källor" }).click();
  await page.waitForURL(/\/ops\/watch-sources$/);
  const rf = page.getByTestId("ops-watch-source").filter({ hasText: "Riksidrottsförbundet" });
  // SVK and IKN follow it.
  await expect(rf.getByTestId("ops-watch-source-followers")).toHaveText("2 föreningar");
  await expect(rf.getByTestId("watch-source-status")).toHaveAttribute("data-status", "active");
  const feed = page
    .getByTestId("ops-watch-source")
    .filter({ hasText: "Svenska Volleybollförbundet" });
  await expect(feed.getByTestId("ops-watch-source-followers")).toHaveText("1 förening");
  await expect(feed.getByTestId("ops-watch-source-toggle")).toHaveAttribute("aria-checked", "true");
});
