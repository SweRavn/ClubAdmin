// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { androidAssetLinks, appleAppSiteAssociation } from "./app-links.ts";
import { parseWebConfig } from "./config.ts";

const fingerprint = Array.from({ length: 32 }, () => "ab").join(":");

describe("app links (P3.2)", () => {
  it("are not served unless the environment names the app", () => {
    const config = parseWebConfig({ NODE_ENV: "test" });
    expect(androidAssetLinks(config)).toBeNull();
    expect(appleAppSiteAssociation(config)).toBeNull();
  });

  it("name the Android package and its valid fingerprints", () => {
    const config = parseWebConfig({
      NODE_ENV: "test",
      MOBILE_ANDROID_PACKAGE: "org.example.app",
      MOBILE_ANDROID_CERT_SHA256: `${fingerprint}, not-a-fingerprint`,
    });
    expect(androidAssetLinks(config)).toEqual([
      {
        relation: ["delegate_permission/common.handle_all_urls"],
        target: {
          namespace: "android_app",
          package_name: "org.example.app",
          sha256_cert_fingerprints: [fingerprint.toUpperCase()],
        },
      },
    ]);
  });

  it("let the iOS app open invitation links only", () => {
    const config = parseWebConfig({
      NODE_ENV: "test",
      MOBILE_IOS_APP_ID: "ABCDE12345.org.example.app",
    });
    expect(appleAppSiteAssociation(config)).toEqual({
      applinks: {
        details: [{ appIDs: ["ABCDE12345.org.example.app"], components: [{ "/": "/join/*" }] }],
      },
    });
  });
});
