// SPDX-License-Identifier: AGPL-3.0-only
// Scheduled and debounced notification work (P1.7, ADR 0039):
// - `notifications:fanout`: debounced notices (an activity's or series'
//   changes, a late "not coming"), reading the state when they run;
// - `notifications:response_reminders` (every 15 minutes): 24 hours before
//   an activity's deadline (or start), those who have not answered;
// - `notifications:response_requests` (every 5 minutes, P1.14): the answer
//   request a chosen time before a session, once, to those who take part and
//   have not answered;
// - `notifications:event_reminders` (every 15 minutes): 24 hours before an
//   event's sign-up closes, its audience who have not signed up;
// - `notifications:size_checks` (daily, P2.11): are the clothing sizes still right?
// - `notifications:retention` (daily): notices after 90 days, deliveries
//   after 30, devices 90 days after they were last seen.

import { getCountryPack, isSupportedCountry } from "@laganda/country-packs";
import { type Database, sql, type Tx } from "@laganda/db";
import {
  NOTICE_HORIZON_DAYS,
  NOTICE_LEAD_HOURS,
  SIZE_CHECK_FRESH_DAYS,
  SIZE_CHECK_UNTIL_AGE,
  yearsOld,
  z,
} from "@laganda/shared";
import type { Task } from "graphile-worker";

import { type Channels, createNotices, type Notice, uuidArray } from "./fanout.ts";
import {
  activityFacts,
  activityParams,
  answerers,
  eventAudience,
  eventFacts,
  eventParams,
  leaders,
  participants,
  RIGHTS,
  useClub,
  withGuardians,
} from "./recipients.ts";

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export interface NotificationTaskDependencies {
  db: Database;
  channels: Channels;
  now?: () => Date;
}

const FanoutPayload = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("activity"), clubId: z.uuid(), activityId: z.uuid() }),
  z.object({ kind: z.literal("series"), clubId: z.uuid(), seriesId: z.uuid() }),
  z.object({ kind: z.literal("late"), clubId: z.uuid(), activityId: z.uuid(), personId: z.uuid() }),
]);

export function fanoutTask(deps: NotificationTaskDependencies): Task {
  return async (payload) => {
    const job = FanoutPayload.parse(payload);
    const at = deps.now?.() ?? new Date();
    await deps.db.withSystem("notifications:fanout", {}, async (tx) => {
      const notices =
        job.kind === "activity"
          ? await activityChanged(tx, job.clubId, job.activityId, at)
          : job.kind === "series"
            ? await seriesChanged(tx, job.clubId, job.seriesId, at)
            : await lateDecline(tx, job.clubId, job.activityId, job.personId, at);
      await createNotices(tx, notices, { channels: deps.channels, now: at });
    });
  };
}

/** An activity changed (time, place, title, …): its participants, once per version. */
async function activityChanged(
  tx: Tx,
  clubId: string,
  activityId: string,
  at: Date,
): Promise<Notice[]> {
  const a = await activityFacts(tx, clubId, activityId);
  if (!a || a.status !== "scheduled") return [];
  if (a.startsAt.getTime() <= at.getTime()) return [];
  if (a.startsAt.getTime() > at.getTime() + NOTICE_HORIZON_DAYS * DAY_MS) return [];
  const people = await withGuardians(tx, await participants(tx, a.id), RIGHTS.schedule);
  return [...people].map(([recipient, about]) => ({
    recipientPersonId: recipient,
    clubId,
    type: "activity.moved",
    subjectType: "activity",
    subjectId: a.id,
    about,
    params: activityParams(a),
    dedupeKey: `activity:${a.id}:seq:${a.sequence}`,
    dueAt: a.startsAt,
  }));
}

