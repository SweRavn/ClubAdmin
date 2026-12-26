// SPDX-License-Identifier: AGPL-3.0-only
// What the build's settings make of the app (app.config.ts) and of the
// runtime version (fingerprint.config.js).
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import appConfig from "../app.config.ts";
import { FONT_FAMILY } from "./theme.ts";

// Plain JavaScript: @expo/fingerprint loads it as it is.
const fingerprint = jest.requireActual<{
  fileHookTransform(source: { type: string; id: string }, chunk: string): string;
}>("../fingerprint.config.js");

const env = process.env;
beforeEach(() => {
  process.env = { ...env };
});
afterEach(() => {
  process.env = env;
});

function config(settings: Record<string, string>) {
  Object.assign(process.env, settings);
  return appConfig({ config: {}, projectRoot: "/repo/apps/mobile" } as never);
}

const updates = {
  EXPO_UPDATES_URL: "https://updates.example.org/manifest",
  EXPO_UPDATES_CERTIFICATE: "./certificate.pem",
};

describe("app updates in the app's configuration", () => {
  it("are off without a server", () => {
    expect(config({ APP_VARIANT: "production" }).updates).toMatchObject({ enabled: false });
  });

  it("are off in development builds", () => {
    expect(config({ APP_VARIANT: "development", ...updates }).updates).toMatchObject({
      enabled: false,
    });
  });

  it("ask for their own channel and check the signature", () => {
    expect(config({ APP_VARIANT: "preview", ...updates }).updates).toMatchObject({
      enabled: true,
      url: updates.EXPO_UPDATES_URL,
      requestHeaders: { "expo-channel-name": "preview" },
      codeSigningCertificate: "certificate.pem",
      codeSigningMetadata: { keyid: "main", alg: "rsa-v1_5-sha256" },
    });
  });

  it("find a certificate outside the repository (Expo joins its path to the app's)", () => {
    const { codeSigningCertificate } =
      config({
        APP_VARIANT: "production",
        ...updates,
        EXPO_UPDATES_CERTIFICATE: "/home/me/app-updates/certificate.pem",
      }).updates ?? {};
    expect(join("/repo/apps/mobile", codeSigningCertificate ?? "")).toBe(
      "/home/me/app-updates/certificate.pem",
    );
  });

  it("are never on without a certificate", () => {
    expect(() =>
      config({ APP_VARIANT: "production", EXPO_UPDATES_URL: updates.EXPO_UPDATES_URL }),
    ).toThrow("EXPO_UPDATES_CERTIFICATE");
  });

  it("a preview build trusts the local CA for the local services only", () => {
    const e2e = { APP_VARIANT: "preview", E2E_LOCAL_CA: "true" };
    const plugin = (c: ReturnType<typeof config>) =>
      c.plugins?.find((p) => Array.isArray(p) && p[0] === "./plugins/with-development-ca.ts");
    expect(plugin(config({ APP_VARIANT: "preview" }))?.[1]).toEqual({ enabled: false });
    expect(plugin(config(e2e))?.[1]).toEqual({ enabled: true });
    expect(() => config({ ...e2e, MOBILE_API_URL: "https://api.example.org" })).toThrow(
      "E2E_LOCAL_CA",
    );
    const production = config({ ...e2e, APP_VARIANT: "production" });
    expect(plugin(production)?.[1]).toEqual({ enabled: false });
  });
});

describe("the typeface in the app's configuration", () => {
  const plugin = config({}).plugins?.find((p) => Array.isArray(p) && p[0] === "expo-font");
  const { ios, android } = (plugin as [string, FontProps])[1];
  interface FontProps {
    ios: { fonts: string[] };
    android: {
      fonts: {
        fontFamily: string;
        fontDefinitions: { path: string; weight: number; style?: string }[];
      }[];
    };
  }

  it("has files that exist, the same on both systems", () => {
    const [family] = android.fonts;
    expect(android.fonts).toHaveLength(1);
    expect(family?.fontFamily).toBe(FONT_FAMILY);
    expect(family?.fontDefinitions.map((f) => f.path)).toEqual(ios.fonts);
    for (const file of ios.fonts) expect(existsSync(join(__dirname, "..", file))).toBe(true);
  });

  it("has every weight that a style in the app can choose", () => {
    const weights = android.fonts[0]?.fontDefinitions.filter((f) => !f.style).map((f) => f.weight);
    expect(weights).toEqual([400, 500, 600, 700, 800]);
  });
});

