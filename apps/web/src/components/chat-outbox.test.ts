// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { ApiRefusal, isTemporary, retryDelayMs } from "./chat-outbox.ts";

describe("sending a chat message again", () => {
  it("waits longer after each failure, at most a minute", () => {
    expect([1, 2, 3, 5, 6, 50].map(retryDelayMs)).toEqual([
      2_000, 4_000, 8_000, 32_000, 60_000, 60_000,
    ]);
  });

  it("tries again by itself only when the answer may be another", () => {
    expect(isTemporary(new TypeError("Failed to fetch"))).toBe(true);
    expect([408, 429, 500, 502, 503].every((s) => isTemporary(new ApiRefusal(s, undefined)))).toBe(
      true,
    );
    expect([400, 401, 403, 404, 409, 422].some((s) => isTemporary(new ApiRefusal(s, "no")))).toBe(
      false,
    );
  });
});