/** A series changed: the members of its groups, if a session is within the horizon. */
async function seriesChanged(
  tx: Tx,
  clubId: string,
  seriesId: string,
  at: Date,
): Promise<Notice[]> {
  await useClub(tx, clubId);
  const { rows } = await tx.execute<{
    title: string;
    updated_at: string;
    next_start: string | null;
    group_name: string | null;
    time_zone: string;
  }>(sql`
    SELECT s.title, s.updated_at, c.time_zone,
      (SELECT min(a.starts_at) FROM public.activities a
       WHERE a.series_id = s.id AND a.status = 'scheduled' AND a.starts_at > ${at.toISOString()}::timestamptz) AS next_start,
      (SELECT g.name FROM public.activity_series_groups sg JOIN public.groups g ON g.id = sg.group_id
       WHERE sg.series_id = s.id ORDER BY g.name LIMIT 1) AS group_name
    FROM public.activity_series s JOIN public.clubs c ON c.id = s.club_id WHERE s.id = ${seriesId}`);
  const s = rows[0];
  if (!s?.next_start) return [];
  const next = new Date(s.next_start);
  if (next.getTime() > at.getTime() + NOTICE_HORIZON_DAYS * DAY_MS) return [];
  const { rows: members } = await tx.execute<{ person_id: string }>(sql`
    SELECT DISTINCT gm.person_id FROM public.activity_series_groups sg
    JOIN public.group_memberships gm ON gm.group_id = sg.group_id
      AND gm.participates AND gm.valid_to IS NULL
    WHERE sg.series_id = ${seriesId}`);
  const people = await withGuardians(
    tx,
    members.map((m) => m.person_id),
    RIGHTS.schedule,
  );
  return [...people].map(([recipient, about]) => ({
    recipientPersonId: recipient,
    clubId,
    type: "series.changed",
    subjectType: "series",
    subjectId: seriesId,
    about,
    params: {
      title: s.title,
      group: s.group_name,
      startsAt: next.toISOString(),
      timeZone: s.time_zone,
    },
    dedupeKey: `series:${seriesId}:${Date.parse(s.updated_at)}`,
    dueAt: next,
  }));
}

/** "Not coming" after the deadline or within 24 hours, still so after five minutes: the leaders. */
async function lateDecline(
  tx: Tx,
  clubId: string,
  activityId: string,
  personId: string,
  at: Date,
): Promise<Notice[]> {
  const a = await activityFacts(tx, clubId, activityId);
  if (!a || a.status !== "scheduled" || a.startsAt.getTime() <= at.getTime()) return [];
  const { rows } = await tx.execute<{
    status: string;
    responded_at: string;
    responded_by_person_id: string;
  }>(sql`
    SELECT status, responded_at, responded_by_person_id FROM public.activity_responses
    WHERE activity_id = ${activityId} AND person_id = ${personId}`);
  const answer = rows[0];
  if (answer?.status !== "not_attending") return [];
  const recipients = (await leaders(tx, clubId, activityId)).filter(
    // A leader who set the answer knows already.
    (id) => id !== answer.responded_by_person_id && id !== personId,
  );
  return recipients.map((recipient) => ({
    recipientPersonId: recipient,
    clubId,
    type: "response.late_decline",
    subjectType: "activity",
    subjectId: a.id,
    about: [personId],
    params: activityParams(a),
    dedupeKey: `late:${a.id}:${personId}:${Date.parse(answer.responded_at)}`,
    dueAt: a.startsAt,
  }));
}

/** 24 hours before an answer is due, those who have not answered (via those who may answer). */
export function responseRemindersTask(deps: NotificationTaskDependencies): Task {
  return async () => {
    const at = deps.now?.() ?? new Date();
    for (const clubId of await clubIds(deps.db)) {
      await deps.db.withSystem("notifications:response_reminders", { clubId }, async (tx) => {
        // The partial index activities_reminder_idx, in each club (tenant row-level security).
        const { rows } = await tx.execute<{ id: string; club_id: string }>(reminderScanQuery(at));
        for (const row of rows) {
          const a = await activityFacts(tx, row.club_id, row.id);
          if (!a) continue;
          const roster = await answerers(tx, a.id);
          if (roster.length === 0) continue;
          const { rows: answered } = await tx.execute<{ person_id: string }>(sql`
          SELECT person_id FROM public.activity_responses
          WHERE club_id = ${a.clubId} AND activity_id = ${a.id}
            AND person_id = ANY (${uuidArray(roster)}::uuid[])`);
          const done = new Set(answered.map((r) => r.person_id));
          const people = await withGuardians(
            tx,
            roster.filter((id) => !done.has(id)),
            RIGHTS.answer,
          );
          await createNotices(
            tx,
            [...people].map(([recipient, about]) => ({
              recipientPersonId: recipient,
              clubId: a.clubId,
              type: "response.reminder",
              subjectType: "activity",
              subjectId: a.id,
              about,
              params: activityParams(a),
              dedupeKey: `reminder:${a.id}`,
              dueAt: a.respondBy ?? a.startsAt,
            })),
            { channels: deps.channels, now: at },
          );
        }
      });
    }
  };
}

