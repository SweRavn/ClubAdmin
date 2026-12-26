// SPDX-License-Identifier: AGPL-3.0-only
// Notifications (P1.7, ADR 0039) for the API and the worker: configuration,
// unsubscribe tokens, sealed push tokens and the texts of a notice. A
// notice's text is rendered when it is read (inbox) or sent (email, push)
// from its type and params, which hold IDs, enum values, counts, times and
// titles of activities or events: never people's names, notes or addresses.

import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  hkdfSync,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";

import { type Catalogue, catalogues, type Locale, productName } from "@laganda/i18n";
import {
  isNotificationType,
  NOTIFICATION_CATEGORIES,
  type NotificationCategory,
  z,
} from "@laganda/shared";
import { IntlMessageFormat } from "intl-messageformat";

/** Settings shared by the API and the worker. */
export const notificationsConfigShape = {
  /** Signs unsubscribe links and seals push tokens (at least 32 characters; required with SMTP_URL or PUSH_PROVIDER). */
  NOTIFICATION_TOKEN_KEY: z.string().min(32).optional(),
  /** expo: Expo Push; fake: records pushes without sending (development, CI); unset: no push. */
  PUSH_PROVIDER: z.enum(["expo", "fake"]).optional(),
  /** Expo's access token when the project requires one for sending. */
  EXPO_ACCESS_TOKEN: z.string().optional(),
  /** Pushes per person per hour; beyond it only the inbox gets them. */
  NOTIFY_PUSH_PER_PERSON_HOUR: z.coerce.number().int().min(1).max(1000).default(10),
};

// --- Unsubscribe tokens --------------------------------------------------------------

const sign = (key: string, accountId: string, category: string) =>
  createHmac("sha256", key)
    .update(`unsubscribe:${accountId}:${category}`, "utf8")
    .digest("base64url");

/** "<accountId>.<category>.<HMAC>": never stored; rotating the key invalidates old links. */
export const unsubscribeToken = (key: string, accountId: string, category: NotificationCategory) =>
  `${accountId}.${category}.${sign(key, accountId, category)}`;

export function verifyUnsubscribeToken(
  key: string,
  token: string,
): { accountId: string; category: NotificationCategory } | null {
  const [accountId, category, mac, ...rest] = token.split(".");
  if (!accountId || !category || !mac || rest.length > 0) return null;
  if (!(NOTIFICATION_CATEGORIES as readonly string[]).includes(category)) return null;
  if (!z.uuid().safeParse(accountId).success) return null;
  const expected = Buffer.from(sign(key, accountId, category));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return { accountId, category: category as NotificationCategory };
}

export const unsubscribeUrl = (webUrl: string, token: string) =>
  new URL(`/unsubscribe?token=${encodeURIComponent(token)}`, webUrl).toString();

// --- Push tokens ---------------------------------------------------------------------

const keyFor = (key: string, purpose: string) =>
  Buffer.from(hkdfSync("sha256", key, "laganda", purpose, 32));
const PUSH_TOKEN = "push-token";

/** sha256 of a push token: the lookup key of push_devices. */
export const hashPushToken = (token: string) =>
  createHash("sha256").update(token, "utf8").digest("base64url");

/** AES-256-GCM with a key derived from NOTIFICATION_TOKEN_KEY: "v1.<iv>.<tag>.<ciphertext>". */
export const sealPushToken = (key: string, token: string): string => seal(key, PUSH_TOKEN, token);
export const openPushToken = (key: string, sealed: string): string => open(key, PUSH_TOKEN, sealed);

/**
 * An email the API hands to the worker with its address and text (P3.31: an
 * answer to somebody without an account). The worker does not have the
 * field-encryption keys; both have this one. `id` binds it to its message.
 */
export const sealOutgoingEmail = (
  key: string,
  id: string,
  email: { to: string; text: string },
): string => seal(key, `outgoing-email:${id}`, JSON.stringify(email));
export const openOutgoingEmail = (
  key: string,
  id: string,
  sealed: string,
): { to: string; text: string } =>
  JSON.parse(open(key, `outgoing-email:${id}`, sealed)) as { to: string; text: string };

function seal(key: string, purpose: string, text: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyFor(key, purpose), iv);
  const data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return ["v1", iv, cipher.getAuthTag(), data]
    .map((p) => (typeof p === "string" ? p : p.toString("base64url")))
    .join(".");
}

