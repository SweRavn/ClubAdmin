// SPDX-License-Identifier: AGPL-3.0-only
// Tables of the notifications module (P1.7, ADR 0039): notices of the
// logged-in person, their account's settings and push devices. Row-level
// security limits every statement to the caller's own rows.

import { and, asc, desc, eq, inArray, isNull, lt, lte, schema, sql, type Tx } from "@laganda/db";
import type { MessageAutomations, NotificationCategory } from "@laganda/shared";

const { notifications, pushDevices, accounts, clubs } = schema;

export type NotificationRow = Pick<
  typeof notifications.$inferSelect,
  | "id"
  | "clubId"
  | "category"
  | "type"
  | "subjectType"
  | "subjectId"
  | "aboutPersonIds"
  | "params"
  | "createdAt"
  | "readAt"
>;

export interface InboxOptions {
  cursor?: string | undefined;
  unread: boolean;
  category?: NotificationCategory | undefined;
  limit: number;
}

/** The inbox page (keyset on `notifications_inbox_idx`); also used by the query-plan test. */
export function inboxQuery(tx: Tx, personId: string, options: InboxOptions) {
  return (
    tx
      .select({
        id: notifications.id,
        clubId: notifications.clubId,
        category: notifications.category,
        type: notifications.type,
        subjectType: notifications.subjectType,
        subjectId: notifications.subjectId,
        aboutPersonIds: notifications.aboutPersonIds,
        params: notifications.params,
        createdAt: notifications.createdAt,
        readAt: notifications.readAt,
      })
      .from(notifications)
      .where(
        and(
          eq(notifications.recipientPersonId, personId),
          options.cursor ? lt(notifications.id, options.cursor) : undefined,
          options.unread ? isNull(notifications.readAt) : undefined,
          options.category ? eq(notifications.category, options.category) : undefined,
        ),
      )
      // The index's own order (recipient, id DESC): the planner then never walks
      // the primary key backwards past other people's notices.
      .orderBy(asc(notifications.recipientPersonId), desc(notifications.id))
      .limit(options.limit)
  );
}

export async function listNotifications(
  tx: Tx,
  personId: string,
  options: InboxOptions,
): Promise<NotificationRow[]> {
  return inboxQuery(tx, personId, options);
}

/** Unread notices up to `cap`, on the partial index `notifications_unread_idx`. */
export const unreadCountQuery = (personId: string, cap: number) => sql`
  SELECT count(*)::int AS n FROM (
    SELECT 1 FROM public.notifications
    WHERE recipient_person_id = ${personId} AND read_at IS NULL LIMIT ${cap}) u`;

/** Unread notices, counted up to `cap` (the partial index stops there). */
export async function countUnread(tx: Tx, personId: string, cap: number): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(unreadCountQuery(personId, cap));
  return rows[0]?.n ?? 0;
}

export async function markRead(
  tx: Tx,
  personId: string,
  target: { ids: readonly string[] } | { before: string },
): Promise<number> {
  const rows = await tx
    .update(notifications)
    .set({ readAt: sql`now()` })
    .where(
      and(
        eq(notifications.recipientPersonId, personId),
        isNull(notifications.readAt),
        "ids" in target
          ? inArray(notifications.id, [...target.ids])
          : lte(notifications.id, target.before),
      ),
    )
    .returning({ id: notifications.id });
  return rows.length;
}

export interface ClubLabel {
  name: string;
  defaultLocale: string;
}

/** Names and languages of the clubs notices came from (also clubs the person has left since). */
export async function clubLabels(
  tx: Tx,
  clubIds: readonly string[],
): Promise<Map<string, ClubLabel>> {
  if (clubIds.length === 0) return new Map();
  const rows = await tx
    .select({ id: clubs.id, name: clubs.name, defaultLocale: clubs.defaultLocale })
    .from(clubs)
    .where(inArray(clubs.id, [...clubIds]));
  return new Map(rows.map((r) => [r.id, { name: r.name, defaultLocale: r.defaultLocale }]));
}

export type SettingsRow = { id: string; locale: string | null; settings: unknown };

export async function accountSettings(tx: Tx, personId: string): Promise<SettingsRow | null> {
  const [row] = await tx
    .select({
      id: accounts.id,
      locale: accounts.locale,
      settings: accounts.notificationSettings,
    })
    .from(accounts)
    .where(eq(accounts.personId, personId));
  return row ?? null;
}

export async function saveSettings(
  tx: Tx,
  accountId: string,
  settings: Record<string, unknown>,
): Promise<void> {
  await tx
    .update(accounts)
    .set({ notificationSettings: settings })
    .where(eq(accounts.id, accountId));
}

export type DeviceRow = Pick<
  typeof pushDevices.$inferSelect,
  "id" | "platform" | "appVariant" | "lastSeenAt" | "disabledAt"
>;