/**
 * The answer request before each session (P1.14): when its moment has come,
 * once (requested_at), to the roster who have not answered, via those who
 * may answer for them. Cancelled sessions and sessions without answers get
 * none; a session that has started is marked without a notice.
 */
export function responseRequestsTask(deps: NotificationTaskDependencies): Task {
  return async () => {
    const at = deps.now?.() ?? new Date();
    for (const clubId of await clubIds(deps.db)) {
      await deps.db.withSystem("notifications:response_requests", { clubId }, async (tx) => {
        // The partial index activities_request_idx, in each club (tenant row-level security).
        const { rows } = await tx.execute<{ id: string; club_id: string; late: boolean }>(sql`
          SELECT a.id, a.club_id, a.starts_at <= ${at.toISOString()}::timestamptz AS late
          FROM public.activities a
          WHERE a.club_id = ${clubId} AND a.requested_at IS NULL AND a.status = 'scheduled'
            AND a.request_at IS NOT NULL AND a.request_at <= ${at.toISOString()}::timestamptz
          ORDER BY a.request_at
          LIMIT 500
          FOR UPDATE SKIP LOCKED`);
        for (const row of rows) {
          await tx.execute(sql`
            UPDATE public.activities SET requested_at = ${at.toISOString()}::timestamptz
            WHERE id = ${row.id}`);
          if (row.late) continue;
          const a = await activityFacts(tx, row.club_id, row.id);
          if (!a || a.responseMode === "none") continue;
          const roster = await answerers(tx, a.id);
          if (roster.length === 0) continue;
          const { rows: answered } = await tx.execute<{ person_id: string }>(sql`
            SELECT person_id FROM public.activity_responses
            WHERE club_id = ${a.clubId} AND activity_id = ${a.id}
              AND person_id = ANY (${uuidArray(roster)}::uuid[])`);
          const done = new Set(answered.map((r) => r.person_id));
          const people = await withGuardians(
            tx,
            roster.filter((id) => !done.has(id)),
            RIGHTS.answer,
          );
          await createNotices(
            tx,
            [...people].map(([recipient, about]) => ({
              recipientPersonId: recipient,
              clubId: a.clubId,
              type: "response.requested",
              subjectType: "activity",
              subjectId: a.id,
              about,
              params: activityParams(a),
              dedupeKey: `request:${a.id}`,
              dueAt: a.startsAt,
            })),
            { channels: deps.channels, now: at },
          );
        }
      });
    }
  };
}

/** The clubs (system read); scheduled scans run club by club. */
async function clubIds(db: Database): Promise<string[]> {
  const { rows } = await db.withSystem("notifications:clubs", {}, (tx) =>
    tx.execute<{ id: string }>(sql`SELECT id FROM public.clubs WHERE status <> 'archived'`),
  );
  return rows.map((r) => r.id);
}

/** Requested activities of the club (its RLS context) whose answer is due within the lead time. */
export const reminderScanQuery = (at: Date) => sql`
        SELECT a.id, a.club_id FROM public.activities a
        WHERE a.response_mode = 'requested' AND a.status = 'scheduled'
          AND coalesce(a.respond_by, a.starts_at) > ${at.toISOString()}::timestamptz
          AND coalesce(a.respond_by, a.starts_at) <= ${new Date(at.getTime() + NOTICE_LEAD_HOURS * HOUR_MS).toISOString()}::timestamptz
          AND a.starts_at > ${at.toISOString()}::timestamptz
        LIMIT 2000`;