function open(key: string, purpose: string, sealed: string): string {
  const [version, iv, tag, data] = sealed.split(".");
  if (version !== "v1" || !iv || !tag || !data) throw new Error("not a sealed value");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    keyFor(key, purpose),
    Buffer.from(iv, "base64url"),
  );
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(data, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

// --- Texts ---------------------------------------------------------------------------

export interface NoticeInput {
  type: string;
  clubId: string | null;
  clubName: string | null;
  subjectType: string;
  subjectId: string | null;
  params: Record<string, unknown>;
}

export interface NoticeText {
  title: string;
  body: string;
  /** A path with IDs only, for the web and the app's deep links. */
  link: string;
}

function lookup(catalogue: Catalogue, key: string): string | undefined {
  let node: string | Catalogue | undefined = catalogue;
  for (const part of key.split(".")) {
    if (typeof node !== "object") return undefined;
    node = node[part];
  }
  return typeof node === "string" ? node : undefined;
}

/** An ICU message in the locale (Norwegian falls back to English per message), or "" when missing. */
export function message(locale: Locale, key: string, values: Record<string, string>): string {
  const text = lookup(catalogues[locale], key) ?? lookup(catalogues.en, key);
  return text ? String(new IntlMessageFormat(text, locale).format(values)) : "";
}

/** Params are strings, numbers or booleans; anything else is left out. */
const str = (value: unknown) =>
  typeof value === "string"
    ? value
    : typeof value === "number" || typeof value === "boolean"
      ? String(value)
      : "";

/** A time in the club's time zone, e.g. "tis 4 nov. 17:30". */
/** An amount in minor units (billing notices). */
export function formatAmount(locale: Locale, minor: unknown, currency: unknown): string {
  if (typeof minor !== "number" || typeof currency !== "string") return "";
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(minor / 100);
}

/** A calendar day (billing notices: due dates, the trial's end). */
export function formatDay(locale: Locale, iso: unknown, timeZone: unknown): string {
  if (typeof iso !== "string" || !iso) return "";
  const zone = typeof timeZone === "string" && timeZone ? timeZone : "Europe/Stockholm";
  return new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: zone }).format(
    new Date(iso),
  );
}

export function formatWhen(locale: Locale, iso: unknown, timeZone: unknown): string {
  if (typeof iso !== "string" || !iso) return "";
  const zone = typeof timeZone === "string" && timeZone ? timeZone : "Europe/Stockholm";
  return new Intl.DateTimeFormat(locale, {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: zone,
  }).format(new Date(iso));
}

