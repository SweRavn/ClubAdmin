// SPDX-License-Identifier: AGPL-3.0-only
// The operator's test email (scripts/test-mail.sh, docs/operations/production.md,
// "Email"): connects, logs in and sends one message with the installation's
// own settings, and says in plain words what went wrong. It prints neither
// the login nor the address, so that its output can be shown to someone.

import { getCountryPack, isSupportedCountry } from "@laganda/country-packs";
import { localeOf, setProductName } from "@laganda/i18n";
import { ConfigError, loadEnvFiles } from "@laganda/server-kit";
import { mailDelivery } from "@laganda/server-kit/mail";
import { z } from "@laganda/shared";

import { loadWorkerConfig, type WorkerConfig } from "./config.ts";
import { bilingual, render } from "./mail.ts";
import { mailError, type MailFailure, smtpMailProvider, smtpTransport } from "./smtp.ts";

const HINTS: Record<MailFailure, string> = {
  dns: "The mail server's name does not exist, or this machine cannot look names up. Check the host in SMTP_URL.",
  refused:
    "Nothing answers on that host and port. Check the port in SMTP_URL (587 for smtp://, 465 for smtps://).",
  timeout:
    "The mail server did not answer in time. Many hosts block outgoing email on ports 25 and 465, and some on 587: " +
    "ask yours to open the port, or use another port your email provider offers (often 2525).",
  tls: "The encrypted connection failed. smtps:// is for port 465 and smtp:// for 587; the certificate must be for the host named in SMTP_URL.",
  login:
    "The mail server refused the login. Check the user and password in SMTP_URL: special characters are percent-encoded " +
    "(@ is %40), and many providers want an SMTP key instead of the account's password.",
  sender_refused:
    "The mail server does not accept the sender. MAIL_FROM_ADDRESS must be in a domain that is verified at your email provider.",
  recipient_refused:
    "The mail server does not accept this recipient. Check the address; new accounts may only send to their own addresses.",
  message_refused:
    "The mail server took the addresses but refused the message. Look at your email provider's log for the reason.",
  connection: "The connection was cut. Try again; if it repeats, check host and port in SMTP_URL.",
  other: "Unknown error. Look at your email provider's log.",
};

/** Domains that exist nowhere (RFC 2606): what .env.example fills in. */
const RESERVED = /(^|\.)(test|invalid|example|localhost)$/i;

/** The sender is a placeholder, and the mail server a real one, not a catcher on this machine. */
export function placeholderSender(from: string, mailHost: string): boolean {
  const domain = /@([^@>\s]+)>?\s*$/.exec(from)?.[1] ?? "";
  const local =
    RESERVED.test(mailHost) || !mailHost.includes(".") || /^127\.|^\[::1\]$/.test(mailHost);
  return RESERVED.test(domain) && !local;
}

/** A server's reply, without the login and the addresses. */
export function cleanReply(reply: string, secrets: readonly string[]): string {
  let text = reply;
  for (const secret of secrets.filter((s) => s.length > 2)) text = text.replaceAll(secret, "***");
  return text.replace(/[^\s<>()"']+@[^\s<>()"']+/g, "***").slice(0, 300);
}

export interface TestMailResult {
  ok: boolean;
  lines: string[];
}

export async function testMail(config: WorkerConfig, to: string): Promise<TestMailResult> {
  const lines: string[] = [];
  const fail = (...more: string[]): TestMailResult => ({ ok: false, lines: [...lines, ...more] });
  if (!config.SMTP_URL) {
    return fail("SMTP_URL is not set: this installation sends no email at all.");
  }
  let url: URL;
  try {
    url = new URL(config.SMTP_URL);
  } catch {
    return fail("SMTP_URL cannot be read. It looks like smtp://user:password@host:587.");
  }
  const port = url.port || (url.protocol === "smtps:" ? "465" : "587");
  lines.push(
    `Mail server: ${url.hostname}, port ${port}, ${url.protocol === "smtps:" ? "encrypted from the start" : "STARTTLS when offered"}, ${url.username ? "with" : "without"} a login`,
    `Sender: ${config.MAIL_FROM_ADDRESS}`,
  );
  if (placeholderSender(config.MAIL_FROM_ADDRESS, url.hostname)) {
    return fail(
      "Not sent: MAIL_FROM_ADDRESS in .env is still the placeholder. Its domain does not exist, so the mail server refuses every email.",
      "Set it to an address in a domain that is verified at your email provider, then run scripts/install.sh again.",
    );
  }
  if (!z.email().safeParse(to).success) return fail("The given recipient is not an email address.");
  if (mailDelivery(config)(to) === "withheld") {
    return fail(
      "Not sent: this is a test server, which sends email only to MAIL_ALLOWED_RECIPIENTS in .env.",
      `The list has ${config.MAIL_ALLOWED_RECIPIENTS.length} entries. Add the address, or @domain for a whole domain,`,
      "then run scripts/install.sh again, which restarts the apps with the new list.",
    );
  }

  const secrets = [url.password, url.username].flatMap((s) => [s, decodeURIComponent(s)]);
  const report = (step: string, error: unknown) => {
    const { failure, responseCode } = mailError(error);
    const reply = (error as { response?: unknown } | null)?.response;
    return fail(
      `${step}: FAILED (${failure}${responseCode === null ? "" : `, SMTP ${responseCode}`})`,
      HINTS[failure],
      ...(typeof reply === "string" ? [`The server said: ${cleanReply(reply, secrets)}`] : []),
    );
  };
  const transport = smtpTransport(config.SMTP_URL);
  try {
    await transport.verify();
  } catch (error) {
    return report("Connect and log in", error);
  } finally {
    transport.close();
  }
  lines.push(`Connect${url.username ? " and log in" : ""}: ok`);

  const country = isSupportedCountry(config.DEFAULT_COUNTRY) ? config.DEFAULT_COUNTRY : "SE";
  const locale = localeOf(getCountryPack(country).localeDefaults.locale) ?? "en";
  const values = { url: config.PUBLIC_WEB_URL };
  // The jobs' error has a code only; here the operator also gets the server's words, cleaned.
  let refusal: unknown;
  try {
    await smtpMailProvider({
      url: config.SMTP_URL,
      from: config.MAIL_FROM_ADDRESS,
      onRefused: (error) => (refusal = error),
    }).send({
      to,
      subject: render(locale, "test.subject", values),
      text: `${bilingual(locale, (l) => render(l, "test.body", values))}\n`,
      messageId: `test-mail.${Date.now()}`,
    });
  } catch (error) {
    return report("Send", refusal ?? error);
  }
  lines.push(
    "Send: the mail server took the message.",
    "Look in the inbox, and in the spam folder. If it does not come, the email provider's log says why;",
    'a missing SPF or DKIM record is the usual reason (docs/operations/production.md, "Email").',
  );
  return { ok: true, lines };
}

if (import.meta.main) {
  loadEnvFiles();
  const to = process.argv[2]?.trim();
  if (!to) {
    process.stderr.write("usage: test-mail <address>\n");
    process.exit(2);
  }
  try {
    const config = loadWorkerConfig();
    setProductName(config.PRODUCT_NAME);
    const result = await testMail(config, to);
    process.stdout.write(`${result.lines.join("\n")}\n`);
    process.exit(result.ok ? 0 : 1);
  } catch (error) {
    // Names the setting, never its value.
    process.stderr.write(
      `${error instanceof ConfigError ? error.message : "test-mail failed unexpectedly"}\n`,
    );
    process.exit(1);
  }
}
