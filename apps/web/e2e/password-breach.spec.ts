// SPDX-License-Identifier: AGPL-3.0-only
// The breached-password check (S.1 part A, ADR 0005) through the real chain:
// Zitadel's login pages, its Actions v2 target, Caddy's internal port and
// the API. The Have I Been Pwned range API is a stand-in served by this
// test on PASSWORD_BREACH_RANGE_URL, which the API must have been started
// with too (CI does; docs/development.md): never the real one.

import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";

import { expect, type Page, test } from "@playwright/test";

import { requirePasswordChange, uniqueEmail, verificationCode, waitForMail } from "./helpers.ts";

const RANGE_URL = new URL(
  process.env.PASSWORD_BREACH_RANGE_URL ?? "https://api.pwnedpasswords.com",
);
const REFUSED = "Lösenordet har förekommit i en känd dataläcka. Välj ett annat lösenord.";
// With the code typed in, every refusal has the same text (it must not tell
// whether the address has an account), and it names this reason too.
const NOT_SAVED = /Lösenordet kunde inte sparas\..*förekommit i en känd dataläcka/;

const password = (label: string) => `${label}-1-${randomBytes(6).toString("hex")}`;
const BREACHED = password("lackt");
const BREACHED_WHILE_DOWN = password("natavbrott");
const FIRST = password("starkt");
const RESET = password("aterstallt");
const RESET_BY_LINK = password("lank");
const CHANGED = password("bytt");

const sha1 = (text: string) => createHash("sha1").update(text).digest("hex").toUpperCase();
const email = uniqueEmail("lina");
const prefixes: string[] = [];
let down = false;
let server: Server;

test.describe.configure({ mode: "serial" });
test.skip(
  RANGE_URL.hostname !== "127.0.0.1",
  "PASSWORD_BREACH_RANGE_URL is not a local stand-in (docs/development.md)",
);

test.beforeAll(async () => {
  server = createServer((request, response) => {
    if (down) return; // never answers: the API's own timeout
    const prefix = request.url?.split("/").pop() ?? "";
    prefixes.push(prefix);
    const matches = [BREACHED, BREACHED_WHILE_DOWN]
      .map(sha1)
      .filter((hash) => hash.startsWith(prefix))
      .map((hash) => `${hash.slice(5)}:42`);
    response.end([`${"0".repeat(35)}:1`, ...matches].join("\r\n"));
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(Number(RANGE_URL.port), RANGE_URL.hostname, resolve);
  });
});
test.afterAll(() => {
  server?.closeAllConnections();
  server?.close();
});

const submit = (page: Page) => page.getByRole("button", { name: "Fortsätt" }).click();

async function register(page: Page, address: string): Promise<void> {
  await page.goto("/auth/login");
  await page.getByText("Skapa konto").click();
  await page.waitForURL("**/ui/v2/login/register**");
  await page.waitForLoadState("networkidle");
  await page.getByLabel(/^Förnamn/).fill("Lina");
  await page.getByLabel(/^Efternamn/).fill("Svensson");
  await page.getByLabel(/^E-postadress/).fill(address);
  await page.getByRole("radio", { name: /Lösenord/ }).click();
  await submit(page);
  await page.waitForURL("**/register/password**");
  await page.waitForLoadState("networkidle");
}

/** Zitadel's password page for the registered address. */
async function passwordPage(page: Page): Promise<void> {
  await page.goto("/auth/login?returnTo=%2Fme");
  await page.getByTestId("real-login").click();
  await page.waitForLoadState("networkidle");
  await page.getByLabel(/^E-postadress/).fill(email);
  await submit(page);
  await page.waitForURL("**/ui/v2/login/password**");
  await page.waitForLoadState("networkidle");
}

async function choose(page: Page, value: string): Promise<void> {
  await page.getByLabel(/^(Nytt lösenord|Lösenord)/).fill(value);
  await page.getByLabel(/^(Upprepa|Bekräfta)/).fill(value);
  await submit(page);
}

