// SPDX-License-Identifier: AGPL-3.0-only
// The operators' messages to the clubs (P3.26 part C, ADR 0084 decision 7).
// The rows say how many, never who: which managers read and confirmed is in
// platform_message_receipts, which row-level security shows to nobody but
// the reader and the worker.

import { sql, type Tx } from "@laganda/db";
import {
  PLATFORM_MESSAGE_FOLLOW_UP_DAYS,
  PLATFORM_MESSAGE_REMIND_HOURS,
  type PlatformMessageAudience,
  type PlatformMessageInput,
  type PlatformMessageKind,
  type PlatformMessageLocale,
  type PlatformMessageStatus,
  type PlatformMessageTexts,
} from "@laganda/shared";

const date = (value: string | null): Date | null => (value ? new Date(value) : null);

type MessageDb = {
  id: string;
  kind: PlatformMessageKind;
  audience: PlatformMessageAudience;
  all_clubs: boolean;
  texts: PlatformMessageTexts;
  status: PlatformMessageStatus;
  version: number;
  audience_clubs: number | null;
  audience_people: number | null;
  audience_locales: PlatformMessageLocale[] | null;
  counted_at: string | null;
  sent_by_person_id: string | null;
  created_at: string;
  sent_at: string | null;
  sent_clubs: number;
  sent_people: number;
  read_people: number;
  confirmed_clubs: number;
};

const COLUMNS = sql`m.id, m.kind, m.audience, m.all_clubs, m.texts, m.status, m.version,
  m.audience_clubs, m.audience_people, m.audience_locales, m.counted_at::text, m.sent_by_person_id,
  m.created_at::text, m.sent_at::text, m.sent_clubs, m.sent_people, m.read_people, m.confirmed_clubs`;

const toMessage = (r: MessageDb) => ({
  id: r.id,
  kind: r.kind,
  audience: r.audience,
  allClubs: r.all_clubs,
  texts: r.texts,
  status: r.status,
  version: r.version,
  counted:
    r.counted_at === null
      ? null
      : {
          clubs: r.audience_clubs ?? 0,
          people: r.audience_people ?? 0,
          locales: r.audience_locales ?? [],
        },
  sentByPersonId: r.sent_by_person_id,
  createdAt: new Date(r.created_at),
  sentAt: date(r.sent_at),
  results: {
    clubs: r.sent_clubs,
    people: r.sent_people,
    read: r.read_people,
    confirmedClubs: r.confirmed_clubs,
  },
});
export type MessageRow = ReturnType<typeof toMessage>;

/** Newest first. */
export async function list(tx: Tx, cursor: string | null, limit: number): Promise<MessageRow[]> {
  const { rows } = await tx.execute<MessageDb>(sql`
    SELECT ${COLUMNS} FROM public.platform_messages m
    WHERE true ${cursor ? sql`AND m.id < ${cursor}::uuid` : sql``}
    ORDER BY m.id DESC LIMIT ${limit}`);
  return rows.map(toMessage);
}

export async function find(tx: Tx, id: string): Promise<MessageRow | null> {
  const { rows } = await tx.execute<MessageDb>(sql`
    SELECT ${COLUMNS} FROM public.platform_messages m WHERE m.id = ${id}::uuid`);
  return rows[0] ? toMessage(rows[0]) : null;
}

const label = (column: "created_by" | "sent_by" | "approved_by") => sql`
  (SELECT o.label FROM public.platform_operators o
   WHERE o.person_id = m.${sql.raw(`${column}_person_id`)} ORDER BY o.valid_from DESC LIMIT 1)`;

/** The message's page: with the operators' labels and the clubs chosen before it is sent. */
export async function findPage(tx: Tx, id: string) {
  const { rows } = await tx.execute<
    MessageDb & {
      created_by: string | null;
      sent_by: string | null;
      approved_by: string | null;
      chosen: string[];
      other_operator: boolean;
    }
  >(sql`
    SELECT ${COLUMNS}, ${label("created_by")} AS created_by, ${label("sent_by")} AS sent_by,
      ${label("approved_by")} AS approved_by,
      CASE WHEN m.sent_at IS NULL AND NOT m.all_clubs THEN
        (SELECT coalesce(jsonb_agg(c.club_id), '[]') FROM public.platform_message_clubs c
         WHERE c.message_id = m.id) ELSE '[]' END AS chosen,
      app.has_other_message_operator() AS other_operator
    FROM public.platform_messages m WHERE m.id = ${id}::uuid`);
  const row = rows[0];
  return row
    ? {
        ...toMessage(row),
        createdBy: row.created_by,
        sentBy: row.sent_by,
        approvedBy: row.approved_by,
        chosenClubIds: row.chosen,
        otherOperator: row.other_operator,
      }
    : null;
}