const deviceColumns = {
  id: pushDevices.id,
  platform: pushDevices.platform,
  appVariant: pushDevices.appVariant,
  lastSeenAt: pushDevices.lastSeenAt,
  disabledAt: pushDevices.disabledAt,
};

export async function listDevices(tx: Tx): Promise<DeviceRow[]> {
  return tx
    .select(deviceColumns)
    .from(pushDevices)
    .where(isNull(pushDevices.disabledAt))
    .orderBy(desc(pushDevices.lastSeenAt));
}

/** The caller's device with this token, if any (other accounts' rows are not visible). */
export async function ownDeviceByHash(tx: Tx, tokenHash: string): Promise<DeviceRow | null> {
  const [row] = await tx
    .select(deviceColumns)
    .from(pushDevices)
    .where(eq(pushDevices.tokenHash, tokenHash));
  return row ?? null;
}

/** Registers the token on the caller's account (moving it from another account). */
export async function claimDevice(
  tx: Tx,
  values: {
    tokenHash: string;
    tokenSealed: string;
    platform: string;
    appVariant: string;
    sessionHandle: string | null;
  },
): Promise<DeviceRow> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    SELECT app.claim_push_device(${values.tokenHash}, ${values.tokenSealed},
      ${values.platform}, ${values.appVariant}, ${values.sessionHandle}::text) AS id`);
  const [row] = await tx
    .select(deviceColumns)
    .from(pushDevices)
    .where(eq(pushDevices.id, rows[0]!.id));
  return row!;
}

/** The caller's devices registered in an app session (row-level security: own account only). */
export async function deleteSessionDevices(tx: Tx, sessionHandle: string): Promise<string[]> {
  const rows = await tx
    .delete(pushDevices)
    .where(eq(pushDevices.sessionHandle, sessionHandle))
    .returning({ id: pushDevices.id });
  return rows.map((r) => r.id);
}

export async function deleteDevice(tx: Tx, id: string): Promise<boolean> {
  const rows = await tx
    .delete(pushDevices)
    .where(eq(pushDevices.id, id))
    .returning({ id: pushDevices.id });
  return rows.length > 0;
}

/** Turns a category's email off (unsubscribe link; system context). Returns whether the account exists. */
export async function setCategoryEmailNever(
  tx: Tx,
  accountId: string,
  category: NotificationCategory,
): Promise<boolean> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    UPDATE public.accounts
    SET notification_settings = jsonb_set(
      jsonb_set(notification_settings, '{categories}',
        coalesce(notification_settings -> 'categories', '{}'::jsonb)),
      ARRAY['categories', ${category}],
      coalesce(notification_settings -> 'categories' -> ${category}, '{}'::jsonb)
        || '{"email": "never"}'::jsonb)
    WHERE id = ${accountId}
    RETURNING id`);
  return rows.length > 0;
}

/** The automations that message the caller or their children, by club (names only, P3.10). */
export async function messageAutomations(tx: Tx): Promise<MessageAutomations["clubs"]> {
  const { rows } = await tx.execute<{
    club_id: string;
    club_name: string;
    name: string;
    group_name: string | null;
  }>(sql`SELECT club_id, club_name, name, group_name FROM app.my_message_automations()`);
  const clubs = new Map<string, MessageAutomations["clubs"][number]>();
  for (const r of rows) {
    const club = clubs.get(r.club_id) ?? {
      club: { id: r.club_id, name: r.club_name },
      automations: [],
    };
    club.automations.push({ name: r.name, group: r.group_name });
    clubs.set(r.club_id, club);
  }
  return [...clubs.values()];
}

/** What was given up on in the last week, by channel and code (P3.26; the failed rows' own index). */
export async function failedDeliveries(
  tx: Tx,
): Promise<{ channel: "email" | "push"; code: string; count: number; lastAt: Date }[]> {
  const { rows } = await tx.execute<{
    channel: "email" | "push";
    code: string;
    count: number;
    last_at: string;
  }>(sql`
    SELECT channel, coalesce(error_code, 'unknown') AS code, count(*)::int AS count,
      max(updated_at)::text AS last_at
    FROM public.notification_deliveries
    WHERE status = 'failed' AND created_at > now() - interval '7 days'
    GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 50`);
  return rows.map((r) => ({
    channel: r.channel,
    code: r.code,
    count: r.count,
    lastAt: new Date(r.last_at),
  }));
}

/** Queues them once more, with all their attempts back; the number queued. */
export async function retryDeliveries(
  tx: Tx,
  group: { channel: "email" | "push"; code: string },
): Promise<number> {
  const { rowCount } = await tx.execute(sql`
    UPDATE public.notification_deliveries
    SET status = 'queued', attempts = 0, error_code = NULL, send_after = now()
    WHERE status = 'failed' AND created_at > now() - interval '7 days'
      AND channel = ${group.channel} AND coalesce(error_code, 'unknown') = ${group.code}`);
  return rowCount ?? 0;
}
