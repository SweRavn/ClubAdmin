// SPDX-License-Identifier: AGPL-3.0-only
// The operator console (P3.26 part B, ADR 0084) on the demo data: the first
// page, a failed job dropped with a reason, a club made read only and opened
// again, and a volunteer with support only, who sees no club.
import { expect, test } from "@playwright/test";

import { loginAs, PERSONAS } from "./personas.ts";

test.describe.configure({ mode: "serial" });

test("the first page leads to the failed job, which is dropped with a reason", async ({ page }) => {
  await loginAs(page, PERSONAS.operator, { returnTo: "/", mfa: true });
  await page.getByTestId("user-menu").click();
  await page.getByRole("menuitem", { name: "Operatörskonsolen" }).click();
  await expect(page.getByTestId("ops-overview")).toBeVisible();
  const nav = page.getByTestId("ops-nav");
  await nav.getByRole("link", { name: "Drift", exact: true }).click();
  await expect(page).toHaveURL(/\/ops\/jobs$/);
  await expect(nav.locator("[aria-current]")).toHaveText(["Drift", "Jobb"]);
  const job = page.getByTestId("ops-failed-job").filter({ hasText: "members:purge_imports" });
  await expect(job).toContainText("det gick inte att nå en tjänst");
  // The error itself is never shown.
  await expect(page.getByTestId("ops-jobs")).not.toContainText("ECONNREFUSED");
  await job.getByLabel("Intern anledning").fill("Kördes för hand på servern");
  await job.getByRole("button", { name: "Ta bort" }).click();
  await expect(page.getByTestId("notice")).toHaveText("Jobben är borttagna.");
  await expect(job).toHaveCount(0);
});

test("a club is made read only and opened again; both are in the log", async ({ page }) => {
  await loginAs(page, PERSONAS.operator, { returnTo: "/ops/clubs", mfa: true });
  await page.getByTestId("ops-club").filter({ hasText: "Fjordvik" }).getByRole("link").click();
  await expect(page.getByTestId("ops-club-page")).toBeVisible();
  // How many, never who.
  await expect(page.getByTestId("ops-club-page")).not.toContainText("Haugen");
  const access = page.getByTestId("ops-club-access");
  await access.getByLabel("Intern anledning").fill("Kassören ringde i går");
  await access.getByLabel("Förklaring till föreningen").fill("Styrelsen bad om det");
  await access.getByRole("button", { name: "Tillåt bara läsning" }).click();
  await expect(page.getByTestId("notice")).toHaveText("Åtkomsten är ändrad.");
  await access.getByLabel("Intern anledning").fill("Klart igen");
  await access.getByLabel("Förklaring till föreningen").fill("Ni kan arbeta som vanligt");
  await access.getByRole("button", { name: "Öppna föreningen" }).click();
  await expect(access.getByRole("button", { name: "Tillåt bara läsning" })).toBeVisible();
  await expect(page.getByTestId("operator-actions")).toContainText("Styrelsen bad om det");
  await page.goto("/ops/operators/log");
  await expect(page.getByTestId("operator-actions")).toContainText("Klart igen");
  await expect(page.getByTestId("operator-actions")).toContainText("Ni kan arbeta som vanligt");
});

test("the club reads the explanation in its log, never the internal reason", async ({ page }) => {
  await loginAs(page, PERSONAS.kari, { returnTo: "/", mfa: true });
  const club = await page.getByTestId("nav-club").getAttribute("href");
  await page.goto(`${club}/audit`);
  const log = page.getByTestId("audit-page");
  await expect(log).toContainText("Styrelsen bad om det");
  await expect(log).not.toContainText("Kassören ringde");
});

test("a volunteer has support only and reaches no other page", async ({ page }) => {
  await loginAs(page, PERSONAS.volunteer, { returnTo: "/ops", mfa: true });
  await expect(page.getByTestId("ops-overview")).toContainText("Du har support.");
  await expect(page.getByTestId("ops-nav").getByRole("link")).toHaveText(["Läget nu", "Support"]);
  for (const path of ["clubs", "jobs", "database", "operators", "sessions"]) {
    await page.goto(`/ops/${path}`);
    await expect(page.getByTestId("forbidden"), path).toBeVisible();
  }
});

test("a club manager never gets in", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: "/", mfa: true });
  await page.getByTestId("user-menu").click();
  await expect(page.getByRole("menuitem", { name: "Operatörskonsolen" })).toHaveCount(0);
  expect((await page.goto("/ops"))?.status()).toBe(403);
  await expect(page.getByTestId("forbidden")).toBeVisible();
});
