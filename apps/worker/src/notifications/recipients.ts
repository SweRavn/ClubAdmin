// SPDX-License-Identifier: AGPL-3.0-only
// Who hears about what (P1.7): the facts of an activity or event as the
// notices need them, the people they concern, and those notified for them.
// One statement per question, never one per person (no N+1). Reads in the
// worker's system context; club-owned rows after setting the club.

import { sql, type Tx } from "@laganda/db";
import type { GuardianshipRight } from "@laganda/shared";

import { activityGroupHolders, clubHolders } from "../holders.ts";
import { uuidArray } from "./fanout.ts";

/** Club-owned rows are read in the club (tenant row-level security). */
export const useClub = (tx: Tx, clubId: string) =>
  tx.execute(sql`SELECT set_config('app.club_id', ${clubId}, true)`);

/** Rights a linked person needs per kind of notice (decision 4); full guardians hold them all. */
export const RIGHTS = {
  schedule: ["receive_messages", "view_schedule"],
  answer: ["receive_messages", "sign_up"],
  events: ["receive_messages", "sign_up"],
  messages: ["receive_messages"],
} as const satisfies Record<string, readonly GuardianshipRight[]>;

/**
 * The people themselves and their guardians holding `rights`: recipient →
 * the wards it is about (empty for the person themselves). Recipients
 * without an account are dropped later (createNotices).
 */
export async function withGuardians(
  tx: Tx,
  personIds: readonly string[],
  rights: readonly GuardianshipRight[],
): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  if (personIds.length === 0) return result;
  for (const id of personIds) result.set(id, []);
  const { rows } = await tx.execute<{ guardian_person_id: string; ward_person_id: string }>(sql`
    SELECT g.guardian_person_id, g.ward_person_id FROM public.guardianships g
    WHERE g.ward_person_id = ANY (${uuidArray(personIds)}::uuid[])
      AND g.status = 'active' AND g.valid_to IS NULL
      AND g.rights @> ${`{${rights.join(",")}}`}::text[]`);
  for (const r of rows) {
    result.set(r.guardian_person_id, [
      ...(result.get(r.guardian_person_id) ?? []),
      r.ward_person_id,
    ]);
  }
  return result;
}

export interface ActivityFacts {
  id: string;
  clubId: string;
  seriesId: string | null;
  title: string;
  status: string;
  startsAt: Date;
  sequence: number;
  responseMode: string;
  respondBy: Date | null;
  place: string | null;
  group: string | null;
  timeZone: string;
}

export async function activityFacts(
  tx: Tx,
  clubId: string,
  activityId: string,
): Promise<ActivityFacts | null> {
  await useClub(tx, clubId);
  const { rows } = await tx.execute<{
    id: string;
    club_id: string;
    series_id: string | null;
    title: string;
    status: string;
    starts_at: string;
    sequence: number;
    response_mode: string;
    respond_by: string | null;
    place: string | null;
    group_name: string | null;
    time_zone: string;
  }>(sql`
    SELECT a.id, a.club_id, a.series_id, a.title, a.status, a.starts_at, a.sequence,
      a.response_mode, a.respond_by, coalesce(l.name, a.location_text) AS place, c.time_zone,
      (SELECT g.name FROM public.activity_groups ag JOIN public.groups g ON g.id = ag.group_id
       WHERE ag.activity_id = a.id ORDER BY g.name LIMIT 1) AS group_name
    FROM public.activities a
    JOIN public.clubs c ON c.id = a.club_id
    LEFT JOIN public.locations l ON l.club_id = a.club_id AND l.id = a.location_id
    WHERE a.id = ${activityId}`);
  const r = rows[0];
  if (!r) return null;
  return {
    id: r.id,
    clubId: r.club_id,
    seriesId: r.series_id,
    title: r.title,
    status: r.status,
    startsAt: new Date(r.starts_at),
    sequence: r.sequence,
    responseMode: r.response_mode,
    respondBy: r.respond_by ? new Date(r.respond_by) : null,
    place: r.place,
    group: r.group_name,
    timeZone: r.time_zone,
  };
}

/** Params of a notice about an activity (no names). */
export const activityParams = (a: ActivityFacts) => ({
  title: a.title,
  startsAt: a.startsAt.toISOString(),
  timeZone: a.timeZone,
  group: a.group,
  place: a.place,
  ...(a.respondBy ? { deadline: a.respondBy.toISOString() } : {}),
});

