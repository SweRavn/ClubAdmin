// SPDX-License-Identifier: AGPL-3.0-only
import { signWithUploadKey } from "./with-upload-signing.ts";

const GRADLE = `android {
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // Caution!
            signingConfig signingConfigs.debug
            minifyEnabled true
        }
    }
}
`;

describe("signing for Google Play", () => {
  const signed = signWithUploadKey(GRADLE);

  it("signs release builds with the upload key, and debug builds as before", () => {
    const buildTypes = signed.slice(signed.indexOf("buildTypes"));
    expect(buildTypes.match(/signingConfig \S+/g)).toEqual([
      "signingConfig signingConfigs.debug",
      "signingConfig signingConfigs.upload",
    ]);
  });

  it("reads the key from the environment and stops without it", () => {
    expect(signed).toContain('storePassword System.getenv("ANDROID_UPLOAD_KEYSTORE_PASSWORD")');
    expect(signed).toContain("throw new GradleException");
  });

  it("changes nothing the second time, and refuses a file it does not know", () => {
    expect(signWithUploadKey(signed)).toBe(signed);
    expect(() => signWithUploadKey("android {}")).toThrow(/no longer looks/);
  });
});
