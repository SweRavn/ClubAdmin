// SPDX-License-Identifier: AGPL-3.0-only
// The help is the same for everyone (P3.14): its pages read no cookie and no
// session and set none, and take the language from their address. `getSession`
// (data.ts) answers null on them, so a page that asks for a login cannot
// become public by matching here: it would send everyone to the login.
//
// The path comes from the proxy (src/proxy.ts), which always runs for these
// addresses.

import { type Locale, SUPPORTED_LOCALES } from "@laganda/i18n";

const pathnameOf = (path: string): string => path.split(/[?#]/, 1)[0]!;

export const isHelpPath = (path: string): boolean => /^\/help(\/|$)/.test(pathnameOf(path));

/** The language a help page's address names (/help/sv/…), or null. */
export function helpLocaleInPath(path: string): Locale | null {
  if (!isHelpPath(path)) return null;
  const segment = pathnameOf(path).split("/")[2];
  return SUPPORTED_LOCALES.find((l) => l === segment) ?? null;
}