export async function insert(tx: Tx, input: PlatformMessageInput): Promise<string> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.platform_messages (kind, audience, all_clubs, texts, created_by_person_id)
    VALUES (${input.kind}, ${input.audience}, ${input.allClubs}, ${JSON.stringify(input.texts)}::jsonb,
      app.current_person_id()) RETURNING id`);
  return rows[0]!.id;
}

/** What a change means for the rest: a new version, counted and approved again. */
const CHANGED = sql`version = version + 1, status = 'draft', counted_at = NULL,
  sent_by_person_id = NULL, approved_by_person_id = NULL`;
const NOT_SENT = sql`status IN ('draft', 'awaiting_approval')`;

export async function update(tx: Tx, id: string, input: PlatformMessageInput): Promise<boolean> {
  const { rowCount } = await tx.execute(sql`
    UPDATE public.platform_messages SET kind = ${input.kind}, audience = ${input.audience},
      all_clubs = ${input.allClubs}, texts = ${JSON.stringify(input.texts)}::jsonb, ${CHANGED}
    WHERE id = ${id}::uuid AND ${NOT_SENT}`);
  return rowCount === 1;
}

export async function setClubs(tx: Tx, id: string, clubIds: readonly string[]): Promise<boolean> {
  const { rowCount } = await tx.execute(sql`
    UPDATE public.platform_messages SET all_clubs = false, ${CHANGED}
    WHERE id = ${id}::uuid AND ${NOT_SENT}`);
  if (rowCount !== 1) return false;
  const ids = `{${clubIds.join(",")}}`;
  await tx.execute(sql`
    DELETE FROM public.platform_message_clubs
    WHERE message_id = ${id}::uuid AND club_id <> ALL (${ids}::uuid[])`);
  await tx.execute(sql`
    INSERT INTO public.platform_message_clubs (message_id, club_id)
    SELECT ${id}::uuid, c FROM unnest(${ids}::uuid[]) c
    ON CONFLICT (message_id, club_id) DO NOTHING`);
  return true;
}

export async function remove(tx: Tx, id: string): Promise<boolean> {
  const { rowCount } = await tx.execute(sql`
    DELETE FROM public.platform_messages WHERE id = ${id}::uuid AND ${NOT_SENT}`);
  return rowCount === 1;
}

export async function hasOtherOperator(tx: Tx): Promise<boolean> {
  const { rows } = await tx.execute<{ other: boolean }>(sql`
    SELECT app.has_other_message_operator() AS other`);
  return rows[0]!.other;
}

/** False when somebody changed or sent it in the meantime. */
export async function requestApproval(tx: Tx, id: string, version: number): Promise<boolean> {
  const { rowCount } = await tx.execute(sql`
    UPDATE public.platform_messages
    SET status = 'awaiting_approval', sent_by_person_id = app.current_person_id()
    WHERE id = ${id}::uuid AND status = 'draft' AND version = ${version}`);
  return rowCount === 1;
}

export async function startSending(
  tx: Tx,
  id: string,
  version: number,
  from: "draft" | "awaiting_approval",
): Promise<boolean> {
  const who =
    from === "draft"
      ? sql`sent_by_person_id = app.current_person_id()`
      : sql`approved_by_person_id = app.current_person_id()`;
  const { rowCount } = await tx.execute(sql`
    UPDATE public.platform_messages SET status = 'sending', sent_at = now(), ${who}
    WHERE id = ${id}::uuid AND status = ${from} AND version = ${version}`);
  return rowCount === 1;
}

export async function unconfirmed(
  tx: Tx,
  messageId: string,
  cursor: string | null,
  limit: number,
): Promise<
  { clubId: string; sentAt: Date; recipients: number; read: number; remindedAt: Date | null }[]
> {
  const { rows } = await tx.execute<{
    club_id: string;
    sent_at: string;
    recipients: number;
    read_by: number;
    reminded_at: string | null;
  }>(sql`
    SELECT club_id, sent_at::text, recipients, read_by, reminded_at::text
    FROM public.platform_message_clubs
    WHERE message_id = ${messageId}::uuid AND needs_confirmation AND confirmed_at IS NULL
      ${cursor ? sql`AND club_id > ${cursor}::uuid` : sql``}
    ORDER BY club_id LIMIT ${limit}`);
  return rows.map((r) => ({
    clubId: r.club_id,
    sentAt: new Date(r.sent_at),
    recipients: r.recipients,
    read: r.read_by,
    remindedAt: date(r.reminded_at),
  }));
}

// --- For the console's other pages (within their statements) -----------------------------

/**
 * For the console's first page, as two scalars: messages the caller can
 * approve, and clubs that have not confirmed a security message a day after
 * it went out. Row-level security makes both 0 without `messages`.
 */
export const messagesFollowUp = {
  toApprove: sql`(SELECT count(*)::int FROM public.platform_messages
    WHERE status = 'awaiting_approval' AND sent_by_person_id <> app.current_person_id())`,
  unconfirmed: sql`(SELECT coalesce(sum(sent_clubs - confirmed_clubs), 0)::int
    FROM public.platform_messages WHERE kind = 'security'
      AND sent_at < now() - make_interval(hours => ${PLATFORM_MESSAGE_REMIND_HOURS})
      AND sent_at > now() - make_interval(days => ${PLATFORM_MESSAGE_FOLLOW_UP_DAYS}))`,
};

/** For a club's page: security messages none of its managers has confirmed. */
export const unconfirmedInClub = (clubId: string) => sql`
  (SELECT count(*)::int FROM public.platform_message_clubs
   WHERE club_id = ${clubId}::uuid AND needs_confirmation AND confirmed_at IS NULL)`;

// --- The reader ---------------------------------------------------------------------------

/** Row-level security shows it to those who got it. */
export async function findMine(tx: Tx, id: string) {
  const { rows } = await tx.execute<{
    kind: PlatformMessageKind;
    texts: PlatformMessageTexts;
    sent_at: string;
    receipts: number;
    waiting: number;
    confirmed_at: string | null;
  }>(sql`
    SELECT m.kind, m.texts, m.sent_at::text, count(r.id)::int AS receipts,
      (count(r.id) FILTER (WHERE r.confirmed_at IS NULL))::int AS waiting,
      max(r.confirmed_at)::text AS confirmed_at
    FROM public.platform_messages m
    LEFT JOIN public.platform_message_receipts r
      ON r.message_id = m.id AND r.person_id = app.current_person_id()
    WHERE m.id = ${id}::uuid AND m.status IN ('sending', 'sent') GROUP BY m.id`);
  const row = rows[0];
  if (!row) return null;
  const asked = row.kind === "security" && row.receipts > 0;
  return {
    kind: row.kind,
    texts: row.texts,
    sentAt: new Date(row.sent_at),
    needsConfirmation: asked,
    confirmedAt: asked && row.waiting === 0 ? date(row.confirmed_at) : null,
  };
}

/** The caller has read it, or confirms it; the clubs that are confirmed by this. */
export async function mark(tx: Tx, id: string, confirm: boolean): Promise<string[]> {
  const { rows } = await tx.execute<{ club_id: string }>(sql`
    SELECT app.mark_platform_message(${id}::uuid, ${confirm}) AS club_id`);
  await tx.execute(sql`
    UPDATE public.notifications SET read_at = now()
    WHERE recipient_person_id = app.current_person_id() AND read_at IS NULL
      AND dedupe_key IN (${`platform_message:${id}`}, ${`platform_message:${id}:reminder`})`);
  return rows.map((r) => r.club_id);
}

export async function inClub(tx: Tx, clubId: string): Promise<void> {
  await tx.execute(sql`SELECT set_config('app.club_id', ${clubId}, true)`);
}
