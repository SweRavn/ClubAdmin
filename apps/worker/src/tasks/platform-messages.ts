// SPDX-License-Identifier: AGPL-3.0-only
// The operators' messages to the clubs (P3.26 part C, ADR 0084 decision 7):
// - platform_messages:count (outbox: a draft changed): how many clubs and
//   people would get it and which languages they read, stored on the message.
// - platform_messages:send (outbox: it was sent): club by club, each in its own
//   transaction, so that a run that stops goes on where it was and nobody
//   gets it twice (the notice's dedupe key, one receipt per person and club).
// - platform_messages:remind (hourly): once, a day later, to the managers of
//   clubs where nobody has confirmed a security message.
// - platform_messages:retention (nightly): 24 months after it was sent.
// Payloads and logs hold the message's ID and numbers only.

import { audit, type Database, type OutboxHandler, sql, type Tx } from "@laganda/db";
import { type Locale, localeOf, SUPPORTED_LOCALES } from "@laganda/i18n";
import {
  DOMAIN_EVENTS,
  type NotificationType,
  PLATFORM_MESSAGE_FOLLOW_UP_DAYS,
  PLATFORM_MESSAGE_REMIND_HOURS,
  PLATFORM_MESSAGE_RETENTION_MONTHS,
  type PlatformMessageAudience,
  type PlatformMessageKind,
  platformMessageText,
  type PlatformMessageTexts,
} from "@laganda/shared";
import type { Task } from "graphile-worker";

import { clubHolders } from "../holders.ts";
import { type Channels, createNotices, uuidArray } from "../notifications/fanout.ts";
import { RIGHTS } from "../notifications/recipients.ts";

const COUNT = "platform_messages:count";
const SEND = "platform_messages:send";
const REMIND = "platform_messages:remind";
const RETENTION = "platform_messages:retention";
/** Notices per statement. */
const PEOPLE_BATCH = 1000;
/** Clubs looked up at a time. */
const CLUB_BATCH = 200;

export function platformMessagesHandler(): OutboxHandler {
  return {
    name: "platform-messages",
    types: ["platform.message.changed", "platform.message.sent"],
    async handle(event, tx) {
      const payload = DOMAIN_EVENTS["platform.message.sent"].parse(event.payload);
      const job = event.type === "platform.message.sent" ? SEND : COUNT;
      await tx.execute(sql`
        SELECT graphile_worker.add_job(${job}, ${JSON.stringify(payload)}::json,
          job_key := ${`${job}:${payload.messageId}`}, max_attempts := 10)`);
    },
  };
}

type Message = {
  kind: PlatformMessageKind;
  audience: PlatformMessageAudience;
  all_clubs: boolean;
  texts: PlatformMessageTexts;
};

/** Everyone who administers a club: a security message leaves nobody out. */
const MANAGERS = sql`
  SELECT DISTINCT r.club_id, r.person_id FROM public.club_role_assignments r
  JOIN public.role_permissions rp ON rp.club_id = r.club_id AND rp.role_id = r.role_id
  WHERE r.valid_to IS NULL AND rp.permission = 'club.roles.manage'`;

/** The members, and the guardians who get a member's messages. */
const memberPeople = (club = sql``) => sql`
  SELECT m.club_id, m.person_id FROM public.club_memberships m WHERE m.status = 'active' ${club}
  UNION
  SELECT m.club_id, g.guardian_person_id FROM public.club_memberships m
  JOIN public.guardianships g ON g.ward_person_id = m.person_id
    AND g.status = 'active' AND g.valid_to IS NULL
    AND g.rights @> ${`{${RIGHTS.messages.join(",")}}`}::text[]
  WHERE m.status = 'active' ${club}`;