/** The roster's participants (ADR 0035/0036): members on its start, with a call-up those called up. */
export async function participants(tx: Tx, activityId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    SELECT DISTINCT gm.person_id FROM public.activities a
    JOIN public.activity_groups ag ON ag.activity_id = a.id
    JOIN public.group_memberships gm ON gm.club_id = ag.club_id AND gm.group_id = ag.group_id
      AND gm.participates AND gm.valid_from <= a.starts_at
      AND (gm.valid_to IS NULL OR gm.valid_to > a.starts_at)
    WHERE a.id = ${activityId}
      AND (NOT a.invitees_only OR EXISTS (
        SELECT 1 FROM public.activity_invitees i
        WHERE i.activity_id = a.id AND i.person_id = gm.person_id))
    UNION
    -- Called up from outside its groups (P2.10).
    SELECT i.person_id FROM public.activities a
    JOIN public.activity_invitees i ON i.activity_id = a.id
    WHERE a.id = ${activityId} AND a.invitees_only AND i.guest`);
  return rows.map((r) => r.person_id);
}

/**
 * Everyone asked to answer (P2.7b): the roster's participants (with a call-up
 * those called up) and its leaders, who answer too.
 */
export async function answerers(tx: Tx, activityId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    SELECT DISTINCT gm.person_id FROM public.activities a
    JOIN public.activity_groups ag ON ag.activity_id = a.id
    JOIN public.group_memberships gm ON gm.club_id = ag.club_id AND gm.group_id = ag.group_id
      AND gm.valid_from <= a.starts_at
      AND (gm.valid_to IS NULL OR gm.valid_to > a.starts_at)
    WHERE a.id = ${activityId}
      AND (NOT gm.participates OR NOT a.invitees_only OR EXISTS (
        SELECT 1 FROM public.activity_invitees i
        WHERE i.activity_id = a.id AND i.person_id = gm.person_id))
    UNION
    SELECT i.person_id FROM public.activities a
    JOIN public.activity_invitees i ON i.activity_id = a.id
    WHERE a.id = ${activityId} AND a.invitees_only AND i.guest`);
  return rows.map((r) => r.person_id);
}

/**
 * Those who see an activity's answers (`activity.responses.read`, P1.15):
 * club-wide planners (`group.activities.manage` through a club role: club
 * managers), owners of its groups or their ancestors, and those holding
 * `group.activities.manage` or `activity.responses.read` in one of its
 * groups (coaches, team managers, other leaders).
 */
export async function leaders(tx: Tx, clubId: string, activityId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    WITH RECURSIVE g AS (
      SELECT ag.group_id AS id FROM public.activity_groups ag WHERE ag.activity_id = ${activityId}
      UNION
      SELECT p.parent_group_id FROM public.groups p JOIN g ON p.id = g.id
      WHERE p.parent_group_id IS NOT NULL
    )
    ${clubHolders(clubId, "group.activities.manage")}
    UNION
    SELECT o.person_id FROM public.group_owners o JOIN g ON o.group_id = g.id
    WHERE o.valid_to IS NULL
    UNION
    ${activityGroupHolders(activityId, ["group.activities.manage", "activity.responses.read"])}`);
  return rows.map((r) => r.person_id);
}

/** Those taking part in groups now (`group.participate`). */
export async function groupMembers(tx: Tx, groupIds: readonly string[]): Promise<string[]> {
  if (groupIds.length === 0) return [];
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    SELECT DISTINCT person_id FROM public.group_memberships
    WHERE group_id = ANY (${uuidArray(groupIds)}::uuid[]) AND participates AND valid_to IS NULL`);
  return rows.map((r) => r.person_id);
}

export interface EventFacts {
  id: string;
  clubId: string;
  title: string;
  status: string;
  audience: string;
  /** Sent to some of its groups' players only (P2.7e). */
  inviteesOnly: boolean;
  startsAt: Date;
  closesAt: Date;
  timeZone: string;
}

export async function eventFacts(
  tx: Tx,
  clubId: string,
  eventId: string,
): Promise<EventFacts | null> {
  await useClub(tx, clubId);
  const { rows } = await tx.execute<{
    id: string;
    club_id: string;
    title: string;
    status: string;
    audience: string;
    invitees_only: boolean;
    starts_at: string;
    registration_closes_at: string;
    time_zone: string;
  }>(sql`
    SELECT e.id, e.club_id, e.title, e.status, e.audience, e.invitees_only, e.starts_at,
      e.registration_closes_at, c.time_zone
    FROM public.events e JOIN public.clubs c ON c.id = e.club_id WHERE e.id = ${eventId}`);
  const r = rows[0];
  if (!r) return null;
  return {
    id: r.id,
    clubId: r.club_id,
    title: r.title,
    status: r.status,
    audience: r.audience,
    inviteesOnly: r.invitees_only,
    startsAt: new Date(r.starts_at),
    closesAt: new Date(r.registration_closes_at),
    timeZone: r.time_zone,
  };
}

