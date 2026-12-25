// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from "vitest";

import { keep, KEEP_MS } from "./installation.ts";

describe("what the footer keeps", () => {
  it("asks once, also for many pages at once", async () => {
    const load = vi.fn(() => Promise.resolve("a"));
    const kept = keep(load, () => 0);
    expect(await Promise.all([kept.get(), kept.get(), kept.get()])).toEqual(["a", "a", "a"]);
    expect(await kept.get()).toBe("a");
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("answers with the old value while it reads a new one, and keeps it if the API fails", async () => {
    let time = 0;
    const load = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce("a")
      .mockResolvedValueOnce("b")
      .mockRejectedValue(new Error("off"));
    const kept = keep(load, () => time);
    expect(await kept.get()).toBe("a");
    time = KEEP_MS;
    expect(await kept.get()).toBe("a");
    await vi.waitFor(async () => expect(await kept.get()).toBe("b"));
    time = 2 * KEEP_MS;
    expect(await kept.get()).toBe("b");
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(3));
    expect(await kept.get()).toBe("b");
  });

  it("does not ask at every page while the API is down", async () => {
    const load = vi.fn(() => Promise.resolve(null));
    const kept = keep(load, () => 0);
    expect(await kept.get()).toBeNull();
    expect(await kept.get()).toBeNull();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("forgets: an answer asked for before a change is not kept", async () => {
    let answer: (value: string) => void = () => undefined;
    const load = vi
      .fn<() => Promise<string>>()
      .mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
      .mockResolvedValue("new");
    const kept = keep(load, () => 0);
    const before = kept.get();
    kept.clear();
    answer("old");
    await before;
    expect(await kept.get()).toBe("new");
  });
});
