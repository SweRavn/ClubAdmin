// SPDX-License-Identifier: AGPL-3.0-only
// Expo app configuration. APP_VARIANT picks development, preview or
// production: bundle IDs, names and URL schemes differ, so the variants can be
// installed side by side (every scheme's redirect is registered in
// infra/zitadel/laganda.json). Server URLs come from the environment at
// build time and default to the local Caddy domains (docs/development.md).

import { relative, resolve } from "node:path";

import type { ConfigContext, ExpoConfig } from "expo/config";

// The file itself, not the package: Expo reads this configuration without a bundler.
import { PRODUCT_NAME, PRODUCT_NAME_PATTERN } from "../../packages/shared/src/product-name.ts";
import pkg from "./package.json" with { type: "json" };

/** The app's typeface, Figtree (OFL-1.1): the weights the app uses. */
const FONTS = [
  { file: "Regular", weight: 400 },
  { file: "Italic", weight: 400, style: "italic" as const },
  { file: "Medium", weight: 500 },
  { file: "SemiBold", weight: 600 },
  { file: "Bold", weight: 700 },
  { file: "ExtraBold", weight: 800 },
].map(({ file, ...font }) => ({ path: `./assets/fonts/Figtree-${file}.ttf`, ...font }));

const MICROPHONE = "Record a note at a match.";

export type AppVariant = "development" | "preview" | "production";

/** Added to the app ID, the name and the scheme. */
const VARIANTS: Record<AppVariant, { id: string; name: string; scheme: string }> = {
  development: { id: ".dev", name: " Dev", scheme: "-dev" },
  preview: { id: ".preview", name: " Preview", scheme: "-preview" },
  production: { id: "", name: "", scheme: "" },
};

/** One server: its API and its login. */
export interface ServerAddresses {
  apiUrl: string;
  authIssuer: string;
  authClientId: string;
  /** Zitadel project ID, requested as audience scope (as the web app does). */
  authProjectId: string;
}

/** What the app reads at run time (src/config.ts). */
export interface AppExtra extends ServerAddresses {
  variant: AppVariant;
  /**
   * The test server that those with the right can switch to (S.4, ADR 0086,
   * src/server.ts). Only in the hosted service's own production app; nothing
   * else in the app takes an address.
   */
  testServer?: ServerAddresses;
  /** The persona picker; compiled out of preview and production builds. */
  devAuth: boolean;
  sourceUrl: string;
  /** The product's name (ADR 0071): PRODUCT_NAME when the app is built. */
  productName: string;
}

export function variantOf(value: string | undefined): AppVariant {
  return value === "preview" || value === "production" ? value : "development";
}

/** An address as the app may be built with: https, and nothing but a host. */
function httpsHost(name: string, value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name}: not an address`);
  }
  const plain = url.pathname === "/" && !url.search && !url.hash && !url.username && !url.password;
  if (url.protocol !== "https:" || !plain) throw new Error(`${name}: https://<host>, nothing more`);
  return url.host;
}

/**
 * The test server, all or nothing (S.4, ADR 0086): half of it, http, or a host
 * that production has stops the build.
 */
function testServerOf(
  variant: AppVariant,
  env: NodeJS.ProcessEnv,
  production: ServerAddresses,
): ServerAddresses | undefined {
  if (variant !== "production") return undefined;
  const names = [
    "MOBILE_TEST_API_URL",
    "MOBILE_TEST_AUTH_ISSUER",
    "MOBILE_TEST_CLIENT_ID",
    "MOBILE_TEST_PROJECT_ID",
  ] as const;
  const values = names.map((name) => env[name]?.trim() ?? "");
  if (values.every((value) => value === "")) return undefined;
  const missing = names.filter((_, i) => values[i] === "");
  if (missing.length > 0) throw new Error(`the test server needs all four: ${missing.join(", ")}`);
  const [apiUrl, authIssuer, authClientId, authProjectId] = values as [
    string,
    string,
    string,
    string,
  ];
  const own = [production.apiUrl, production.authIssuer].map((url) => new URL(url).host);
  for (const host of [httpsHost(names[0], apiUrl), httpsHost(names[1], authIssuer)]) {
    if (own.includes(host)) throw new Error(`the test server has production's host: ${host}`);
  }
  return { apiUrl, authIssuer, authClientId, authProjectId };
}

