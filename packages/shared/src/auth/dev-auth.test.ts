// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { devAuthViolation, isPrivateUrl } from "./dev-auth.ts";

const base = { DEV_AUTH: true, NODE_ENV: "development", DEPLOYMENT_MODE: "self_hosted" };

describe("devAuthViolation", () => {
  it("allows DEV_AUTH in development on a self-hosted deployment", () => {
    expect(devAuthViolation(base)).toBeNull();
    expect(devAuthViolation({ ...base, DEV_AUTH: false, NODE_ENV: "production" })).toBeNull();
  });

  it("refuses DEV_AUTH in production without LOAD_TEST, and on the hosted service", () => {
    expect(devAuthViolation({ ...base, NODE_ENV: "production" })).toMatch(/NODE_ENV=development/);
    expect(devAuthViolation({ ...base, DEPLOYMENT_MODE: "hosted" })).toMatch(/hosted/);
  });

  it("allows LOAD_TEST in production only with URLs that are not public", () => {
    const load = {
      ...base,
      NODE_ENV: "production",
      LOAD_TEST: true,
      PUBLIC_WEB_URL: "https://app.ci.clubadmin.test",
      PUBLIC_API_URL: "https://api.ci.clubadmin.test",
    };
    expect(devAuthViolation(load)).toBeNull();
    expect(devAuthViolation({ ...load, PUBLIC_API_URL: "http://10.0.0.5:4000" })).toBeNull();
    expect(devAuthViolation({ ...load, PUBLIC_API_URL: "https://api.example.se" })).toMatch(
      /public URL \(https:\/\/api\.example\.se\)/,
    );
    expect(devAuthViolation({ ...load, DEPLOYMENT_MODE: "hosted" })).toMatch(/LOAD_TEST/);
    expect(
      devAuthViolation({ ...load, PUBLIC_WEB_URL: undefined, PUBLIC_API_URL: undefined }),
    ).toMatch(/needs/);
    // LOAD_TEST alone (DEV_AUTH off) is still checked.
    expect(
      devAuthViolation({ ...load, DEV_AUTH: false, PUBLIC_WEB_URL: "https://klubb.se" }),
    ).toMatch(/public URL/);
  });
});

describe("isPrivateUrl", () => {
  it.each([
    ["https://clubadmin.localhost", true],
    ["http://localhost:4000", true],
    ["https://api.ci.clubadmin.test", true],
    ["https://app.lab.internal", true],
    ["http://127.0.0.1:8080", true],
    ["http://192.168.1.20", true],
    ["http://172.20.0.3", true],
    ["http://100.100.1.1", true],
    ["http://[::1]:4000", true],
    ["http://[fd12:3456::1]", true],
    ["https://klubben.se", false],
    ["https://localhost.example.com", false],
    ["http://172.32.0.1", false],
    ["http://8.8.8.8", false],
    ["not a url", false],
  ])("%s → %s", (url, expected) => {
    expect(isPrivateUrl(url)).toBe(expected);
  });
});
