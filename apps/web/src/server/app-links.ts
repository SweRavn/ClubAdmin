// SPDX-License-Identifier: AGPL-3.0-only
// App links (P3.2, ADR 0020): an invitation link (/join/<token>) opens the
// app when it is installed. Android checks /.well-known/assetlinks.json,
// iOS /.well-known/apple-app-site-association; both come from the
// environment and are not served when it does not name the app.

import type { WebConfig } from "./config.ts";

/** The paths the app opens itself. */
export const APP_LINK_PATHS = ["/join/*"] as const;

export function androidAssetLinks(config: WebConfig): unknown[] | null {
  const fingerprints = (config.MOBILE_ANDROID_CERT_SHA256 ?? "")
    .split(",")
    .map((f) => f.trim().toUpperCase())
    .filter((f) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(f));
  if (fingerprints.length === 0) return null;
  return [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: config.MOBILE_ANDROID_PACKAGE,
        sha256_cert_fingerprints: fingerprints,
      },
    },
  ];
}

export function appleAppSiteAssociation(config: WebConfig): unknown {
  const appId = config.MOBILE_IOS_APP_ID?.trim();
  if (!appId || !/^[A-Z0-9]{10}\.[A-Za-z0-9.-]+$/.test(appId)) return null;
  return {
    applinks: {
      details: [{ appIDs: [appId], components: APP_LINK_PATHS.map((path) => ({ "/": path })) }],
    },
  };
}
