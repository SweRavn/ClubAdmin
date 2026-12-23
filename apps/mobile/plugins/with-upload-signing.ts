// SPDX-License-Identifier: AGPL-3.0-only
// Config plugin for the bundle Google Play gets: signed with the upload key
// (Google signs what phones install, docs/operations/google-play.md). The
// project Expo generates signs release builds with React Native's debug key,
// which anyone has. With `enabled`, Gradle reads the key from the environment
// and stops without it, so a bundle is never signed with the debug key by
// mistake. The passwords are read when Gradle runs, never written to a file.

import { type ConfigPlugin, withAppBuildGradle } from "expo/config-plugins";

/** What Gradle reads from the environment. */
export const UPLOAD_KEY_VARIABLES = [
  "ANDROID_UPLOAD_KEYSTORE",
  "ANDROID_UPLOAD_KEYSTORE_PASSWORD",
  "ANDROID_UPLOAD_KEY_ALIAS",
] as const;

const SIGNING_CONFIGS = "    signingConfigs {\n";
const RELEASE_WITH_DEBUG_KEY =
  /(\n {8}release \{(?:(?!\n {8}\})[\s\S])*?signingConfig signingConfigs\.)debug/;

export function signWithUploadKey(gradle: string): string {
  if (gradle.includes("signingConfigs.upload")) return gradle;
  if (!gradle.includes(SIGNING_CONFIGS) || !RELEASE_WITH_DEBUG_KEY.test(gradle)) {
    throw new Error("with-upload-signing: app/build.gradle no longer looks as expected");
  }
  const variables = UPLOAD_KEY_VARIABLES.map((name) => `"${name}"`).join(", ");
  return gradle
    .replace(
      SIGNING_CONFIGS,
      () => `${SIGNING_CONFIGS}        upload {
            [${variables}].each { name ->
                if (!System.getenv(name)) throw new GradleException("\${name} is not set: the bundle for Google Play needs the upload key")
            }
            storeFile file(System.getenv("ANDROID_UPLOAD_KEYSTORE"))
            storePassword System.getenv("ANDROID_UPLOAD_KEYSTORE_PASSWORD")
            keyAlias System.getenv("ANDROID_UPLOAD_KEY_ALIAS")
            // PKCS#12 keystores have one password.
            keyPassword System.getenv("ANDROID_UPLOAD_KEYSTORE_PASSWORD")
        }
`,
    )
    .replace(RELEASE_WITH_DEBUG_KEY, (_, before: string) => `${before}upload`);
}

const withUploadSigning: ConfigPlugin<{ enabled: boolean }> = (config, { enabled }) =>
  enabled
    ? withAppBuildGradle(config, (mod) => {
        mod.modResults.contents = signWithUploadKey(mod.modResults.contents);
        return mod;
      })
    : config;

export default withUploadSigning;
