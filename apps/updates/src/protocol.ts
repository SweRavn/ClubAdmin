// SPDX-License-Identifier: AGPL-3.0-only
// The Expo Updates protocol, version 1 (docs.expo.dev/technical-specs/
// expo-updates-1), as far as the app uses it. The manifests and directives
// were signed when they were published and are passed on byte for byte.

import { randomBytes } from "node:crypto";

import { z } from "@laganda/shared";

/** The headers of an update check. Anything else the app sends is not read. */
export const CheckHeadersSchema = z.object({
  "expo-protocol-version": z.literal("1"),
  "expo-platform": z.enum(["android", "ios"]),
  "expo-runtime-version": z.string().min(1).max(128),
  /** The app's variant (apps/mobile/app.config.ts). */
  "expo-channel-name": z.string().min(1).max(40),
  "expo-current-update-id": z.string().max(64).optional(),
});
export type CheckHeaders = z.infer<typeof CheckHeadersSchema>;

export interface ServedRelease {
  id: string;
  /** A manifest, or the directive back to the app's own bundle. */
  kind: "update" | "embedded";
  body: string;
  signature: string;
}

export const PROTOCOL_HEADERS = {
  "expo-protocol-version": "1",
  "expo-sfv-version": "0",
  "cache-control": "private, max-age=0",
} as const;

/** The multipart answer with one signed part. */
export function multipart(release: ServedRelease): { contentType: string; body: string } {
  const boundary = `update-${randomBytes(18).toString("hex")}`;
  const name = release.kind === "update" ? "manifest" : "directive";
  return {
    contentType: `multipart/mixed; boundary=${boundary}`,
    body: [
      `--${boundary}`,
      `content-disposition: form-data; name="${name}"`,
      "content-type: application/json; charset=utf-8",
      `expo-signature: ${release.signature}`,
      "",
      release.body,
      `--${boundary}--`,
      "",
    ].join("\r\n"),
  };
}
