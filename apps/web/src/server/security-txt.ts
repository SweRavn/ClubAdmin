// SPDX-License-Identifier: AGPL-3.0-only
// /.well-known/security.txt (RFC 9116): whom to tell about a vulnerability.
// GitHub's private reporting where the code is on GitHub (SECURITY.md), and
// the operator's address if there is one.

import type { WebConfig } from "./config.ts";

const DAY_MS = 86_400_000;

export function securityTxt(config: WebConfig, now: Date): string {
  const source = config.SOURCE_URL.replace(/\/+$/, "");
  const onGitHub = new URL(source).hostname === "github.com";
  const contacts = [
    ...(onGitHub ? [`${source}/security/advisories/new`] : []),
    ...(config.OPERATOR_CONTACT_EMAIL ? [`mailto:${config.OPERATOR_CONTACT_EMAIL}`] : []),
  ];
  // A contact is required.
  if (contacts.length === 0) contacts.push(source);
  return [
    ...contacts.map((contact) => `Contact: ${contact}`),
    // Required, at most a year ahead: always 180 days from the request.
    `Expires: ${new Date(now.getTime() + 180 * DAY_MS).toISOString()}`,
    "Preferred-Languages: sv, en",
    `Canonical: ${new URL("/.well-known/security.txt", config.PUBLIC_WEB_URL).href}`,
    ...(onGitHub ? [`Policy: ${source}/security/policy`] : []),
    "",
  ].join("\n");
}
