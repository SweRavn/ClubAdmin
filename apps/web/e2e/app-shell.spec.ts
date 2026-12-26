// SPDX-License-Identifier: AGPL-3.0-only
// The web shell (P0.9) on the demo data: protected identity, locale and time
// zones, cross-club access, "viewing as", navigation, accessibility and the
// security headers of `next dev` (the production build has its own spec).

import AxeBuilder from "@axe-core/playwright";
import { type Browser, type Cookie, expect, type Page, test } from "@playwright/test";

import { CLUBS, GROUPS, loginAs, PERSONAS } from "./personas.ts";

/** Session cookies per persona: logging in once each keeps the suite under the login rate limit. */
const sessions = new Map<string, Cookie[]>();

async function asPersona(
  browser: Browser,
  persona: { id: string; name: string },
  options: { locale?: string; timezoneId?: string } = {},
): Promise<Page> {
  const context = await browser.newContext({
    ignoreHTTPSErrors: true,
    locale: options.locale ?? "sv-SE",
    timezoneId: options.timezoneId ?? "Europe/Stockholm",
  });
  const page = await context.newPage();
  const saved = sessions.get(persona.id);
  if (saved) {
    await context.addCookies(saved);
    await page.goto("/");
    if (await page.getByTestId("user-menu").isVisible()) return page;
  }
  await loginAs(page, persona);
  sessions.set(
    persona.id,
    (await context.cookies()).filter((c) => c.name.startsWith("__Host-")),
  );
  return page;
}

const nadia = (page: Page) => page.locator(`[data-person-id="${PERSONAS.nadia.id}"]`);

test.describe("protected identity on IK Norrbacka F2015", () => {
  const start = `/groups/${GROUPS.iknF2015}`;
  const url = `${start}/members`;

  test("Liam (member of the club, not of the group) does not see Nadia", async ({ browser }) => {
    const page = await asPersona(browser, PERSONAS.liam);
    for (const path of [start, url]) {
      await page.goto(path);
      await expect(page.getByTestId("page-header")).toContainText("F");
      await expect(nadia(page)).toHaveCount(0);
      await expect(page.locator("main")).not.toContainText("Nadia");
    }
    await expect(page.getByTestId("roster-hidden")).toBeVisible();
    await page.context().close();
  });

  test("Erik (assistant coach) sees Nadia with the crossed-camera icon", async ({ browser }) => {
    const page = await asPersona(browser, PERSONAS.erik);
    await page.goto(url);
    const row = nadia(page).first();
    await expect(row).toContainText(PERSONAS.nadia.name);
    const badge = row.getByTestId("protected-badge");
    const tooltip = "Skyddad identitet — fotografera, filma eller dela inte";
    await expect(badge).toHaveAttribute("aria-label", tooltip);
    // Keyboard focus shows the tooltip. `next dev` may still be streaming and
    // hydrating the page, which can drop an early focus: focus until it holds.
    await expect(async () => {
      await badge.focus();
      await expect(badge).toBeFocused({ timeout: 1_000 });
      await expect(page.getByRole("tooltip")).toHaveText(tooltip, { timeout: 1_000 });
    }).toPass({ timeout: 15_000 });
    // Escape closes it, and it comes back with the focus (WCAG 1.4.13).
    await expect(async () => {
      await badge.press("Escape");
      await expect(page.getByRole("tooltip")).toHaveCount(0, { timeout: 1_000 });
    }).toPass({ timeout: 15_000 });
    await badge.blur();
    await badge.focus();
    await expect(page.getByRole("tooltip")).toHaveText(tooltip);
    // Erik himself is not protected: no icon on his row.
    await expect(
      page.locator(`[data-person-id="${PERSONAS.erik.id}"]`).first().getByTestId("protected-badge"),
    ).toHaveCount(0);
    await page.context().close();
  });

  test("Samira (Nadia's guardian) sees Nadia", async ({ browser }) => {
    const page = await asPersona(browser, PERSONAS.samira);
    await page.goto(url);
    await expect(nadia(page).first()).toContainText(PERSONAS.nadia.name);
    await expect(nadia(page).first().getByTestId("protected-badge")).toBeVisible();
    await page.context().close();
  });

  test("Emma (no club) gets the not-found page", async ({ browser }) => {
    const page = await asPersona(browser, PERSONAS.emma);
    await page.goto(url);
    await expect(page.getByTestId("not-found")).toBeVisible();
    await expect(page.locator("body")).not.toContainText("F2015");
    await page.context().close();
  });
});

