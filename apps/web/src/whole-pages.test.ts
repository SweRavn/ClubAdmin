// SPDX-License-Identifier: AGPL-3.0-only
// Pages arrive whole (ADR 0055, rule 8): a streamed part is hidden until a
// script moves it into place, so no loading.tsx, and <Suspense> only around
// what is loaded on demand in the browser.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "vitest";

const SRC = import.meta.dirname;
/** Client components whose content only exists after a tap, or (the error page) only in the browser. */
const ON_DEMAND = ["components/emoji-picker.tsx", "app/(app)/error.tsx"];

test("no page has a part that needs a script to show", () => {
  const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter((file) =>
    file.endsWith(".tsx"),
  );
  expect(files.length).toBeGreaterThan(100);
  expect(files.filter((file) => /(^|\/)loading\.tsx$/.test(file))).toEqual([]);
  expect(
    files.filter(
      (file) =>
        !ON_DEMAND.includes(file) && readFileSync(join(SRC, file), "utf8").includes("<Suspense"),
    ),
  ).toEqual([]);
});
