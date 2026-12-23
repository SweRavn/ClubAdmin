// SPDX-License-Identifier: AGPL-3.0-only
// Config plugin: turns off GWP-ASan, Android's sampling memory checker. Apps
// have it by default from Android 14, on about 1% of their starts
// (https://developer.android.com/ndk/guides/gwp-asan). When it samples memory
// that Hermes frees on a stack of its own (hoost_make_fcontext), it walks
// past the end of that stack while it records the backtrace, and the app
// dies at the start (CI, 2026-12-23: SIGSEGV in
// android_unsafe_frame_pointer_chase). It finds memory errors in native code
// for its developers and protects nobody, so nothing is lost without it.

import { AndroidConfig, type ConfigPlugin, withAndroidManifest } from "expo/config-plugins";

export function gwpAsanOff(
  manifest: AndroidConfig.Manifest.AndroidManifest,
): AndroidConfig.Manifest.AndroidManifest {
  const application = AndroidConfig.Manifest.getMainApplicationOrThrow(manifest);
  Object.assign(application.$, { "android:gwpAsanMode": "never" });
  return manifest;
}

const withGwpAsanOff: ConfigPlugin = (config) =>
  withAndroidManifest(config, (mod) => {
    mod.modResults = gwpAsanOff(mod.modResults);
    return mod;
  });

export default withGwpAsanOff;