test.describe("locale and time zone", () => {
  test("Lars sees Norwegian (his preference), also in a Swedish club", async ({ browser }) => {
    const page = await asPersona(browser, PERSONAS.lars, { locale: "sv-SE" });
    await expect(page.locator("html")).toHaveAttribute("lang", "nb");
    await page.goto(`/clubs/${CLUBS.svk}`);
    await expect(page.locator("html")).toHaveAttribute("lang", "nb");
    await expect(page.getByRole("heading", { name: "Om klubben" })).toBeVisible();
    await page.context().close();
  });

  test("Liam sees English (his preference)", async ({ browser }) => {
    const page = await asPersona(browser, PERSONAS.liam, { locale: "sv-SE" });
    await expect(page.locator("html")).toHaveAttribute("lang", "en");
    await expect(page.getByRole("heading", { name: "My groups" })).toBeVisible();
    await page.context().close();
  });

  test("Anna sees Swedish (her club's language) even with an English browser", async ({
    browser,
  }) => {
    const page = await asPersona(browser, PERSONAS.anna, { locale: "en-US" });
    await expect(page.locator("html")).toHaveAttribute("lang", "sv");
    await expect(page.getByRole("heading", { name: "Mina föreningar" })).toBeVisible();
    await page.context().close();
  });

  test("Fjordvik IL's pages show Europe/Oslo time, and the viewer's own", async ({ browser }) => {
    const page = await asPersona(browser, PERSONAS.lars, { timezoneId: "America/New_York" });
    // The browser's zone reaches the server (a cookie set after hydration) with the next request.
    await expect
      .poll(async () => (await page.context().cookies()).find((c) => c.name === "ca-tz")?.value)
      .toBe(encodeURIComponent("America/New_York"));
    await page.goto(`/clubs/${CLUBS.fil}`);
    const clubTime = page.getByTestId("club-time");
    await expect(clubTime.locator("[data-time-zone]")).toHaveAttribute(
      "data-time-zone",
      "Europe/Oslo",
    );
    await expect(clubTime.locator("[data-viewer-time-zone]")).toHaveAttribute(
      "data-viewer-time-zone",
      "America/New_York",
    );
    const iso = await clubTime.locator("time").getAttribute("datetime");
    const oslo = new Intl.DateTimeFormat("nb", {
      timeZone: "Europe/Oslo",
      timeStyle: "short",
    }).format(new Date(iso!));
    await expect(clubTime.locator("time")).toContainText(oslo);
    await page.context().close();
  });
});

test("another club's pages show the not-found page", async ({ browser }) => {
  // Liam is only in IK Norrbacka.
  const page = await asPersona(browser, PERSONAS.liam);
  for (const url of [
    `/clubs/${CLUBS.svk}`,
    `/clubs/${CLUBS.svk}/groups`,
    `/groups/${GROUPS.svkHerr}`,
  ]) {
    await page.goto(url);
    await expect(page.getByTestId("not-found"), url).toBeVisible();
    await expect(page.locator("body"), url).not.toContainText("Strandvikens");
  }
  await page.context().close();
});

