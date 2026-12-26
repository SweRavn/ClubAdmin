// SPDX-License-Identifier: AGPL-3.0-only
// The submenu about oneself: every address is a page, and the page one is on is marked.
import { existsSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { MY_PAGES, myPageOf } from "./my-pages.ts";

describe("the pages about oneself", () => {
  it("exist", () => {
    const missing = MY_PAGES.flatMap((g) => g.pages)
      .map(([, path]) => path)
      .filter((path) => !existsSync(new URL(`../app/(app)/me/${path}/page.tsx`, import.meta.url)));
    expect(missing).toEqual([]);
  });

  it.each([
    ["/me/profile", "profile"],
    ["/me/family/0199a000/chats", "family"],
    ["/me/notifications/settings", "notifications"],
    ["/me/notifications", undefined],
    ["/me/chats", undefined],
    ["/", undefined],
  ])("%s → %s", (pathname, key) => {
    expect(myPageOf(pathname)).toBe(key);
  });
});
