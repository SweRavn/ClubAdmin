// SPDX-License-Identifier: AGPL-3.0-only
// The signature on what Zitadel's Actions v2 sends our targets (requests
// before they run, events after they happened).

import { createHmac, timingSafeEqual } from "node:crypto";

export const SIGNATURE_HEADER = "zitadel-signature";

/** Zitadel's own tolerance for the signature's timestamp. */
const TOLERANCE_SECONDS = 300;

/**
 * `ZITADEL-Signature: t=<unix seconds>,v1=<hex>[,v1=…]`: HMAC-SHA256 over
 * "<t>.<raw body>" with the target's signing key.
 */
export function verifyZitadelSignature(
  header: string | string[] | undefined,
  rawBody: Buffer,
  signingKey: string,
  now: number = Date.now(),
): boolean {
  if (typeof header !== "string") return false;
  const parts = header.split(",").map((part) => part.trim().split("=") as [string, string?]);
  const timestamp = parts.find(([key]) => key === "t")?.[1];
  if (!timestamp || !/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > TOLERANCE_SECONDS) return false;
  const expected = createHmac("sha256", signingKey)
    .update(`${timestamp}.`)
    .update(rawBody)
    .digest();
  return parts.some(([key, value]) => {
    if (key !== "v1" || !value || !/^[0-9a-f]{64}$/i.test(value)) return false;
    return timingSafeEqual(Buffer.from(value, "hex"), expected);
  });
}