describe("the runtime version", () => {
  const dir = mkdtempSync(join(tmpdir(), "fingerprint-test-"));
  afterAll(() => rmSync(dir, { recursive: true }));
  const certificate = (name: string, contents: string) => {
    const file = join(dir, name);
    writeFileSync(file, contents);
    return file;
  };
  const hash = (config: object, id = "expoConfig") =>
    fingerprint.fileHookTransform({ type: "contents", id }, JSON.stringify(config));
  const base = { updates: { codeSigningCertificate: certificate("a", "one") } };

  it("is the same for another commit, version code or place of the certificate", () => {
    expect(
      hash({
        updates: { codeSigningCertificate: certificate("b", "one") },
        android: { versionCode: 7 },
        version: "2",
        extra: { sourceUrl: "x" },
      }),
    ).toBe(hash({ ...base, android: {} }));
  });

  it("is another with another certificate or native setting", () => {
    expect(hash({ updates: { codeSigningCertificate: certificate("c", "two") } })).not.toBe(
      hash(base),
    );
    expect(hash({ ...base, android: { allowBackup: true } })).not.toBe(hash(base));
  });

  it("leaves everything else as it is", () => {
    expect(hash({ extra: 1 }, "other")).toBe('{"extra":1}');
  });
});

describe("the test server in the app's configuration (S.4, ADR 0086)", () => {
  const production = {
    APP_VARIANT: "production",
    MOBILE_API_URL: "https://api.example.org",
    AUTH_ISSUER: "https://auth.example.org",
  };
  const test = {
    MOBILE_TEST_API_URL: "https://api.test.example.org",
    MOBILE_TEST_AUTH_ISSUER: "https://auth.test.example.org",
    MOBILE_TEST_CLIENT_ID: "client",
    MOBILE_TEST_PROJECT_ID: "project",
  };

  it("is there with all four values", () => {
    expect(config({ ...production, ...test }).extra).toMatchObject({
      apiUrl: "https://api.example.org",
      testServer: {
        apiUrl: "https://api.test.example.org",
        authIssuer: "https://auth.test.example.org",
        authClientId: "client",
        authProjectId: "project",
      },
    });
  });

  it("is not there without them, nor in another variant", () => {
    expect(config(production).extra).not.toHaveProperty("testServer");
    for (const APP_VARIANT of ["preview", "development"])
      expect(config({ ...production, ...test, APP_VARIANT }).extra).not.toHaveProperty(
        "testServer",
      );
  });

  it.each(Object.keys(test))("the build stops without %s", (name) => {
    expect(() => config({ ...production, ...test, [name]: "" })).toThrow(name);
  });

  it.each([
    ["http", { MOBILE_TEST_API_URL: "http://api.test.example.org" }],
    ["no address", { MOBILE_TEST_AUTH_ISSUER: "auth.test.example.org" }],
    ["a path", { MOBILE_TEST_API_URL: "https://api.test.example.org/x" }],
    ["a login in the address", { MOBILE_TEST_API_URL: "https://a:b@api.test.example.org" }],
    ["production's API", { MOBILE_TEST_API_URL: "https://API.example.org" }],
    ["production's login", { MOBILE_TEST_AUTH_ISSUER: "https://auth.example.org/" }],
    ["production's login as the API", { MOBILE_TEST_API_URL: "https://auth.example.org" }],
  ])("the build stops with %s", (_what, wrong) => {
    expect(() => config({ ...production, ...test, ...wrong })).toThrow();
  });
});
