// SPDX-License-Identifier: AGPL-3.0-only
// Whether this installation sends email to an address (ADR 0032, ADR 0075).
// The worker sends; the API reads the same settings, so that a page can say
// when an invitation will not arrive and offer its link instead.

import { type MailDelivery, z } from "@laganda/shared";

import { envBoolean, envList } from "./config.ts";

/** Settings shared by the API and the worker. */
export const mailConfigShape = {
  /** Transactional email (ADR 0032): an SMTP URL (smtp:// or smtps://, with credentials if needed). */
  SMTP_URL: z.string().optional(),
  /**
   * A test server (ADR 0075) sends email only to these: addresses or
   * "@domain", comma-separated. Required with TEST_SERVER=true.
   */
  MAIL_ALLOWED_RECIPIENTS: envList(),
  TEST_SERVER: envBoolean(false),
};

export interface MailSettings {
  SMTP_URL?: string | undefined;
  MAIL_ALLOWED_RECIPIENTS: readonly string[];
  TEST_SERVER: boolean;
}

const withoutTag = (address: string) =>
  address
    .trim()
    .toLowerCase()
    .replace(/\+[^@]*(?=@)/, "");

/** An entry is an address (which covers its +tags) or a domain ("@example.org"). */
export function recipientFilter(allowed: readonly string[]): (address: string) => boolean {
  const entries = new Set(allowed.map(withoutTag));
  return (to) => {
    const address = withoutTag(to);
    return entries.has(address) || entries.has(address.slice(address.lastIndexOf("@")));
  };
}

/** Email goes only to a list of addresses here. */
export const mailIsRestricted = (config: MailSettings): boolean =>
  config.TEST_SERVER || config.MAIL_ALLOWED_RECIPIENTS.length > 0;

/** What happens to an email to an address: sent, withheld (a test server) or none at all (no SMTP_URL). */
export function mailDelivery(config: MailSettings): (address: string) => MailDelivery {
  if (!config.SMTP_URL) return () => "off";
  if (!mailIsRestricted(config)) return () => "sent";
  const allowed = recipientFilter(config.MAIL_ALLOWED_RECIPIENTS);
  return (address) => (allowed(address) ? "sent" : "withheld");
}