test("registering with a breached password is refused, with another one it works", async ({
  page,
}) => {
  await register(page, email);
  await choose(page, BREACHED);
  await expect(page.getByText(REFUSED)).toBeVisible();
  expect(prefixes).toEqual([sha1(BREACHED).slice(0, 5)]);

  await choose(page, FIRST);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Bekräfta e-postadressen");
  await page.waitForLoadState("networkidle");
  await page.getByLabel(/^Kod/).fill(verificationCode(await waitForMail(email)));
  await submit(page);
  await expect(page).not.toHaveURL(/\/verify/);
});

test("resetting to a breached password is refused, with another one it works", async ({ page }) => {
  await passwordPage(page);
  const before = await waitForMail(email);
  await page.getByText("Glömt lösenordet?").click();
  await page.waitForURL("**/password/set**");
  await expect.poll(async () => (await waitForMail(email)) !== before).toBe(true);
  await page.waitForLoadState("networkidle");
  await page.getByLabel(/^Kod/).fill(verificationCode(await waitForMail(email)));
  await choose(page, BREACHED);
  await expect(page.getByText(NOT_SAVED)).toBeVisible();
  await choose(page, RESET);
  await expect(page).not.toHaveURL(/\/password\/set/);
});

const resetLink = (mail: string) =>
  /https?:\/\/[^\s"<>]+\/password\/set\?[^\s"<>]+/.exec(mail.replaceAll("&amp;", "&"))?.[0];

test("the emailed reset link refuses a breached password by name", async ({ page, browser }) => {
  await passwordPage(page);
  const before = resetLink(await waitForMail(email));
  await page.getByText("Glömt lösenordet?").click();
  await page.waitForURL("**/password/set**");
  // Not only a new email: "your password was changed" may arrive in between.
  let link: string | undefined;
  await expect
    .poll(async () => {
      link = resetLink(await waitForMail(email));
      return link !== undefined && link !== before;
    })
    .toBe(true);

  // Another browser than the one that asked: the password is saved, but the
  // waiting login is not completed there (it could be somebody else's).
  const other = await browser.newContext({ ignoreHTTPSErrors: true, locale: "sv-SE" });
  try {
    const tab = await other.newPage();
    await tab.goto(link!);
    await tab.waitForLoadState("networkidle");
    await choose(tab, BREACHED);
    await expect(tab.getByText(REFUSED)).toBeVisible();
    await choose(tab, RESET_BY_LINK);
    await tab.waitForURL(
      (url) => url.hostname === new URL(test.info().project.use.baseURL!).hostname,
    );
    // The start page sends a visitor who is not logged in on to /login.
    await expect(tab).toHaveURL((url) => url.pathname === "/login");
  } finally {
    await other.close();
  }
});

test("changing to a breached password is refused, with another one it works", async ({ page }) => {
  // Zitadel's change page works only for someone who must change the password
  // (an administrator has asked for it).
  await requirePasswordChange(email, RESET_BY_LINK);
  await passwordPage(page);
  await page.getByLabel(/^Lösenord/).fill(RESET_BY_LINK);
  await submit(page);
  await page.waitForURL("**/password/change**");
  await page.waitForLoadState("networkidle");
  await page.getByLabel(/^Nuvarande lösenord/).fill(RESET_BY_LINK);
  await choose(page, BREACHED);
  await expect(page.getByText(REFUSED)).toBeVisible();
  await choose(page, CHANGED);
  await expect(page).not.toHaveURL(/\/password\/change/);
});

test("a range API that does not answer lets the password through", async ({ page }) => {
  down = true;
  try {
    await register(page, uniqueEmail("lina"));
    await choose(page, BREACHED_WHILE_DOWN);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Bekräfta e-postadressen");
  } finally {
    down = false;
  }
});
