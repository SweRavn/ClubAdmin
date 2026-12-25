// SPDX-License-Identifier: AGPL-3.0-only
import { ConfigError } from "@laganda/server-kit";
import { describe, expect, it } from "vitest";

import { loadApiConfig } from "./config.ts";

const key = "k".repeat(32);

/** What a production API needs to start (SEC-001). */
const production = {
  NODE_ENV: "production",
  PUBLIC_WEB_URL: "https://club.example.se",
  DATABASE_URL: "x",
  VALKEY_URL: "x",
  ENCRYPTION_MASTER_KEYS: "x",
  BLIND_INDEX_KEY: "x",
  CALENDAR_TOKEN_KEY: key,
  AUTH_ISSUER: "https://auth.example.se",
  AUTH_AUDIENCE: "312345678901234567",
  ZITADEL_API_TOKEN: "token",
};

describe("logins in production (SEC-001, SEC-003)", () => {
  it("starts with issuer, audience and Zitadel's token, and not without any of them", () => {
    expect(loadApiConfig(production).AUTH_AUDIENCE).toBe(production.AUTH_AUDIENCE);
    for (const missing of ["AUTH_ISSUER", "AUTH_AUDIENCE", "ZITADEL_API_TOKEN"]) {
      for (const value of [undefined, ""]) {
        expect(() => loadApiConfig({ ...production, [missing]: value })).toThrow(
          new RegExp(`${missing}: required .*scripts/install.sh`),
        );
      }
    }
  });

  it("refuses the dummy values of .env.example", () => {
    for (const [name, value] of Object.entries({
      AUTH_AUDIENCE: "000000000000000000",
      ZITADEL_API_TOKEN: "change-me",
      BLIND_INDEX_KEY: `${"A".repeat(43)}=`,
      ENCRYPTION_MASTER_KEYS: `example:${"A".repeat(43)}=`,
      CALENDAR_TOKEN_KEY: "change-me-to-32-or-more-random-characters",
    })) {
      expect(() => loadApiConfig({ ...production, [name]: value })).toThrow(
        new RegExp(`${name}: still has its dummy value`),
      );
    }
    expect(() =>
      loadApiConfig({ ...production, AUTH_ISSUER: "https://auth.laganda.localhost" }),
    ).toThrow(/AUTH_ISSUER: is not a public address/);
    // A test installation on the machine itself is all local.
    expect(
      loadApiConfig({
        ...production,
        PUBLIC_WEB_URL: "https://laganda.localhost",
        AUTH_ISSUER: "https://auth.laganda.localhost",
      }).AUTH_ISSUER,
    ).toBe("https://auth.laganda.localhost");
  });

  it("needs no Zitadel on a load-test stack, but never an issuer without its audience", () => {
    const load = {
      ...production,
      LOAD_TEST: "true",
      DEV_AUTH: "true",
      DEV_AUTH_KEY: key,
      PUBLIC_WEB_URL: "https://ci.laganda.test",
      PUBLIC_API_URL: "https://api.ci.laganda.test",
      AUTH_ISSUER: undefined,
      AUTH_AUDIENCE: undefined,
      ZITADEL_API_TOKEN: undefined,
    };
    expect(loadApiConfig(load).LOAD_TEST).toBe(true);
    for (const env of [load, { NODE_ENV: "development" }, { NODE_ENV: "test" }]) {
      expect(() => loadApiConfig({ ...env, AUTH_ISSUER: "https://auth.laganda.test" })).toThrow(
        /AUTH_AUDIENCE: required with AUTH_ISSUER/,
      );
    }
  });
});

describe("DEV_AUTH startup guard", () => {
  it("is allowed in development on a self-hosted deployment", () => {
    expect(
      loadApiConfig({ NODE_ENV: "development", DEV_AUTH: "true", DEV_AUTH_KEY: key }).DEV_AUTH,
    ).toBe(true);
  });

  it("refuses to start in production, in tests and on the hosted service", () => {
    for (const env of [
      {
        NODE_ENV: "production",
        DATABASE_URL: "x",
        VALKEY_URL: "x",
        ENCRYPTION_MASTER_KEYS: "x",
        BLIND_INDEX_KEY: "x",
      },
      { NODE_ENV: "test" },
      { NODE_ENV: "development", DEPLOYMENT_MODE: "hosted" },
    ]) {
      expect(() => loadApiConfig({ ...env, DEV_AUTH: "true", DEV_AUTH_KEY: key })).toThrow(
        ConfigError,
      );
      expect(() => loadApiConfig({ ...env, DEV_AUTH: "true", DEV_AUTH_KEY: key })).toThrow(
        /DEV_AUTH/,
      );
    }
  });

  it("needs the development key", () => {
    expect(() => loadApiConfig({ NODE_ENV: "development", DEV_AUTH: "true" })).toThrow(
      /DEV_AUTH_KEY/,
    );
  });
});
