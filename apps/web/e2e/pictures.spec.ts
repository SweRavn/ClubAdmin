// SPDX-License-Identifier: AGPL-3.0-only
// Profile pictures (P3.3) on the demo data: Mats sets his picture on "Min
// profil" (it waits for the worker's check, or already shows) and removes
// it; Sara's seeded picture shows on her profile; Samira's ward Nadia, who
// has protected identity, has the generated avatar next to her name.
// Processing, visibility rules and removal by leaders are covered by the API
// and worker integration tests.

import { expect, test } from "@playwright/test";

import { loginAs, PERSONAS } from "./personas.ts";

/** A valid 2×2 PNG (no personal data). */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAAEklEQVQImWMwTltlnLaKAUIBACGGBQ2XIYugAAAAAElFTkSuQmCC",
  "base64",
);

test("setting and removing one's own picture", async ({ page }) => {
  await loginAs(page, PERSONAS.mats, { returnTo: "/me/profile" });
  const editor = page.getByTestId("picture-editor");
  await expect(editor.locator('[data-avatar="generated"]')).toBeVisible();

  await page.getByTestId("picture-file").first().setInputFiles({
    name: "bild.png",
    mimeType: "image/png",
    buffer: PNG,
  });
  await editor.getByTestId("picture-upload").click();
  await expect(page.getByTestId("notice")).toContainText("Bilden är uppladdad");
  // Waiting for the worker, or already shown when it was quick.
  await expect(
    editor.getByTestId("picture-processing").or(editor.locator("img[data-picture-id]")),
  ).toBeVisible();

  await editor.getByTestId("picture-remove").click();
  await expect(page.getByTestId("notice")).toContainText("Bilden är borttagen");
  await expect(editor.locator('[data-avatar="generated"]')).toBeVisible();
  await expect(editor.getByTestId("picture-remove")).toHaveCount(0);
});

test("a seeded picture, and a protected child's generated avatar", async ({ page }) => {
  await loginAs(page, PERSONAS.sara, { returnTo: "/me/profile" });
  await expect(page.getByTestId("picture-editor").locator("img[data-picture-id]")).toBeVisible();

  await loginAs(page, PERSONAS.samira, { returnTo: "/me/family" });
  const nadia = page.locator(`[data-testid="ward"][data-person="${PERSONAS.nadia.id}"]`);
  await expect(nadia.getByRole("heading", { level: 3 })).toContainText("Nadia");
  await expect(nadia.locator('[data-avatar="generated"]').first()).toBeVisible();
  await expect(nadia.locator("img[data-picture-id]")).toHaveCount(0);
});