/** Who would get a draft; nothing if it was changed again or sent meanwhile. */
export async function countPlatformMessage(db: Database, messageId: string): Promise<boolean> {
  return db.withSystem(COUNT, {}, async (tx) => {
    const { rows } = await tx.execute<Message & { version: number }>(sql`
      SELECT kind, audience, all_clubs, texts, version FROM public.platform_messages
      WHERE id = ${messageId}::uuid AND sent_at IS NULL`);
    const message = rows[0];
    if (!message) return false;
    const { rows: counts } = await tx.execute<{
      clubs: number;
      people: number;
      locales: { account: string | null; club: string }[];
    }>(sql`
      WITH scope AS MATERIALIZED (
        SELECT c.id, c.default_locale FROM public.clubs c
        WHERE ${
          message.all_clubs
            ? sql`c.status <> 'archived'`
            : sql`c.id IN (SELECT club_id FROM public.platform_message_clubs
                WHERE message_id = ${messageId}::uuid)`
        }
      ), readers AS MATERIALIZED (
        SELECT p.person_id, a.locale AS account, s.default_locale AS club
        FROM (${message.audience === "managers" ? MANAGERS : memberPeople()}) p
        JOIN scope s ON s.id = p.club_id
        JOIN public.accounts a ON a.person_id = p.person_id
      )
      SELECT (SELECT count(*)::int FROM scope) AS clubs,
        (SELECT count(DISTINCT person_id)::int FROM readers) AS people,
        (SELECT coalesce(jsonb_agg(DISTINCT jsonb_build_object('account', account, 'club', club)), '[]')
         FROM readers) AS locales`);
    const { clubs, people, locales } = counts[0]!;
    const needed = new Set<Locale | null>(
      locales.map((l) => localeOf(l.account) ?? localeOf(l.club)),
    );
    const { rowCount } = await tx.execute(sql`
      UPDATE public.platform_messages SET audience_clubs = ${clubs}, audience_people = ${people},
        audience_locales = ${`{${SUPPORTED_LOCALES.filter((l) => needed.has(l)).join(",")}}`}::text[],
        counted_at = now()
      WHERE id = ${messageId}::uuid AND version = ${message.version} AND sent_at IS NULL`);
    return rowCount === 1;
  });
}

export const typeOfKind: Record<PlatformMessageKind, NotificationType> = {
  security: "platform.message.security",
  operations: "platform.message.operations",
  news: "platform.message.news",
};

const titlesOf = (texts: PlatformMessageTexts) =>
  Object.fromEntries(
    Object.entries(texts).flatMap(([locale, text]) => (text ? [[locale, text.title]] : [])),
  );