/** Where a notice leads: the activity, series, event, club page or family page. */
export function noticeLink(input: NoticeInput): string {
  const id = input.subjectId;
  switch (input.subjectType) {
    case "activity":
      return id ? `/activities/${id}` : "/schedule";
    case "series":
      return id ? `/activity-series/${id}` : "/schedule";
    case "event":
      return id ? `/events/${id}` : "/schedule";
    case "member_export":
      return input.clubId ? `/clubs/${input.clubId}/members/exports` : "/";
    case "member_import":
      return input.clubId && id ? `/clubs/${input.clubId}/members/import?import=${id}` : "/";
    case "club":
      return input.clubId ? `/clubs/${input.clubId}` : "/";
    // Club-defined roles (P1.15 A2): the roles page, and one's own roles.
    case "club_roles":
      return input.clubId ? `/clubs/${input.clubId}/roles` : "/";
    case "my_roles":
      return "/me/roles";
    // At least two administrators (P1.15 A3): the club's administrators.
    case "club_administrators":
      return input.clubId ? `/clubs/${input.clubId}/administrators` : "/";
    // An operator's invitation to become manager (P3.26): where it is revoked.
    case "club_invitations":
      return input.clubId ? `/clubs/${input.clubId}/invitations` : "/";
    // Privacy (P1.8a): the register of the club a member left, the club's privacy page.
    case "club_membership":
      return input.clubId ? `/clubs/${input.clubId}/members` : "/";
    case "club_privacy_policy":
      return input.clubId ? `/clubs/${input.clubId}/privacy` : "/";
    case "club_creation_request": {
      const created = str(input.params.createdClubId);
      return created ? `/clubs/${created}` : "/";
    }
    // Privacy (P1.8b): the page with the person's exports and deletion.
    case "data_export":
    case "erasure_request":
      return "/me/privacy";
    case "guardianship":
      return "/me/family";
    // Protected identity (P1.12): the club's protected members, the family page.
    case "club_protected":
      return input.clubId ? `/clubs/${input.clubId}/protected` : "/";
    // Waiting lists (P1.10a): the applicant's waiting-list page.
    case "group_waitlist_entry":
      return "/me/waitlists";
    // Those who may admit (P1.14): the group's waiting list.
    case "group_waitlist":
      return id ? `/groups/${id}/waitlist` : "/";
    case "account":
      return "/me";
    // Billing (P1.13): the club's billing page (an invoice opened when given).
    case "club_billing":
      return input.clubId ? `/clubs/${input.clubId}/billing${id ? `?invoice=${id}` : ""}` : "/";
    // Child safety in chat (P2.1 part B): the case, the chat, one's chats.
    case "chat_report":
      return input.clubId && id ? `/clubs/${input.clubId}/safeguarding/${id}` : "/";
    case "chat":
      return input.clubId && id ? `/clubs/${input.clubId}/chats/${id}` : "/me/chats";
    case "chat_mute":
      return "/me/chats";
    // Announcements (P2.3): the announcement's page.
    case "announcement":
      return input.clubId && id
        ? `/clubs/${input.clubId}/announcements/${id}`
        : "/me/announcements";
    // The file archive (P2.2 part B): the file's page.
    case "document":
      return input.clubId && id ? `/clubs/${input.clubId}/documents/${id}` : "/me/documents";
    // Governing documents (P2.4): the document's page.
    case "governing_document":
      return input.clubId && id ? `/clubs/${input.clubId}/governing/${id}` : "/me/documents";
    // Calendar subscriptions (P1.11): the person's subscriptions page.
    case "calendar_feed":
      return "/me/calendar";
    // Volunteer duties (P2.6): one's shifts are in "Mina uppgifter".
    case "duty_shift":
      return "/me/tasks";
    // Grant reports (P2.7 part C): the period's report.
    case "grant_report": {
      const query = new URLSearchParams({
        pluginId: str(input.params.pluginId),
        scheme: str(input.params.scheme),
        period: str(input.params.period),
      });
      return input.clubId ? `/clubs/${input.clubId}/grants?${query}` : "/";
    }
    // Questions about personal data (P3.31): the case, the list, one's own question.
    case "privacy_case":
      return input.clubId && id ? `/clubs/${input.clubId}/data-protection/${id}` : "/";
    case "privacy_cases":
      return input.clubId ? `/clubs/${input.clubId}/data-protection` : "/";
    case "my_privacy_case":
      return input.clubId && id ? `/me/privacy/questions/${input.clubId}/${id}` : "/me/privacy";
    // Clothing sizes (P2.11): mine and my wards' sizes.
    case "sizes":
      return "/me/sizes";
    // Background checks (P2.8): one's own status, the club's follow-up.
    case "my_background_check":
      return input.clubId ? `/me/background-checks?clubId=${input.clubId}` : "/me";
    case "club_background_checks":
      return input.clubId ? `/clubs/${input.clubId}/safeguarding/background-checks` : "/";
    // Payments (P3.6): the request's page with its receipt.
    case "payment_request":
      return input.clubId && id ? `/me/payments/${input.clubId}/${id}` : "/me/payments";
    // The club's payment, for its treasurers.
    case "club_payment":
      return input.clubId && id ? `/clubs/${input.clubId}/payments/${id}` : "/";
    // Member fees (P3.7): the invoice in "Avgifter och betalningar".
    case "fee_invoice":
      return input.clubId && id ? `/me/fees/${input.clubId}/${id}` : "/me/fees";
    // Facility booking (P3.15): the request's page, for both sides.
    case "booking_request":
      return id ? `/booking-requests/${id}` : "/";
    // Public club pages (P3.11): the post, for its writer and those who
    // publish; "Här syns du".
    case "public_post":
      return id ? `/public-posts/${id}` : "/";
    case "public_appearance":
      return "/me/privacy";
    // Shared training content (P3.13): the club's item, which says why it was hidden.
    case "training_item":
      return input.clubId && id ? `/clubs/${input.clubId}/training/${id}` : "/";
    // Automations (P3.18): the message's page; the club's automations.
    case "automation_message":
      return input.clubId && id ? `/me/messages/${input.clubId}/${id}` : "/";
    // Bookkeeping (P3.5): a fiscal year's page (its SIE export).
    case "accounting_fiscal_year":
      return input.clubId && id ? `/clubs/${input.clubId}/accounting/years/${id}` : "/";
    // Support cases (P3.26 part D): the club's page of it, and the operators'.
    case "support_case":
      return input.clubId && id ? `/clubs/${input.clubId}/support/${id}` : "/";
    case "ops_support_case":
      return id ? `/ops/support/${id}` : "/ops/support";
    // From the operators to the clubs (P3.26 part C).
    case "platform_message":
      return id ? `/me/platform-messages/${id}` : "/";
    case "club_automations":
      return input.clubId ? `/clubs/${input.clubId}/automations${id ? `/${id}` : ""}` : "/";
    case "group_automations":
      return id ? `/groups/${id}/automations` : "/";
    default:
      return "/";
  }
}