export const eventParams = (e: EventFacts) => ({
  title: e.title,
  startsAt: e.startsAt.toISOString(),
  timeZone: e.timeZone,
  deadline: e.closesAt.toISOString(),
});

/**
 * The audience of an event: its groups' members, the club's active members,
 * or the people it was sent to (P2.7e).
 */
export async function eventAudience(tx: Tx, event: EventFacts): Promise<string[]> {
  if (event.inviteesOnly) {
    const { rows } = await tx.execute<{ person_id: string }>(sql`
      SELECT person_id FROM public.event_invitees WHERE event_id = ${event.id}`);
    return rows.map((r) => r.person_id);
  }
  if (event.audience === "club") {
    const { rows } = await tx.execute<{ person_id: string }>(sql`
      SELECT DISTINCT person_id FROM public.club_memberships
      WHERE club_id = ${event.clubId} AND status = 'active' AND valid_to IS NULL`);
    return rows.map((r) => r.person_id);
  }
  const { rows } = await tx.execute<{ group_id: string }>(sql`
    SELECT group_id FROM public.event_groups WHERE event_id = ${event.id}`);
  return groupMembers(
    tx,
    rows.map((r) => r.group_id),
  );
}

/** People with an open registration (confirmed, waitlisted, offered). */
export async function registrants(tx: Tx, eventId: string): Promise<string[]> {
  const { rows } = await tx.execute<{ person_id: string }>(sql`
    SELECT person_id FROM public.event_registrations
    WHERE event_id = ${eventId} AND status IN ('confirmed', 'waitlisted', 'offered')`);
  return rows.map((r) => r.person_id);
}

/** A duty shift's title, start and the club's time zone (P2.6), for its notices. */
export async function dutyShiftFacts(
  tx: Tx,
  shiftId: string,
): Promise<{ title: string; startsAt: string; timeZone: string } | null> {
  const { rows } = await tx.execute<{ title: string; starts_at: Date; time_zone: string }>(sql`
    SELECT t.title, t.starts_at, c.time_zone FROM public.tasks t
    JOIN public.clubs c ON c.id = t.club_id
    WHERE t.id = ${shiftId}::uuid AND t.kind = 'duty_shift'`);
  const r = rows[0];
  return r
    ? { title: r.title, startsAt: new Date(r.starts_at).toISOString(), timeZone: r.time_zone }
    : null;
}

/**
 * A booking request (P3.15) for its notices: the place, the first time (of
 * the bookings the notice is about, else of the request) and who is told.
 * No name, no note.
 */
export async function bookingRequestFacts(
  tx: Tx,
  requestId: string,
  bookingIds: readonly string[] | null = null,
): Promise<{
  status: string;
  confirmed: number;
  renter: string | null;
  requestedBy: string | null;
  params: { place: string; startsAt: string; timeZone: string; total: number };
} | null> {
  const { rows } = await tx.execute<{
    status: string;
    place: string;
    starts_at: Date;
    time_zone: string;
    total: number;
    confirmed: number;
    renter_person_id: string | null;
    requested_by_person_id: string | null;
  }>(sql`
    SELECT r.status, l.name || ' · ' || s.name AS place, c.time_zone, r.renter_person_id,
      r.requested_by_person_id, n.total, n.confirmed, coalesce(n.first, r.first_starts_at) AS starts_at
    FROM public.booking_requests r
    JOIN public.clubs c ON c.id = r.club_id
    JOIN public.booking_places p ON p.id = r.place_id
    JOIN public.locations l ON l.id = p.location_id
    JOIN public.booking_spaces s ON s.id = r.space_id
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS total, (count(*) FILTER (WHERE b.status = 'confirmed'))::int AS confirmed,
        min(b.starts_at) FILTER (WHERE b.id = ANY (${`{${(bookingIds ?? []).join(",")}}`}::uuid[])) AS first
      FROM public.bookings b WHERE b.request_id = r.id) n
    WHERE r.id = ${requestId}::uuid`);
  const r = rows[0];
  return r
    ? {
        status: r.status,
        confirmed: r.confirmed,
        renter: r.renter_person_id,
        requestedBy: r.requested_by_person_id,
        params: {
          place: r.place,
          startsAt: new Date(r.starts_at).toISOString(),
          timeZone: r.time_zone,
          total: r.total,
        },
      }
    : null;
}
