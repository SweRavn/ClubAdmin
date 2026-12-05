// SPDX-License-Identifier: AGPL-3.0-only
// Expo app configuration. APP_VARIANT picks development, preview or
// production: bundle IDs, names and URL schemes differ, so the variants can be
// installed side by side (every scheme's redirect is registered in
// infra/zitadel/clubadmin.json). Server URLs come from the environment at
// build time and default to the local Caddy domains (docs/development.md).

import type { ConfigContext, ExpoConfig } from "expo/config";

import pkg from "./package.json" with { type: "json" };

export type AppVariant = "development" | "preview" | "production";

const VARIANTS: Record<AppVariant, { suffix: string; name: string; scheme: string }> = {
  development: { suffix: ".dev", name: "ClubAdmin Dev", scheme: "clubadmin-dev" },
  preview: { suffix: ".preview", name: "ClubAdmin Preview", scheme: "clubadmin-preview" },
  production: { suffix: "", name: "ClubAdmin", scheme: "clubadmin" },
};

/** What the app reads at run time (src/config.ts). */
export interface AppExtra {
  variant: AppVariant;
  apiUrl: string;
  authIssuer: string;
  authClientId: string;
  /** Zitadel project ID, requested as audience scope (as the web app does). */
  authProjectId: string;
  /** The persona picker; compiled out of preview and production builds. */
  devAuth: boolean;
  sourceUrl: string;
}

export function variantOf(value: string | undefined): AppVariant {
  return value === "preview" || value === "production" ? value : "development";
}

export default ({ config }: ConfigContext): ExpoConfig => {
  const env = process.env;
  const variant = variantOf(env.APP_VARIANT);
  const { suffix, name, scheme } = VARIANTS[variant];
  const appId = `${env.APP_ID ?? "org.clubadmin.app"}${suffix}`;
  const updatesUrl = env.EXPO_UPDATES_URL;
  const apiUrl = env.MOBILE_API_URL ?? "https://api.clubadmin.localhost";
  // Invitation links (P3.2): the web's /join/<token> opens the app (Android
  // App Links, iOS Universal Links; the web serves the association files,
  // apps/web/src/server/app-links.ts). The scheme (<scheme>://join/<token>)
  // works without them.
  const webHost = new URL(env.MOBILE_WEB_URL ?? apiUrl.replace("://api.", "://")).host;
  const iosAppId = env.MOBILE_IOS_APP_ID?.trim();
  const extra: AppExtra = {
    variant,
    apiUrl,
    authIssuer: env.AUTH_ISSUER ?? "https://auth.clubadmin.localhost",
    authClientId: env.AUTH_MOBILE_CLIENT_ID ?? "",
    authProjectId: env.AUTH_PROJECT_ID ?? env.AUTH_AUDIENCE ?? "",
    devAuth: variant === "development" && env.DEV_AUTH !== "false",
    sourceUrl: env.SOURCE_URL ?? "https://github.com/SweRavn/ClubAdmin",
  };
  return {
    ...config,
    name,
    slug: "clubadmin",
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
        NSFaceIDUsageDescription: "Unlock ClubAdmin with Face ID.",
      },
    },
    android: {
      package: appId,
      // The query cache holds names of protected people: never in device backups.
      allowBackup: false,
      adaptiveIcon: { foregroundImage: "./assets/icon.png", backgroundColor: "#1f4e79" },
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
    updates: {
      enabled: Boolean(updatesUrl),
      ...(updatesUrl ? { url: updatesUrl } : {}),
      checkAutomatically: "ON_LOAD",
      fallbackToCacheTimeout: 0,
    },
    plugins: [
      "expo-router",
      "expo-localization",
      "expo-secure-store",
      // Push notifications (P1.7): Expo Push; the token is registered after login.
      ["expo-notifications", { defaultChannel: "default" }],
      ["expo-local-authentication", { faceIDPermission: "Unlock ClubAdmin with Face ID." }],
      // Profile pictures (P3.3): taken with the camera or chosen from the library.
      [
        "expo-image-picker",
        {
          photosPermission: "Choose a profile picture from your photos.",
          cameraPermission: "Take a profile picture with the camera.",
          microphonePermission: false,
        },
      ],
      // Development builds trust Caddy's local CA (never preview or production).
      ["./plugins/with-development-ca.ts", { enabled: variant === "development" }],
      // A fixed version for dependencies requested by a range (CI's Android build).
      "./plugins/with-pinned-android-dependencies.ts",
    ],
    experiments: { typedRoutes: true },
    extra: { ...extra, router: {} },
  };
};