/** 24 hours before sign-up closes, the audience who have not signed up (via those who may sign up). */
export function eventRemindersTask(deps: NotificationTaskDependencies): Task {
  return async () => {
    const at = deps.now?.() ?? new Date();
    for (const clubId of await clubIds(deps.db)) {
      await deps.db.withSystem("notifications:event_reminders", { clubId }, async (tx) => {
        const { rows } = await tx.execute<{ id: string; club_id: string }>(sql`
        SELECT e.id, e.club_id FROM public.events e
        WHERE e.status = 'published'
          AND (e.registration_opens_at IS NULL OR e.registration_opens_at <= ${at.toISOString()}::timestamptz)
          AND e.registration_closes_at > ${at.toISOString()}::timestamptz
          AND e.registration_closes_at <= ${new Date(at.getTime() + NOTICE_LEAD_HOURS * HOUR_MS).toISOString()}::timestamptz
        LIMIT 500`);
        for (const row of rows) {
          const e = await eventFacts(tx, row.club_id, row.id);
          if (!e) continue;
          const audience = await eventAudience(tx, e);
          const { rows: signed } = await tx.execute<{ person_id: string }>(sql`
          SELECT person_id FROM public.event_registrations
          WHERE event_id = ${e.id} AND status IN ('confirmed', 'waitlisted', 'offered', 'cancelled', 'declined')`);
          const done = new Set(signed.map((r) => r.person_id));
          const people = await withGuardians(
            tx,
            audience.filter((id) => !done.has(id)),
            RIGHTS.events,
          );
          await createNotices(
            tx,
            [...people].map(([recipient, about]) => ({
              recipientPersonId: recipient,
              clubId: e.clubId,
              type: "event.signup.reminder",
              subjectType: "event",
              subjectId: e.id,
              about,
              params: eventParams(e),
              dedupeKey: `event:${e.id}:reminder`,
              dueAt: e.closesAt,
            })),
            { channels: deps.channels, now: at },
          );
        }
      });
    }
  };
}

/**
 * The day before a shift (P2.6): those on it, and the guardians who see
 * their schedule (children without a login), once per assignment.
 */
export function dutyRemindersTask(deps: NotificationTaskDependencies): Task {
  return async () => {
    const at = deps.now?.() ?? new Date();
    const until = new Date(at.getTime() + 24 * HOUR_MS);
    for (const clubId of await clubIds(deps.db)) {
      await deps.db.withSystem("notifications:duty_reminders", { clubId }, async (tx) => {
        // By the club's shift index (club, start).
        const { rows } = await tx.execute<{
          assignment_id: string;
          person_id: string;
          shift_id: string;
          title: string;
          starts_at: Date;
          time_zone: string;
        }>(sql`
          SELECT a.id AS assignment_id, a.person_id, t.id AS shift_id, t.title, t.starts_at,
            c.time_zone
          FROM public.tasks t
          JOIN public.task_assignments a ON a.task_id = t.id AND a.status = 'planned'
            AND NOT a.bought_out
          JOIN public.clubs c ON c.id = t.club_id
          WHERE t.club_id = ${clubId}::uuid AND t.kind = 'duty_shift'
            AND t.starts_at > ${at.toISOString()}::timestamptz
            AND t.starts_at <= ${until.toISOString()}::timestamptz
          LIMIT 2000`);
        for (const row of rows) {
          const recipients = await withGuardians(tx, [row.person_id], RIGHTS.schedule);
          await createNotices(
            tx,
            [...recipients].map(([recipient, about]) => ({
              recipientPersonId: recipient,
              clubId,
              type: "duty.reminder" as const,
              subjectType: "duty_shift",
              subjectId: row.shift_id,
              about,
              params: {
                title: row.title,
                startsAt: new Date(row.starts_at).toISOString(),
                timeZone: row.time_zone,
              },
              dedupeKey: `duty:${row.assignment_id}:reminder`,
            })),
            { channels: deps.channels, now: at },
          );
        }
      });
    }
  };
}

/** What retention deletes (each on its own index: created_at, created_at, account/last seen, expires_at). */
export function retentionQueries(at: Date) {
  const before = (days: number) => new Date(at.getTime() - days * DAY_MS).toISOString();
  return {
    deliveries: sql`
        DELETE FROM public.notification_deliveries WHERE created_at < ${before(30)}::timestamptz`,
    notices: sql`
        DELETE FROM public.notifications WHERE created_at < ${before(90)}::timestamptz`,
    devices: sql`
        DELETE FROM public.push_devices
        WHERE last_seen_at < ${before(90)}::timestamptz OR disabled_at < ${before(7)}::timestamptz`,
    // Revoked app sessions (ADR 0028) whose refresh tokens have ended.
    revokedSessions: sql`
        DELETE FROM public.revoked_app_sessions WHERE expires_at <= ${at.toISOString()}::timestamptz`,
  };
}