/**
 * Title and body of a notice in a locale, from `notify.<type>` (`title`,
 * `body`). No person's name is ever part of them, so they are safe for push
 * and lock screens; the people a notice is about are shown separately.
 */
export function renderNotice(locale: Locale, input: NoticeInput): NoticeText {
  const p = input.params;
  const values: Record<string, string> = {
    club: input.clubName ?? productName(),
    /** Automations (P3.18): the club's own title per language, filled in, never a name. */
    title: localizedTitle(p.titles, locale) ?? str(p.title),
    group: str(p.group),
    when: formatWhen(locale, p.startsAt, p.timeZone),
    previousWhen: formatWhen(locale, p.previousStartsAt, p.timeZone),
    deadline: formatWhen(locale, p.deadline, p.timeZone),
    scheduledFor: formatWhen(locale, p.scheduledFor, p.timeZone),
    place: str(p.place),
    hasPlace: p.place ? "yes" : "no",
    /** A document's group (P2.2 part B): whether the notice names one. */
    hasGroup: p.group ? "yes" : "no",
    status: str(p.status),
    change: str(p.change),
    kind: str(p.kind),
    count: str(p.count ?? ""),
    imported: str(p.imported ?? ""),
    /** Facility booking (P3.15): how many times a request is for. */
    total: str(p.total ?? ""),
    reason: "",
    /** A waiting-list closed reason: a code (P1.10a), never free text. */
    closedReason: str(p.closedReason),
    /** Why a calendar subscription was revoked (P1.11): a code. */
    feedReason: str(p.feedReason),
    /** Billing (P1.13): an invoice's number, amount and a date (due, trial end, read-only). */
    number: str(p.number),
    amount: formatAmount(locale, p.amountMinor, p.currency),
    date: formatDay(locale, p.date, p.timeZone),
    /** A fiscal year's first and last day (retention notice, #28). */
    startsOn: formatDay(locale, p.startsOn, p.timeZone),
    endsOn: formatDay(locale, p.endsOn, p.timeZone),
    level: str(p.level ?? ""),
    final: str(p.final ?? "no"),
    /** A role's name (P1.15 A2; not personal data), in the club's language. */
    role: str(p.role),
    /** At least two administrators (P1.15 A3): a suspension's reason code, whether the notice is to its target, the grace period's end. */
    suspensionReason: str(p.reason),
    self: str(p.self ?? false),
    graceUntil: formatDay(locale, p.graceUntil, p.timeZone),
    /** Child safety in chat (P2.1 part B): a report's reason code, children in the chat, a mute's end. */
    reportReason: str(p.reportReason),
    children: str(p.children ?? false),
    until: formatWhen(locale, p.until, p.timeZone),
    /** A chat's name (a channel; never a person's name) and whether it is a direct message. */
    chatName: str(p.chatName),
    direct: str(p.direct ?? false),
    /** An announcement's sender (P2.3): the group's or the club's name, never its text. */
    from: str(p.from) || (input.clubName ?? productName()),
  };
  const key = isNotificationType(input.type) ? input.type : "unknown";
  const title =
    message(locale, `notify.${key}.title`, values) ||
    message(locale, "notify.unknown.title", values);
  const body = message(locale, `notify.${key}.body`, values);
  return { title, body, link: noticeLink(input) };
}

/** A title per language (automations): the locale's, else the first written. */
function localizedTitle(titles: unknown, locale: Locale): string | null {
  if (typeof titles !== "object" || titles === null) return null;
  const t = titles as Record<string, unknown>;
  for (const l of [locale, "sv", "en", "nb"]) if (typeof t[l] === "string" && t[l]) return t[l];
  return null;
}

/** The generic text when lock-screen details are off. */
export const genericPush = (locale: Locale) => ({
  title: message(locale, "notify.generic.title", {}),
  body: message(locale, "notify.generic.body", {}),
});
