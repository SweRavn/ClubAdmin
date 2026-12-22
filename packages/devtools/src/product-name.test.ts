// SPDX-License-Identifier: AGPL-3.0-only
// The product and the code have one name (ADR 0071): the old one stands only
// in records of what was decided or built (ADRs, finished prompts), in the
// GitHub repository's name and where the rename itself is described.

import { execFileSync } from "node:child_process";

import { describe, expect, it } from "vitest";

import { repoRoot } from "./paths.ts";

/** Files that describe the rename. */
const ABOUT_THE_RENAME = new Set([
  "docs/development.md",
  "docs/roadmap.md",
  "packages/devtools/src/env.ts",
  "packages/devtools/src/env.test.ts",
  "packages/devtools/src/product-name.test.ts",
]);

describe("the old name", () => {
  it("is not used", () => {
    const found = execFileSync(
      "git",
      ["grep", "-nIiE", "clubadmin", "--", ".", ":!docs/adr", ":!docs/prompts"],
      { cwd: repoRoot, encoding: "utf8" },
    )
      .split("\n")
      .filter(Boolean)
      .filter((line) => !ABOUT_THE_RENAME.has(line.slice(0, line.indexOf(":"))))
      // The repository, and directories named after it.
      .map((line) => line.replace(/(?<=\/|cd )ClubAdmin\b/g, ""))
      // Published under the old name until compose.yml pins the next login image.
      .map((line) => line.replace("ghcr.io/sweravn/clubadmin-login:", ""))
      .filter((line) => /clubadmin/i.test(line));
    expect(found).toEqual([]);
  });
});