/**
 * Updates from our own server (P3.17, docs/operations/production.md): on when
 * the build has its address, and then only with the certificate that the
 * signature of every update is checked against. Never in development builds.
 */
function updatesOf(
  variant: AppVariant,
  env: NodeJS.ProcessEnv,
  projectRoot: string,
): NonNullable<ExpoConfig["updates"]> {
  const url = env.EXPO_UPDATES_URL;
  const always = { checkAutomatically: "ON_LOAD", fallbackToCacheTimeout: 0 } as const;
  if (!url || variant === "development") return { enabled: false, ...always };
  const certificate = env.EXPO_UPDATES_CERTIFICATE;
  if (!certificate) {
    throw new Error("EXPO_UPDATES_URL needs EXPO_UPDATES_CERTIFICATE (the signing certificate)");
  }
  return {
    enabled: true,
    url,
    ...always,
    // The channel: a preview build never gets a production update.
    requestHeaders: { "expo-channel-name": variant },
    // Expo joins it to the app's directory, an absolute path too.
    codeSigningCertificate: relative(projectRoot, resolve(projectRoot, certificate)),
    codeSigningMetadata: { keyid: "main", alg: "rsa-v1_5-sha256" },
  };
}

export default ({ config, projectRoot }: ConfigContext): ExpoConfig => {
  const env = process.env;
  const variant = variantOf(env.APP_VARIANT);
  const added = VARIANTS[variant];
  // The store identifiers never change (ADR 0071). A self-hosted
  // installation that builds its own app sets its own (production.md); its
  // Zitadel registers the scheme (APP_SCHEME there too, infra/zitadel).
  const appId = `${env.APP_ID || "eu.laganda.app"}${added.id}`;
  const scheme = `${env.APP_SCHEME || "laganda"}${added.scheme}`;
  const productName = env.PRODUCT_NAME || PRODUCT_NAME;
  if (!PRODUCT_NAME_PATTERN.test(productName)) {
    throw new Error("PRODUCT_NAME: letters, digits, spaces and . & -, at most 40 characters");
  }
  const name = `${productName}${added.name}`;
  const apiUrl = env.MOBILE_API_URL ?? "https://api.laganda.localhost";
  // CI's Maestro test of the updates (P3.17) runs a preview build against the
  // local services. A build for a real server never trusts another CA.
  const localCa = variant === "preview" && env.E2E_LOCAL_CA === "true";
  if (localCa && !new URL(apiUrl).hostname.endsWith(".laganda.localhost")) {
    throw new Error("E2E_LOCAL_CA: only for the local services");
  }
  // Invitation links (P3.2): the web's /join/<token> opens the app (Android
  // App Links, iOS Universal Links; the web serves the association files,
  // apps/web/src/server/app-links.ts). The scheme (<scheme>://join/<token>)
  // works without them.
  const webHost = new URL(env.MOBILE_WEB_URL ?? apiUrl.replace("://api.", "://")).host;
  const iosAppId = env.MOBILE_IOS_APP_ID?.trim();
  // Google Play takes a bundle only with a higher number than the last one
  // (scripts/build-for-server.sh counts minutes).
  const versionCode = Number(env.APP_VERSION_CODE || 1);
  if (!Number.isInteger(versionCode) || versionCode < 1 || versionCode > 2_100_000_000) {
    throw new Error("APP_VERSION_CODE: a whole number from 1 to 2100000000");
  }
  const server: ServerAddresses = {
    apiUrl,
    authIssuer: env.AUTH_ISSUER ?? "https://auth.laganda.localhost",
    authClientId: env.AUTH_MOBILE_CLIENT_ID ?? "",
    authProjectId: env.AUTH_PROJECT_ID ?? env.AUTH_AUDIENCE ?? "",
  };
  const testServer = testServerOf(variant, env, server);
  const extra: AppExtra = {
    variant,
    ...server,
    ...(testServer ? { testServer } : {}),
    devAuth: variant === "development" && env.DEV_AUTH !== "false",
    sourceUrl: env.SOURCE_URL ?? "https://github.com/SweRavn/Laganda",
    productName,
  };
  return {
    ...config,
    name,
    slug: "laganda",
    ...(env.EXPO_OWNER ? { owner: env.EXPO_OWNER } : {}),
    version: pkg.version,
    scheme,
    orientation: "portrait",
    userInterfaceStyle: "automatic",
    icon: "./assets/icon.png",
    ios: {
      bundleIdentifier: appId,
      supportsTablet: false,
      config: { usesNonExemptEncryption: false },
      ...(iosAppId ? { associatedDomains: [`applinks:${webHost}`] } : {}),
      infoPlist: {
        NSFaceIDUsageDescription: `Unlock ${productName} with Face ID.`,
      },
    },
    android: {
      package: appId,
      versionCode,
      // Push through Firebase: the app's google-services.json (no secret).
      ...(env.GOOGLE_SERVICES_FILE ? { googleServicesFile: env.GOOGLE_SERVICES_FILE } : {}),
      // Asked for by libraries, used by nothing here. Google Play wants a
      // reason for access to all photos (our picker needs none), and drawing
      // over other apps is for React Native's development menu.
      blockedPermissions: [
        "android.permission.READ_MEDIA_IMAGES",
        ...(variant === "development" ? [] : ["android.permission.SYSTEM_ALERT_WINDOW"]),
      ],
      // The query cache holds names of protected people: never in device backups.
      allowBackup: false,
      adaptiveIcon: {
        foregroundImage: "./assets/icon-foreground.png",
        monochromeImage: "./assets/icon-white.png",
        backgroundColor: "#7f5bb5",
      },
      intentFilters: [
        {
          action: "VIEW",
          autoVerify: true,
          data: [{ scheme: "https", host: webHost, pathPrefix: "/join/" }],
          category: ["BROWSABLE", "DEFAULT"],
        },
      ],
    },
    // Over-the-air updates (ADR 0028): JavaScript updates reach only builds
    // with the same native code (runtime version from the native fingerprint).
    runtimeVersion: { policy: "fingerprint" },
    updates: updatesOf(variant, env, projectRoot),
    plugins: [
      "expo-router",
      "expo-localization",
      "expo-secure-store",
      // One family with its weights on both systems: `fontWeight` chooses the
      // file (src/components/text.tsx). iOS reads the names in the files.
      [
        "expo-font",
        {
          ios: { fonts: FONTS.map((font) => font.path) },
          android: { fonts: [{ fontFamily: "Figtree", fontDefinitions: FONTS }] },
        },
      ],
      // Push notifications (P1.7): Expo Push; the token is registered after login.
      [
        "expo-notifications",
        { defaultChannel: "default", icon: "./assets/icon-notification.png", color: "#7650ad" },
      ],
      ["expo-local-authentication", { faceIDPermission: `Unlock ${productName} with Face ID.` }],
      // Profile pictures (P3.3): taken with the camera or chosen from the library.
      [
        "expo-image-picker",
        {
          photosPermission: "Choose a profile picture from your photos.",
          cameraPermission: "Take a profile picture with the camera.",
          // Never asked for by the pictures; `false` would take the permission
          // from the notes below on Android.
          microphonePermission: MICROPHONE,
        },
      ],
      // Spoken notes at a match (P3.22): asked for at the first one, and
      // nothing is recorded or played in the background.
      ["expo-audio", { microphonePermission: MICROPHONE, enableBackgroundPlayback: false }],
      // Development builds trust Caddy's local CA (never preview or production).
      ["./plugins/with-development-ca.ts", { enabled: variant === "development" || localCa }],
      // A fixed version for dependencies requested by a range (CI's Android build).
      "./plugins/with-pinned-android-dependencies.ts",
      // Android's sampling memory checker crashes Hermes at some starts.
      "./plugins/with-gwp-asan-off.ts",
      // The bundle for Google Play is signed with the upload key.
      ["./plugins/with-upload-signing.ts", { enabled: env.ANDROID_STORE_BUNDLE === "true" }],
    ],
    experiments: { typedRoutes: true },
    extra: {
      ...extra,
      router: {},
      // The Expo project that sends push notifications (src/state/push.ts).
      ...(env.EXPO_PROJECT_ID ? { eas: { projectId: env.EXPO_PROJECT_ID } } : {}),
    },
  };
};