/** Retention (decision 9): notices 90 days, deliveries 30 days, devices 90 days after last seen; revoked app sessions at their expiry. */
export function notificationsRetentionTask(db: Database, now?: () => Date): Task {
  return async (_payload, helpers) => {
    const at = now?.() ?? new Date();
    const result = await db.withSystem("notifications:retention", {}, async (tx) => {
      const queries = retentionQueries(at);
      const deliveries = await tx.execute(queries.deliveries);
      const notices = await tx.execute(queries.notices);
      const devices = await tx.execute(queries.devices);
      const revokedSessions = await tx.execute(queries.revokedSessions);
      return {
        deliveries: deliveries.rowCount ?? 0,
        notices: notices.rowCount ?? 0,
        devices: devices.rowCount ?? 0,
        revokedSessions: revokedSessions.rowCount ?? 0,
      };
    });
    helpers.logger.info("notification retention", result);
  };
}

/**
 * `notifications:size_checks` (daily, P2.11, ADR 0058): in a club's check
 * months (its own or the country's), its active members under the age limit
 * whose clothing sizes were not confirmed in the last three months are asked
 * whether they are still right: the person from the club's child age with a
 * login, otherwise the guardians who act for them. Once per person and
 * half-year, whichever of their clubs asks first. Sizes never in the notice.
 */
export function sizeChecksTask(deps: NotificationTaskDependencies): Task {
  return async (_payload, helpers) => {
    const at = deps.now?.() ?? new Date();
    let asked = 0;
    for (const clubId of await clubIds(deps.db)) {
      asked += await deps.db.withSystem("notifications:size_checks", { clubId }, async (tx) => {
        const { rows: clubs } = await tx.execute<{
          country: string;
          time_zone: string;
          size_check_months: number[] | null;
          size_check_child_age: number | null;
        }>(sql`
          SELECT country, time_zone, size_check_months, size_check_child_age
          FROM public.clubs WHERE id = ${clubId}::uuid`);
        const club = clubs[0];
        if (!club) return 0;
        const pack = isSupportedCountry(club.country) ? getCountryPack(club.country) : null;
        const months = club.size_check_months ?? [...(pack?.sizeCheck.months ?? [2, 8])];
        const untilAge = pack?.sizeCheck.untilAge ?? SIZE_CHECK_UNTIL_AGE;
        const childAge = club.size_check_child_age ?? pack?.ageRules.consentAge ?? 13;
        const today = new Intl.DateTimeFormat("sv-SE", {
          timeZone: club.time_zone,
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(at);
        const month = Number(today.slice(5, 7));
        if (!months.includes(month)) return 0;
        const half = month <= 6 ? 1 : 2;
        // Active members under the limit, by the club's membership index; the
        // sizes by person (unique). Born after today minus untilAge years.
        const { rows } = await tx.execute<{
          person_id: string;
          birth_date: string;
          has_account: boolean;
        }>(sql`
          SELECT m.person_id, p.birth_date::text AS birth_date,
            EXISTS (SELECT 1 FROM public.accounts a WHERE a.person_id = m.person_id) AS has_account
          FROM public.club_memberships m
          JOIN public.people p ON p.id = m.person_id
          LEFT JOIN public.person_clothing_sizes s ON s.person_id = m.person_id
          WHERE m.club_id = ${clubId}::uuid AND m.valid_to IS NULL AND m.status = 'active'
            AND p.birth_date > (${today}::date - make_interval(years => ${untilAge}))
            AND (s.confirmed_at IS NULL
              OR s.confirmed_at < ${new Date(at.getTime() - SIZE_CHECK_FRESH_DAYS * DAY_MS).toISOString()}::timestamptz)
          ORDER BY m.person_id
          LIMIT 5000`);
        let n = 0;
        for (const row of rows) {
          const self = row.has_account && yearsOld(row.birth_date, today) >= childAge;
          const recipients = self
            ? new Map([[row.person_id, [] as string[]]])
            : new Map(
                [...(await withGuardians(tx, [row.person_id], ["act_on_behalf"]))].filter(
                  ([recipient]) => recipient !== row.person_id,
                ),
              );
          if (recipients.size === 0) continue;
          await createNotices(
            tx,
            [...recipients].map(([recipient, about]) => ({
              recipientPersonId: recipient,
              clubId,
              type: "sizes.check" as const,
              subjectType: "sizes",
              subjectId: row.person_id,
              about,
              params: {},
              dedupeKey: `sizes.check:${row.person_id}:${today.slice(0, 4)}-${half}`,
            })),
            { channels: deps.channels, now: at },
          );
          n++;
        }
        return n;
      });
    }
    if (asked > 0) helpers.logger.info("size checks", { asked });
  };
}
