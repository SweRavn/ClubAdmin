// SPDX-License-Identifier: AGPL-3.0-only
import { supportPagePath } from "@laganda/shared";
import { expect, it } from "vitest";

import { kindOfPage } from "./ask-support.tsx";

it("takes everything that says who out of an address before it leaves the browser", () => {
  const id = "0199a000-0000-7000-8001-000000000001";
  expect(kindOfPage(`/clubs/${id}/members/${id}`)).toBe("/clubs/:id/members/:id");
  expect(kindOfPage("/me/platform-messages")).toBe("/me/platform-messages");
  expect(kindOfPage("/clubs/find/Strandvikens%20VK")).toBe("/clubs/find/:id");
  expect(kindOfPage("/")).toBe("/");
  // The server's own check changes nothing more.
  expect(supportPagePath(kindOfPage(`/groups/${id}/members`))).toBe("/groups/:id/members");
});