test("Anna views as Elsa and as Oskar, then as herself", async ({ browser }) => {
  const page = await asPersona(browser, PERSONAS.anna);
  const switchTo = async (name: string) => {
    // The demo has a duplicate Elsa (P1.3, merged in families.spec.ts): the real one comes first.
    const item = page.getByRole("menuitem", { name }).first();
    // Right after a page change the menu may not be hydrated yet: open it until it shows.
    await expect(async () => {
      if (!(await item.isVisible())) await page.getByTestId("viewing-as").click();
      await expect(item).toBeVisible({ timeout: 1_000 });
    }).toPass();
    await Promise.all([page.waitForEvent("framenavigated"), item.click()]);
  };
  await expect(page.getByTestId("viewing-as-banner")).toHaveCount(0);

  await switchTo(PERSONAS.elsa.name);
  await expect(page.getByTestId("viewing-as-banner")).toContainText(PERSONAS.elsa.name);
  await expect(page.getByTestId("my-groups")).toContainText("Strandvikens Volleybollklubb");
  // The menu is Elsa's club's, on her home page too.
  await expect(page.getByTestId("club-switcher-current")).toHaveText(
    "Strandvikens Volleybollklubb",
  );

  await switchTo(PERSONAS.oskar.name);
  await expect(page.getByTestId("viewing-as-banner")).toContainText(PERSONAS.oskar.name);
  await expect(page.getByTestId("my-groups")).toContainText("IK Norrbacka");
  await expect(page.getByTestId("my-groups")).not.toContainText("Strandvikens");
  // The API sees Oskar: the roster of his own team is open to him.
  await page.goto(`/groups/${GROUPS.iknP2012}/members`);
  await expect(page.locator(`[data-person-id="${PERSONAS.oskar.id}"]`).first()).toBeVisible();

  await Promise.all([
    page.waitForEvent("framenavigated"),
    page.getByTestId("viewing-as-banner").getByRole("button").click(),
  ]);
  await expect(page.getByTestId("viewing-as-banner")).toHaveCount(0);
  await page.context().close();
});

test("switch clubs, browse groups and members; the last club is remembered", async ({
  browser,
}) => {
  // Lars: Strandviken (member), IK Norrbacka (supporting member), Fjordvik IL (club manager).
  const page = await asPersona(browser, PERSONAS.lars);
  await page.getByTestId("club-switcher").click();
  await page.getByRole("menuitem", { name: "Fjordvik Idrettslag" }).click();
  await expect(page).toHaveURL(new RegExp(`/clubs/${CLUBS.fil}$`));
  // Members only with the club.members.read permission (club managers).
  await expect(page.getByTestId("nav-members")).toBeVisible();

  await page.getByTestId("nav-groups").click();
  await expect(page).toHaveURL(new RegExp(`/clubs/${CLUBS.fil}/groups$`));
  // Lars leads FIL's J2014: it is under "Mina grupper" (P2.7b).
  await expect(page.getByTestId("groups-mine")).toBeVisible();
  await page.getByTestId("groups-mine").getByRole("link").first().click();
  await expect(page.getByTestId("group-name")).toBeVisible();
  await page.context().close();
});

test("the chosen club's menu stays until another choice is made", async ({ browser }) => {
  test.setTimeout(120_000);
  const page = await asPersona(browser, PERSONAS.lars);
  await page.goto(`/clubs/${CLUBS.fil}`);
  // The chosen club's menu stays on every page, also those about the person
  // and those that do not exist.
  const chosen = page.getByTestId("club-switcher-current");
  for (const url of [
    "/",
    "/schedule",
    "/me",
    "/me/chats",
    "/me/announcements",
    "/me/payments",
    "/me/profile",
    "/me/notifications",
    "/clubs/find",
    "/search",
    "/no/such/page",
    `/groups/${GROUPS.svkHerr.replace(/.$/, "f")}`,
  ]) {
    await page.goto(url);
    await expect(chosen, url).toHaveText("Fjordvik Idrettslag");
    await expect(page.getByTestId("nav-members"), url).toBeVisible();
  }
  await page.getByTestId("nav-home").click();
  await expect(page).toHaveURL(/\/$/);
  await expect(chosen).toHaveText("Fjordvik Idrettslag");
  // "All clubs" is the menu's first entry and goes back (P2.7c).
  await page.getByTestId("club-switcher").click();
  await page.getByRole("menuitem", { name: "Alle klubber" }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByTestId("club-switcher-current")).toHaveText("Alle klubber");
  await expect(page.getByTestId("nav-groups")).toHaveCount(0);

  // It stays so until a club is opened.
  await page.goto("/me/chats");
  await expect(chosen).toHaveText("Alle klubber");

  await page.goto(`/clubs/${CLUBS.ikn}`);
  await expect(page.getByTestId("nav-members")).toHaveCount(0);
  await page.goto(`/clubs/${CLUBS.ikn}/members`);
  await expect(page.getByTestId("forbidden")).toBeVisible();
  await expect(chosen).toHaveText("IK Norrbacka");
  await page.goto("/");
  await expect(chosen).toHaveText("IK Norrbacka");
  await page.context().close();
});

