// SPDX-License-Identifier: AGPL-3.0-only
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { proxy } from "../proxy.ts";
import { isTestServer } from "./config.ts";

describe("a test server (ADR 0075)", () => {
  afterEach(() => vi.unstubAllEnvs());
  const robots = () =>
    proxy(new NextRequest("https://test.laganda.example/")).headers.get("x-robots-tag");

  it("tells search engines to stay out", () => {
    vi.stubEnv("TEST_SERVER", "true");
    expect(isTestServer()).toBe(true);
    expect(robots()).toBe("noindex, nofollow");
  });

  it("changes nothing in production", () => {
    vi.stubEnv("TEST_SERVER", undefined);
    expect(isTestServer()).toBe(false);
    expect(robots()).toBeNull();
  });
});
