// SPDX-License-Identifier: AGPL-3.0-only
// Emails an action asked for that this installation does not send (a test
// server, ADR 0075; or no mail server): the API answers with the address and
// the link the email would have had. They reach the next page through Valkey,
// for ten minutes per session, never through a URL.

import { createHash } from "node:crypto";

import { MAIL_DELIVERIES, type UndeliveredEmail } from "@laganda/shared";

import { valkey } from "./valkey.ts";

/** On the next page's address when there are any (`<UndeliveredEmails>` shows them). */
export const UNDELIVERED_PARAM = "undelivered";

const TTL_SECONDS = 600;

function entryOf(value: unknown, typed: string): UndeliveredEmail | null {
  if (typeof value !== "object" || value === null) return null;
  const { email, delivery, url } = value as Record<string, unknown>;
  const known = MAIL_DELIVERIES.find((d) => d === delivery);
  const address = typeof email === "string" ? email : typed;
  if (!known || known === "sent" || !address) return null;
  return { email: address, delivery: known, url: typeof url === "string" ? url : null };
}

/** What an API answer says was not sent; `typed`: the form's address, where the answer has none. */
export function undeliveredIn(answer: unknown, typed = ""): UndeliveredEmail[] {
  if (typeof answer !== "object" || answer === null) return [];
  const { undelivered, invitation } = answer as Record<string, unknown>;
  const candidates = Array.isArray(undelivered) ? undelivered : [invitation ?? answer];
  return candidates.flatMap((c) => entryOf(c, typed.trim()) ?? []);
}

const keyOf = (sessionId: string) =>
  `undelivered:${createHash("sha256").update(sessionId).digest("base64url")}`;

export async function saveUndelivered(sessionId: string, emails: readonly UndeliveredEmail[]) {
  await valkey().set(keyOf(sessionId), JSON.stringify(emails), "EX", TTL_SECONDS);
}

export async function loadUndelivered(sessionId: string): Promise<UndeliveredEmail[]> {
  const json = await valkey().get(keyOf(sessionId));
  return json ? (JSON.parse(json) as UndeliveredEmail[]) : [];
}
