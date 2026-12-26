// SPDX-License-Identifier: AGPL-3.0-only
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Permission } from "@laganda/shared";
import { describe, expect, it } from "vitest";

import {
  ADMINISTRATION_SECTIONS,
  entryOf,
  MENU_SECTIONS,
  partsFor,
  sectionOf,
} from "./sections.ts";

const ALL = [...MENU_SECTIONS, ...ADMINISTRATION_SECTIONS];
const section = (key: string) => ALL.find((s) => s.key === key)!;

describe("the parts of a club", () => {
  it.each(ALL.flatMap((s) => s.parts.map((p) => [p.path, p] as const)))(
    "%s is a page",
    (address, part) => {
      const app = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../app/(app)");
      expect(existsSync(path.join(app, "clubs/[clubId]", address, "page.tsx"))).toBe(true);
      expect(sectionOf(address)?.part).toBe(part);
    },
  );

  it("a page below a part belongs to the nearest one", () => {
    expect(sectionOf("/fees/invoices/1")?.part.key).toBe("invoices");
    expect(sectionOf("/fees/other")?.part.key).toBe("overview");
    expect(sectionOf("/folders/1")?.part.key).toBe("club-documents");
    expect(sectionOf("/feesible")).toBeNull();
    expect(sectionOf("/settings")).toBeNull();
  });

  it("shows only what the person may open", () => {
    const parts = (permissions: Permission[]) =>
      partsFor(section("members"), permissions).map((p) => p.key);
    expect(parts([])).toEqual([]);
    expect(parts(["club.sizes.read"])).toEqual(["sizes"]);
    expect(parts(["club.members.read", "club.waitlists.read"])).toEqual(["members", "waitlists"]);
  });

  it("begins at the first part the person may open", () => {
    const entry = (key: string, permissions: Permission[]) =>
      entryOf(section(key), partsFor(section(key), permissions));
    expect(entry("calendar", ["club.events.read", "club.bookings.rent"])).toEqual({
      path: "/events",
      label: "nav.calendar",
    });
    expect(entry("members", ["club.join_requests.manage"])).toEqual({
      path: "/join-requests",
      label: "joinRequests.title",
    });
    expect(entry("members", ["club.members.read"]).label).toBe("nav.members");
  });
});
