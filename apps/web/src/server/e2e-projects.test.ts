// SPDX-License-Identifier: AGPL-3.0-only
// Playwright runs only what belongs to a project in playwright.config.ts: a
// spec file without one is never run, and nothing says so.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, it } from "vitest";

const WEB = join(import.meta.dirname, "../..");

it("every end-to-end spec belongs to exactly one Playwright project", () => {
  const config = readFileSync(join(WEB, "playwright.config.ts"), "utf8");
  // As Playwright does: against the whole path.
  const patterns = [...config.matchAll(/testMatch: \/(.+?)\/[,\s]/g)].map(
    ([, source]) => new RegExp(source!),
  );
  expect(patterns.length).toBeGreaterThan(50);
  const wrong = readdirSync(join(WEB, "e2e"))
    .filter((file) => file.endsWith(".spec.ts"))
    .map((file) => ({ file, projects: patterns.filter((p) => p.test(`e2e/${file}`)).length }))
    .filter(({ projects }) => projects !== 1);
  expect(wrong).toEqual([]);
});
