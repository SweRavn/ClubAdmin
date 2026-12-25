// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { shownBlocks } from "./public-site";

it("leaves out a kind of block that this web does not know yet", () => {
  type Blocks = Parameters<typeof shownBlocks>[0];
  const blocks = [
    { key: "about", text: "Hej" },
    { key: "something_new", rows: [] },
    { key: "contacts", contacts: [] },
  ] as unknown as Blocks;
  expect(shownBlocks(blocks).map((b) => b.key)).toEqual(["about", "contacts"]);
});
