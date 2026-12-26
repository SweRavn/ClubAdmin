// SPDX-License-Identifier: AGPL-3.0-only
// The links of Administration: "manage" only for those who may change
// something there, and every address leads to a page.
import { existsSync } from "node:fs";

import type { Permission } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import { ADMINISTRATION, ADMINISTRATION_PERMISSIONS, administrationFor } from "./administration.ts";

const links = ADMINISTRATION.flatMap((s) => s.links);
const kinds = (permissions: Permission[], features = true) =>
  Object.fromEntries(
    administrationFor(permissions, () => features).flatMap((s) =>
      s.links.map((l) => [l.key, l.kind]),
    ),
  );

describe("the links of Administration", () => {
  it("lead to pages, once each", () => {
    const page = (path: string) =>
      new URL(
        `../app/(app)/clubs/%5BclubId%5D${path.split(/[?#]/, 1)[0]!}/page.tsx`,
        import.meta.url,
      );
    expect(links.filter((l) => !existsSync(page(l.path))).map((l) => l.path)).toEqual([]);
    expect(new Set(links.map((l) => l.key)).size).toBe(links.length);
  });

  it("make the tab show for whoever has one", () => {
    // Everyone in the club may read the privacy page: it alone makes no tab.
    const missing = links
      .flatMap((l) => l.show)
      .filter((p) => p !== "club.read" && !ADMINISTRATION_PERMISSIONS.has(p));
    expect(missing).toEqual([]);
  });

  it.each([
    ["accounting", "club.accounting.read", "club.accounting.manage"],
    ["fees", "club.fees.read", "club.fees.manage"],
    ["payments", "club.payments.read", "club.payments.manage"],
    ["budget", "club.budget.read", "club.budget.manage"],
    ["grants", "club.grants.read", "club.grants.report"],
    ["duties", "club.duties.read", "club.duty_types.manage"],
    ["billing", "billing.subscription.read", "billing.subscription.change"],
    ["register", "club.members.read", "club.members.add"],
    ["matrix", "club.roles.read", "club.roles.manage"],
    ["roles", "club.roles.read", "club.roles.manage"],
  ] as const)("%s: read with %s, changed with %s", (key, read, manage) => {
    expect(kinds([read])[key]).toBe("view");
    expect(kinds([read, manage])[key]).toBe("manage");
    expect(kinds([])[key]).toBeUndefined();
  });

  it("signing the reopening of a year is not keeping the books", () => {
    expect(kinds(["club.accounting.read", "club.accounting.sign_reopening"]).accounting).toBe(
      "view",
    );
  });

  it("leave out what the club does not have", () => {
    expect(kinds(["club.budget.read", "club.public_pages.manage"], false)).toEqual({});
  });
});