test("a roster longer than a page loads the next page on request", async ({ browser }) => {
  // Anna manages Strandviken; F2017 has 13 members and a guest from Minivolley (P2.10).
  const page = await asPersona(browser, PERSONAS.anna);
  await page.goto(`/groups/${GROUPS.svkF2017}/members?limit=10`);
  const roster = page.getByTestId("group-members");
  await expect(roster.locator("li")).toHaveCount(10);
  // The button is server-rendered: a click before `next dev` has hydrated the
  // list does nothing, so click until the next page is there.
  await expect(async () => {
    const more = roster.getByRole("button", { name: "Visa fler" });
    if (await more.isEnabled().catch(() => false)) await more.click({ timeout: 1_000 });
    await expect(roster.locator("li")).toHaveCount(14, { timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await expect(roster.getByRole("button", { name: "Visa fler" })).toHaveCount(0);
  await page.context().close();
});

test("Emma, without a club, gets the onboarding", async ({ browser }) => {
  const page = await asPersona(browser, PERSONAS.emma);
  const onboarding = page.getByTestId("onboarding");
  await expect(onboarding.getByTestId("find-club")).toHaveAttribute("href", "/clubs/find");
  await expect(onboarding.getByTestId("create-club")).toHaveAttribute("href", "/clubs/new");
  await expect(onboarding.getByTestId("invitation-code")).toBeVisible();
  await page.context().close();
});

test("keyboard: skip link and the user menu", async ({ browser }) => {
  const page = await asPersona(browser, PERSONAS.erik);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Hoppa till huvudinnehållet" })).toBeFocused();
  await page.getByTestId("user-menu").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(page.getByTestId("user-menu")).toBeFocused();
  await page.context().close();
});

test("keyboard: the submenu about oneself", async ({ browser }) => {
  const page = await asPersona(browser, PERSONAS.erik);
  // The earlier address leads there, with what it said.
  await page.goto("/me?saved=name");
  await expect(page).toHaveURL(/\/me\/profile\?saved=name$/);
  await page.getByTestId("user-menu").focus();
  await page.keyboard.press("Enter");
  const entry = page.getByRole("menuitem", { name: "Min profil" });
  await expect(entry).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(entry).toBeFocused();
  await expect(entry).toHaveAttribute("aria-haspopup", "menu");
  await expect(entry).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("ArrowRight");
  const sub = page.getByRole("menu", { name: "Min profil" });
  await expect(sub.getByRole("menuitem")).toHaveCount(13);
  await expect(sub.getByRole("menuitem").first()).toBeFocused();
  await expect(sub.locator("[aria-current]")).toHaveText("Namn, bild och kontakt");
  const results = await new AxeBuilder({ page }).include("[role=menu]").analyze();
  expect(results.violations.map((v) => v.id)).toEqual([]);
  // Back to the menu, in again, and to the sizes.
  await page.keyboard.press("ArrowLeft");
  await expect(sub).toHaveCount(0);
  await expect(entry).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(sub.getByRole("menuitem").first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  // The menu moves the focus just after the key: a second press before that is lost.
  await expect(sub.getByRole("menuitem").nth(1)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(sub.getByRole("menuitem", { name: "Storlekar" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/me\/sizes$/);
  await page.context().close();
});

test("on a phone the submenu unfolds inside the screen", async ({ browser }) => {
  const page = await asPersona(browser, PERSONAS.erik);
  await page.setViewportSize({ width: 360, height: 640 });
  for (const path of ["/me/profile", `/clubs/${CLUBS.ikn}`]) {
    await page.goto(path);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
      path,
    ).toBeLessThanOrEqual(360);
  }
  await page.getByTestId("user-menu").click();
  const entry = page.getByRole("menuitem", { name: "Min profil" });
  await expect(entry).toHaveAttribute("aria-expanded", "false");
  await entry.click();
  await expect(entry).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("group", { name: "Min profil" }).getByRole("menuitem")).toHaveCount(
    13,
  );
  const menu = (await page.getByRole("menu").boundingBox())!;
  expect(menu.x).toBeGreaterThanOrEqual(0);
  expect(menu.x + menu.width).toBeLessThanOrEqual(360);
  expect(menu.y + menu.height).toBeLessThanOrEqual(640);
  // By keyboard it unfolds and folds too.
  await entry.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(entry).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("ArrowRight");
  await page.getByRole("menuitem", { name: "Där jag är inloggad" }).click();
  await expect(page).toHaveURL(/\/me\/sessions$/);
  await page.context().close();
});

test("no serious accessibility violations (axe)", async ({ browser }) => {
  const page = await asPersona(browser, PERSONAS.erik);
  const pages = [
    "/",
    `/clubs/${CLUBS.ikn}`,
    `/clubs/${CLUBS.ikn}/groups`,
    `/groups/${GROUPS.iknF2015}`,
    `/groups/${GROUPS.iknF2015}/activities`,
    `/groups/${GROUPS.iknF2015}/members`,
    `/people/${PERSONAS.erik.id}?clubId=${CLUBS.ikn}`,
    "/me/profile",
    "/me/sessions",
    "/me/preferences",
    "/groups/00000000-0000-7000-8000-000000000000",
  ];
  for (const url of pages) {
    await page.goto(url);
    const results = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
      .analyze();
    const serious = results.violations.filter(
      (v) => v.impact === "serious" || v.impact === "critical",
    );
    expect(
      serious.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`),
      url,
    ).toEqual([]);
  }
  await page.context().close();
  const context = await browser.newContext({ ignoreHTTPSErrors: true });
  const login = await context.newPage();
  await login.goto("/login");
  const results = await new AxeBuilder({ page: login }).analyze();
  expect(
    results.violations.filter((v) => v.impact === "serious" || v.impact === "critical"),
  ).toEqual([]);
  await context.close();
});

test("security headers and a nonce-based CSP (next dev)", async ({ browser }) => {
  const page = await asPersona(browser, PERSONAS.erik);
  const response = await page.goto(`/groups/${GROUPS.iknF2015}`);
  const headers = response!.headers();
  const csp = headers["content-security-policy"]!;
  expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+' 'strict-dynamic'/);
  expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
  expect(csp).toContain("frame-ancestors 'none'");
  expect(csp).toContain("object-src 'none'");
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["referrer-policy"]).toBe("same-origin");
  // Every script in the page's HTML carries this request's nonce (scripts
  // that load later are allowed by 'strict-dynamic').
  const nonce = /'nonce-([^']+)'/.exec(csp)![1]!;
  const scripts = [...(await response!.text()).matchAll(/<script\b[^>]*>/g)].map((m) => m[0]);
  expect(scripts.length).toBeGreaterThan(0);
  expect(scripts.filter((tag) => !tag.includes(`nonce="${nonce}"`))).toEqual([]);
  // A second request gets a different nonce.
  const again = await page.request.get(`/groups/${GROUPS.iknF2015}`);
  expect(again.headers()["content-security-policy"]).not.toContain(nonce);
  await page.context().close();
});

test("the privacy page is public and says how an account is deleted (Google Play)", async ({
  browser,
}) => {
  const page = await (await browser.newContext({ locale: "sv-SE" })).newPage();
  await page.goto("/login");
  await page.getByTestId("privacy-link").click();
  await page.waitForURL("**/privacy");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Integritet i Laganda");
  await expect(page.locator("#deletion")).toContainText("Radera mitt konto");
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.filter((v) => ["serious", "critical"].includes(v.impact ?? ""))).toEqual([]);
  await page.context().close();
});
