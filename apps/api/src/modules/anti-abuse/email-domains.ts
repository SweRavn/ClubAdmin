// SPDX-License-Identifier: AGPL-3.0-only
// The email domain a club creation counts against (S.1 part B).

/** Public mail providers common here: shared by many clubs, so a higher limit. */
const PUBLIC_EMAIL_DOMAINS = [
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "outlook.se",
  "hotmail.com",
  "hotmail.se",
  "hotmail.no",
  "live.com",
  "live.se",
  "live.no",
  "msn.com",
  "icloud.com",
  "me.com",
  "mac.com",
  "yahoo.com",
  "yahoo.se",
  "yahoo.no",
  "proton.me",
  "protonmail.com",
  "telia.com",
  "comhem.se",
  "bredband.net",
  "bredband2.com",
  "spray.se",
  "passagen.se",
  "tele2.se",
  "online.no",
  "getmail.no",
  "broadpark.no",
  "start.no",
] as const;

/** Second levels under which domains are registered (example.co.uk). */
const REGISTRY_LABELS = new Set(["ac", "co", "com", "edu", "gov", "net", "org"]);

/**
 * The registered domain, so that a.example.com and b.example.com count
 * together. Without the public suffix list, a rare registry's domains may
 * count together too; a legitimate club then gets the operators' help.
 */
export function registeredDomain(email: string): string | null {
  const domain = email
    .slice(email.lastIndexOf("@") + 1)
    .trim()
    .toLowerCase();
  const labels = domain.split(".").filter(Boolean);
  if (!email.includes("@") || labels.length < 2) return null;
  const country = labels.at(-1)!.length === 2;
  const size = country && REGISTRY_LABELS.has(labels.at(-2)!) ? 3 : 2;
  return labels.slice(-size).join(".");
}

export const publicEmailDomains = (configured: readonly string[]): ReadonlySet<string> =>
  new Set((configured.length > 0 ? configured : PUBLIC_EMAIL_DOMAINS).map((d) => d.toLowerCase()));