async function peopleOf(tx: Tx, clubId: string, audience: PlatformMessageAudience) {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    SELECT DISTINCT a.person_id FROM public.accounts a
    WHERE a.person_id IN (${
      audience === "managers"
        ? clubHolders(clubId, "club.roles.manage")
        : sql`SELECT person_id FROM (${memberPeople(sql`AND m.club_id = ${clubId}::uuid`)}) p`
    })`);
  return rows.map((r) => r.person_id);
}

async function notify(
  tx: Tx,
  options: {
    messageId: string;
    clubId: string;
    people: readonly string[];
    type: NotificationType;
    texts: PlatformMessageTexts;
    dedupeKey: string;
    channels: Channels;
    now: Date;
  },
): Promise<void> {
  for (let i = 0; i < options.people.length; i += PEOPLE_BATCH) {
    await createNotices(
      tx,
      options.people.slice(i, i + PEOPLE_BATCH).map((recipientPersonId) => ({
        recipientPersonId,
        clubId: options.clubId,
        type: options.type,
        subjectType: "platform_message",
        subjectId: options.messageId,
        about: [],
        params: { titles: titlesOf(options.texts) },
        dedupeKey: options.dedupeKey,
      })),
      { channels: options.channels, now: options.now },
    );
  }
}

/** A row per manager and club: the reader's page, and the confirmation. How many are new. */
async function giveReceipts(
  tx: Tx,
  messageId: string,
  clubId: string,
  people: readonly string[],
): Promise<number> {
  const { rowCount } = await tx.execute(sql`
    INSERT INTO public.platform_message_receipts (message_id, club_id, person_id)
    SELECT ${messageId}::uuid, ${clubId}::uuid, p FROM unnest(${uuidArray(people)}::uuid[]) p
    ON CONFLICT (message_id, club_id, person_id) DO NOTHING`);
  return rowCount ?? 0;
}

/** One club, once: whoever takes its row first. */
async function sendToClub(
  tx: Tx,
  messageId: string,
  clubId: string,
  message: Message,
  channels: Channels,
  now: Date,
): Promise<void> {
  const { rows } = await tx.execute<{ locale: string }>(sql`
    UPDATE public.platform_message_clubs mc
    SET sent_at = now(), needs_confirmation = ${message.kind === "security"}
    FROM public.clubs c
    WHERE mc.message_id = ${messageId}::uuid AND mc.club_id = ${clubId}::uuid
      AND mc.sent_at IS NULL AND c.id = mc.club_id
    RETURNING c.default_locale AS locale`);
  if (!rows[0]) return;
  const people = await peopleOf(tx, clubId, message.audience);
  if (message.audience === "managers") await giveReceipts(tx, messageId, clubId, people);
  await notify(tx, {
    messageId,
    clubId,
    people,
    type: typeOfKind[message.kind],
    texts: message.texts,
    dedupeKey: `platform_message:${messageId}`,
    channels,
    now,
  });
  // The club's own log says what came, never which operator it was from.
  const { title } = platformMessageText(message.texts, rows[0].locale);
  await tx.execute(sql`SELECT set_config('app.explanation', ${title}, true)`);
  await audit.record(tx, {
    action: "platform.message.received",
    resourceType: "platform_message",
    resourceId: messageId,
  });
  await tx.execute(sql`
    WITH club AS (
      UPDATE public.platform_message_clubs SET recipients = ${people.length}
      WHERE message_id = ${messageId}::uuid AND club_id = ${clubId}::uuid
    )
    UPDATE public.platform_messages
    SET sent_clubs = sent_clubs + 1, sent_people = sent_people + ${people.length}
    WHERE id = ${messageId}::uuid`);
}

/** Sends what is left of a message; returns the clubs it reached in this run. */
export async function sendPlatformMessage(
  db: Database,
  messageId: string,
  channels: Channels,
  now: () => Date = () => new Date(),
): Promise<number> {
  const message = await db.withSystem(SEND, {}, async (tx) => {
    const { rows } = await tx.execute<Message>(sql`
      SELECT kind, audience, all_clubs, texts FROM public.platform_messages
      WHERE id = ${messageId}::uuid AND status = 'sending'`);
    if (rows[0]?.all_clubs) {
      await tx.execute(sql`
        INSERT INTO public.platform_message_clubs (message_id, club_id)
        SELECT ${messageId}::uuid, id FROM public.clubs WHERE status <> 'archived'
        ON CONFLICT (message_id, club_id) DO NOTHING`);
    }
    return rows[0];
  });
  if (!message) return 0;
  let sent = 0;
  let after: string | null = null;
  for (;;) {
    const cursor: string | null = after;
    const { rows }: { rows: { club_id: string }[] } = await db.withSystem(SEND, {}, (tx) =>
      tx.execute<{ club_id: string }>(sql`
        SELECT club_id FROM public.platform_message_clubs
        WHERE message_id = ${messageId}::uuid AND sent_at IS NULL
          ${cursor ? sql`AND club_id > ${cursor}::uuid` : sql``}
        ORDER BY club_id LIMIT ${CLUB_BATCH}`),
    );
    for (const { club_id: clubId } of rows) {
      await db.withSystem(SEND, { clubId }, (tx) =>
        sendToClub(tx, messageId, clubId, message, channels, now()),
      );
      sent++;
    }
    after = rows.at(-1)?.club_id ?? null;
    if (rows.length < CLUB_BATCH) break;
  }
  await db.withSystem(SEND, {}, (tx) =>
    tx.execute(sql`
      UPDATE public.platform_messages m SET status = 'sent', finished_at = now()
      WHERE m.id = ${messageId}::uuid AND m.status = 'sending' AND NOT EXISTS (
        SELECT 1 FROM public.platform_message_clubs c
        WHERE c.message_id = m.id AND c.sent_at IS NULL)`),
  );
  return sent;
}

/**
 * Once per club and security message, a day after it went out: to whoever
 * manages the club now, also those who were not managers then.
 */
export async function remindPlatformMessages(
  db: Database,
  channels: Channels,
  now = new Date(),
): Promise<number> {
  const { rows } = await db.withSystem(REMIND, {}, (tx) =>
    tx.execute<{ message_id: string; club_id: string; texts: PlatformMessageTexts }>(sql`
      SELECT c.message_id, c.club_id, m.texts FROM public.platform_messages m
      JOIN public.platform_message_clubs c ON c.message_id = m.id
      WHERE m.kind = 'security'
        AND m.sent_at > ${now.toISOString()}::timestamptz - make_interval(days => ${PLATFORM_MESSAGE_FOLLOW_UP_DAYS})
        AND c.needs_confirmation AND c.confirmed_at IS NULL AND c.reminded_at IS NULL
        AND c.sent_at <= ${now.toISOString()}::timestamptz - make_interval(hours => ${PLATFORM_MESSAGE_REMIND_HOURS})
      ORDER BY c.message_id, c.club_id LIMIT 1000`),
  );
  let reminded = 0;
  for (const { message_id: messageId, club_id: clubId, texts } of rows) {
    await db.withSystem(REMIND, { clubId }, async (tx) => {
      const { rowCount } = await tx.execute(sql`
        UPDATE public.platform_message_clubs SET reminded_at = ${now.toISOString()}::timestamptz
        WHERE message_id = ${messageId}::uuid AND club_id = ${clubId}::uuid
          AND confirmed_at IS NULL AND reminded_at IS NULL`);
      if (rowCount !== 1) return;
      const people = await peopleOf(tx, clubId, "managers");
      const added = await giveReceipts(tx, messageId, clubId, people);
      if (added > 0) {
        await tx.execute(sql`
          WITH club AS (
            UPDATE public.platform_message_clubs SET recipients = recipients + ${added}
            WHERE message_id = ${messageId}::uuid AND club_id = ${clubId}::uuid
          )
          UPDATE public.platform_messages SET sent_people = sent_people + ${added}
          WHERE id = ${messageId}::uuid`);
      }
      await notify(tx, {
        messageId,
        clubId,
        people,
        type: "platform.message.reminder",
        texts,
        dedupeKey: `platform_message:${messageId}:reminder`,
        channels,
        now,
      });
      reminded++;
    });
  }
  return reminded;
}

export const deleteOldPlatformMessages = (
  db: Database,
  months = PLATFORM_MESSAGE_RETENTION_MONTHS,
): Promise<number> =>
  db.withSystem(RETENTION, {}, async (tx) => {
    const { rowCount } = await tx.execute(sql`
      DELETE FROM public.platform_messages WHERE sent_at < now() - make_interval(months => ${months})`);
    return rowCount ?? 0;
  });

export function platformMessageTasks(db: Database, channels: Channels): Record<string, Task> {
  const id = (payload: unknown) => DOMAIN_EVENTS["platform.message.sent"].parse(payload).messageId;
  return {
    [COUNT]: async (payload) => void (await countPlatformMessage(db, id(payload))),
    [SEND]: async (payload, helpers) => {
      const messageId = id(payload);
      const clubs = await sendPlatformMessage(db, messageId, channels);
      helpers.logger.info("platform message sent", { messageId, clubs });
    },
    [REMIND]: async (_payload, helpers) => {
      const clubs = await remindPlatformMessages(db, channels);
      if (clubs > 0) helpers.logger.info("platform messages reminded of", { clubs });
    },
    [RETENTION]: async (_payload, helpers) => {
      const messages = await deleteOldPlatformMessages(db);
      if (messages > 0) helpers.logger.info("old platform messages deleted", { messages });
    },
  };
}
