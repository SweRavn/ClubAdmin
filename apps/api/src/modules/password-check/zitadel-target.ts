// SPDX-License-Identifier: AGPL-3.0-only
// The payload Zitadel's Actions v2 sends a target before it runs a request:
// verifying its signature and finding the new passwords in it.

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

/** Fields that hold a new password in Zitadel's requests; never `currentPassword` or a hash. */
const NEW_PASSWORD_FIELDS = new Set(["password", "newPassword", "initialPassword"]);
const MAX_DEPTH = 8;

/**
 * The new passwords in a request (usually one). Zitadel's APIs nest them
 * differently (`newPassword.password`, `human.password.password.password`,
 * `initialPassword`, `admins[].human.password.password`), so they are found
 * by field name at any depth. Which methods are sent here is decided in
 * infra/zitadel/clubadmin.json (`passwordCheck.methods`).
 */
export function newPasswords(request: unknown): string[] {
  const found = new Set<string>();
  const walk = (value: unknown, depth: number) => {
    if (value === null || typeof value !== "object" || depth > MAX_DEPTH) return;
    for (const [key, child] of Object.entries(value)) {
      if (typeof child !== "string") walk(child, depth + 1);
      else if (NEW_PASSWORD_FIELDS.has(key) && child !== "") found.add(child);
    }
  };
  walk(request, 0);
  return [...found];
}
