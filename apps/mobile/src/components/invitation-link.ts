// SPDX-License-Identifier: AGPL-3.0-only
// Invitation links and codes (P3.2, #17): what the app reads from a link
// or a typed code before looking it up. Nothing is accepted from here.
import { INVITATION_CODE_ALPHABET } from "@clubadmin/shared";

import type { InvitationSecret } from "../api/joining.ts";

/** The code as the API wants it (spaces and dashes left out), or null. */
export function normalizeCode(value: string): string | null {
  const code = value.toUpperCase().replace(/[\s-]/g, "");
  return code.length === 8 && [...code].every((c) => INVITATION_CODE_ALPHABET.includes(c))
    ? code
    : null;
}

/** A link's token (the API's bounds; URL-safe characters only), or null. */
export function normalizeToken(value: string): string | null {
  const token = value.trim();
  return /^[A-Za-z0-9_-]{20,100}$/.test(token) ? token : null;
}

/**
 * The invitation in a link: the web's https://<host>/join/<token>, the
 * app's <scheme>://join/<token> or <scheme>://join/code?code=<code>.
 */
export function invitationFromUrl(url: string): InvitationSecret | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  // https://host/join/x has the path /join/x; scheme://join/x has the host "join".
  const parts = [
    ...(parsed.protocol === "https:" ? [] : [parsed.host]),
    ...parsed.pathname.split("/"),
  ].filter((p) => p !== "");
  if (parts[0] !== "join" || parts.length !== 2) return null;
  if (parts[1] === "code") {
    const code = normalizeCode(parsed.searchParams.get("code") ?? "");
    return code ? { code } : null;
  }
  const token = normalizeToken(decodeURIComponent(parts[1] ?? ""));
  return token ? { token } : null;
}
