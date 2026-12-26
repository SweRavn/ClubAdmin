// SPDX-License-Identifier: AGPL-3.0-only
// Demo personas and groups (docs/demodata, fixed IDs; ADR 0026) and helpers
// to log in as them.

import { expect, type Locator, type Page } from "@playwright/test";

const person = (n: number) => `0199a000-0000-7000-8000-${String(n).padStart(12, "0")}`;
const club = (n: number) => `0199a000-0000-7000-8001-${String(n).padStart(12, "0")}`;
const group = (n: number) => `0199a000-0000-7000-8002-${String(n).padStart(12, "0")}`;

export const PERSONAS = {
  anna: { id: person(1), name: "Anna Lindqvist" },
  mikael: { id: person(2), name: "Mikael Lindqvist" },
  elsa: { id: person(3), name: "Elsa Lindqvist" },
  oskar: { id: person(4), name: "Oskar Lindqvist" },
  erik: { id: person(5), name: "Erik Johansson" },
  sara: { id: person(7), name: "Sara Ahmed" },
  maja: { id: person(6), name: "Maja Johansson" },
  alva: { id: person(8), name: "Alva Ahmed" },
  gunilla: { id: person(9), name: "Gunilla Berg" },
  johan: { id: person(10), name: "Johan Nilsson" },
  lars: { id: person(11), name: "Lars Haugen" },
  karin: { id: person(13), name: "Karin Ek" },
  ahmed: { id: person(14), name: "Ahmed Yilmaz" },
  liam: { id: person(15), name: "Liam Yilmaz" },
  peter: { id: person(16), name: "Peter Sund" },
  emma: { id: person(21), name: "Emma Svensson" },
  henrik: { id: person(22), name: "Henrik Malm" },
  samira: { id: person(23), name: "Samira Karimi" },
  nadia: { id: person(24), name: "Nadia Karimi" },
  jonas: { id: person(25), name: "Jonas Karimi" },
  vera: { id: person(28), name: "Vera Ahmed" },
  elsaDuplicate: { id: person(29), name: "Elsa Lindqvist" },
  tilde: { id: person(32), name: "Tilde Yilmaz" },
  // P2.8: IKN P2012's new assistant coach, no background check yet.
  goran: { id: person(37), name: "Göran Lund" },
  // At least two administrators (P1.15 A3).
  mats: { id: person(35), name: "Mats Berg" },
  linnea: { id: person(36), name: "Linnea Holm" },
  kari: { id: person(38), name: "Kari Haugen" },
  ulf: { id: person(39), name: "Ulf Ek" },
  operator: { id: person(20), name: "Platform Operator" },
  volunteer: { id: person(44), name: "Selma Lindh" },
  // Club types (P1.15 B): Ekuddens Schackklubb.
  camilla: { id: person(26), name: "Camilla Dahl" },
  aron: { id: person(41), name: "Aron Nyström" },
  britt: { id: person(40), name: "Britt Sjöberg" },
} as const;

export const CLUBS = {
  svk: club(1),
  ikn: club(2),
  fil: club(3),
  lbtk: club(4),
  esk: club(5),
  smf: club(6),
  sjs: club(7),
} as const;
export const GROUPS = {
  svkF2017: group(1),
  svkHerr: group(3),
  iknP2012: group(5),
  iknF2015: group(7),
  strandkoren: group(11),
  spejarna: group(12),
} as const;

/** Logs in through the DEV_AUTH picker; returns after landing on `returnTo`. */
export async function loginAs(
  page: Page,
  persona: { id: string; name: string },
  options: { returnTo?: string; mfa?: boolean } = {},
): Promise<void> {
  const returnTo = options.returnTo ?? "/";
  await page.goto(`/login?returnTo=${encodeURIComponent(returnTo)}`);
  if (options.mfa) await page.getByRole("checkbox").check();
  await page
    .getByRole("button", {
      name: new RegExp(`^(Logga in som|Log in as|Logg inn som) ${persona.name}$`),
    })
    .first()
    .click();
  await page.waitForURL((url) => url.pathname === returnTo.split("?")[0]);
  await expect(page.getByTestId("user-menu")).toBeVisible();
}

/**
 * The first of these agenda rows (`agenda-item`, with `data-starts-at`) that
 * starts more than five minutes from now: an ongoing activity offers less
 * (no car pool) and can end while the test runs.
 */
export async function firstUpcoming(rows: Locator): Promise<Locator> {
  await expect(rows.first()).toBeVisible();
  const starts = await rows.evaluateAll((items) =>
    items.map((item) => Date.parse(item.getAttribute("data-starts-at") ?? "")),
  );
  const index = starts.findIndex((startsAt) => startsAt > Date.now() + 5 * 60_000);
  expect(index, "an agenda row that has not started").toBeGreaterThanOrEqual(0);
  return rows.nth(index);
}

/** Opens a page of a group the way one does: its tab, then its row there. */
export async function openInGroup(page: Page, tab: string, row: string): Promise<void> {
  await page.getByTestId(`group-tab-${tab}`).click();
  await page.getByTestId(`group-row-${row}`).click();
}
