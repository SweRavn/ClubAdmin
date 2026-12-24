// SPDX-License-Identifier: AGPL-3.0-only
// The chat (P2.1) in SVK F2017's channel (P2.7b): the "Ej ansluten" banner
// shows only when the real-time connection is really down, and goes when it
// is back; the emoji panel inserts at the cursor.

import { expect, type Page, test } from "@playwright/test";

import { GROUPS, loginAs, PERSONAS } from "./personas.ts";

/** Opens F2017's default channel (created on first use). */
async function openChannel(page: Page) {
  await loginAs(page, PERSONAS.erik, { returnTo: `/groups/${GROUPS.svkF2017}` });
  await page.getByTestId("group-channels").getByTestId("chat-row").first().click();
  await expect(page.getByTestId("chat-room")).toBeVisible();
  // The field is the chat's own (React) state: type only once the page runs.
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("emoji-open")).toBeEnabled();
}

test("the offline banner shows only while the connection is down", async ({ page }) => {
  let blocked = false;
  const sockets: { close: () => Promise<void> }[] = [];
  const hosts = new Set<string>();
  await page.routeWebSocket(/\/api\/v1\/realtime/, (ws) => {
    hosts.add(new URL(ws.url()).host);
    if (blocked) {
      void ws.close();
      return;
    }
    ws.connectToServer();
    sockets.push(ws);
  });
  await openChannel(page);
  // Connected: no banner, also after the grace period.
  await page.waitForTimeout(6_000);
  await expect(page.getByTestId("chat-offline")).toHaveCount(0);
  // On the page's own host (P2.7b): no second certificate or origin.
  expect([...hosts]).toEqual([new URL(page.url()).host]);

  // The connection drops and cannot come back: the banner appears.
  blocked = true;
  await Promise.all(sockets.map((s) => s.close()));
  await expect(page.getByTestId("chat-offline")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("chat-offline")).toContainText("Ej ansluten");
  // The technical reason, so a person without developer tools can report it.
  await expect(page.getByTestId("chat-offline-reason")).toContainText("Teknisk orsak:");

  // Back: the next attempt connects and the banner goes.
  blocked = false;
  await expect(page.getByTestId("chat-offline")).toHaveCount(0, { timeout: 40_000 });
});

test("the emoji panel searches, inserts at the cursor and remembers recent emoji", async ({
  page,
}) => {
  await openChannel(page);
  const field = page.getByTestId("chat-input");
  await field.fill("Bra jobbat idag");
  // The cursor after "Bra jobbat".
  await field.evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(10, 10));
  // Not loaded before the first open (ADR 0027).
  await expect(page.getByTestId("emoji-panel")).toHaveCount(0);
  await page.getByTestId("emoji-open").click();
  const search = page.getByTestId("emoji-search");
  await expect(search).toBeFocused();
  // Swedish search terms; the keyboard picks the first match.
  await search.fill("tummen upp");
  await expect(page.getByTestId("emoji-option").first()).toHaveText("👍");
  await search.press("ArrowDown");
  await expect(page.getByTestId("emoji-option").first()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("emoji-panel")).toHaveCount(0);
  await expect(field).toHaveValue("Bra jobbat👍 idag");
  await expect(field).toBeFocused();
  // Escape closes the panel and gives the focus back to the button.
  await page.getByTestId("emoji-open").click();
  await expect(page.getByRole("tab", { name: "Senast använda" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(page.getByTestId("emoji-option").first()).toHaveText("👍");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("emoji-panel")).toHaveCount(0);
  await expect(page.getByTestId("emoji-open")).toBeFocused();
});

test("the chat keeps its size: messages scroll inside, the field stays in view (P2.7c)", async ({
  page,
}) => {
  await openChannel(page);
  const field = page.getByTestId("chat-input");
  for (let i = 1; i <= 25; i++) {
    await field.fill(`Meddelande ${i}`);
    await field.press("Enter");
    await expect(page.getByTestId("chat-body").filter({ hasText: `Meddelande ${i}` })).toHaveCount(
      1,
    );
  }
  await expect(field).toBeInViewport();
  await expect(page.getByTestId("chat-body").last()).toBeInViewport();
  const scroll = page.getByTestId("chat-scroll");
  expect(await scroll.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  // The page itself does not grow with the messages.
  expect(
    await page.evaluate(() => document.documentElement.scrollHeight <= window.innerHeight + 400),
  ).toBe(true);
});

test("an empty direct chat shows the field to write in at once (P2.7d)", async ({ page }) => {
  await loginAs(page, PERSONAS.anna, {
    returnTo: `/people/${PERSONAS.johan.id}?clubId=0199a000-0000-7000-8001-000000000001`,
  });
  await page.getByTestId("send-message").getByRole("button").click();
  await expect(page.getByTestId("chat-room")).toBeVisible();
  await expect(page.getByTestId("chat-input")).toBeInViewport();
});

test("a message that could not be sent is sent again, once, while connected (#55)", async ({
  page,
}) => {
  await openChannel(page);
  const field = page.getByTestId("chat-input");
  const text = `Skickas igen ${Date.now()}`;
  const sent = page.getByTestId("chat-body").filter({ hasText: text });
  const waiting = page.getByTestId("chat-pending").filter({ hasText: text });
  const ids: string[] = [];
  let answer: "drop" | "refuse" | "pass" = "drop";
  await page.route(/\/chats\/[^/]+\/messages$/, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    ids.push((route.request().postDataJSON() as { id: string }).id);
    if (answer === "drop") {
      // Arrives, but the answer is lost: the API must not store it twice.
      await route.fetch();
      return route.abort();
    }
    if (answer === "refuse")
      return route.fulfill({ status: 403, json: { status: 403, title: "Forbidden" } });
    return route.continue();
  });

  // No answer: it goes again by itself, and what is being written stays.
  await field.fill(text);
  await field.press("Enter");
  await expect.poll(() => ids.length).toBe(1);
  answer = "pass";
  await field.fill("Nästa mening");
  await expect(sent).toHaveCount(1);
  await expect(waiting).toHaveCount(0);
  await expect(field).toHaveValue("Nästa mening");

  // Refused: only the button sends it again.
  const refused = `Nekas först ${Date.now()}`;
  answer = "refuse";
  ids.length = 0;
  await field.fill(refused);
  await field.press("Enter");
  const row = page.getByTestId("chat-pending").filter({ hasText: refused });
  await expect(row).toContainText("Kunde inte skickas.");
  await page.waitForTimeout(3_000);
  expect(ids).toHaveLength(1);
  answer = "pass";
  await row.getByTestId("chat-retry").click();
  await expect(page.getByTestId("chat-body").filter({ hasText: refused })).toHaveCount(1);
  expect(new Set(ids).size).toBe(1);
});
