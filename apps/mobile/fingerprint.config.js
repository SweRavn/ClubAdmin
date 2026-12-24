// SPDX-License-Identifier: AGPL-3.0-only
// What the runtime version (`policy: "fingerprint"`) is made of (P3.17, ADR
// 0028): an update reaches the apps whose native code has the same hash, so
// everything native must be in it, and nothing that differs between two
// builds of the same native code (the commit in SOURCE_URL, the version code,
// where the certificate lies on the machine). The native build and
// scripts/publish-app-update.sh both read this file.
/* eslint-disable @typescript-eslint/no-require-imports -- @expo/fingerprint loads it as CommonJS */
const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const path = require("node:path");

/** The app's configuration, without what does not reach the native code. */
function nativeConfig(contents) {
  const config = JSON.parse(contents);
  // Read by the JavaScript, and every update brings its own.
  delete config.extra;
  delete config.version;
  delete config.android?.versionCode;
  delete config.ios?.buildNumber;
  // How the file is signed, not what is in it.
  config.plugins = config.plugins?.filter(
    (plugin) => !(Array.isArray(plugin) && /with-upload-signing/.test(plugin[0])),
  );
  // The certificate itself: apps built with another one (a new key) cannot
  // read these updates, so they get a runtime version of their own.
  if (config.updates?.codeSigningCertificate) {
    config.updates.codeSigningCertificate = createHash("sha256")
      .update(readFileSync(path.resolve(__dirname, config.updates.codeSigningCertificate)))
      .digest("hex");
  }
  return JSON.stringify(config);
}

/** @type {import("@expo/fingerprint").Config} */
module.exports = {
  sourceSkips: ["PackageJsonScriptsAll", "GitIgnore"],
  fileHookTransform: (source, chunk) =>
    source.type === "contents" && source.id === "expoConfig" ? nativeConfig(chunk) : chunk,
};
