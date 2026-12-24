// SPDX-License-Identifier: AGPL-3.0-only
// A small `expo export`, for tests.

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function testExport(text: string): string {
  const dir = mkdtempSync(join(tmpdir(), "updates-test-"));
  const write = (path: string, content: string) => {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), content);
  };
  write("_expo/static/js/android/entry.hbc", `android ${text}`);
  write("_expo/static/js/ios/entry.hbc", `ios ${text}`);
  write("assets/0f0f", "an image");
  const assets = [{ path: "assets/0f0f", ext: "png" }];
  write(
    "metadata.json",
    JSON.stringify({
      version: 0,
      bundler: "metro",
      fileMetadata: {
        android: { bundle: "_expo/static/js/android/entry.hbc", assets },
        ios: { bundle: "_expo/static/js/ios/entry.hbc", assets },
      },
    }),
  );
  return dir;
}

/** The app's configuration as packUpdate reads it. */
export const testAppConfig = {
  name: "Test",
  updates: { url: "https://updates.example.org/manifest", enabled: true },
  extra: { apiUrl: "https://api.example.org" },
};
