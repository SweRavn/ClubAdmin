// SPDX-License-Identifier: AGPL-3.0-only
// Facility booking's queries (P3.15 part A, ADR 0079). The module owns the
// booking_* tables and bookings; it reads (never writes) the names of
// places, groups and the club's time zone. People by ID only.
import { type SQL, sql, type Tx } from "@laganda/db";
import {
  type BookingHours,
  type BookingPurpose,
  type BookingRenterKind,
  type BookingRequestStatus,
  type BookingSpace,
  type BookingStatus,
  type BookingTakenBy,
} from "@laganda/shared";

const array = (values: readonly (string | number)[]) => `{${values.join(",")}}`;
const times = (values: readonly Date[]) => array(values.map((d) => `"${d.toISOString()}"`));

// --- Places --------------------------------------------------------------------

export interface PlaceSettings {
  active: boolean;
  unitCount: number;
  slotMinutes: number;
  maxDaysAhead: number;
  minHoursBefore: number;
  bufferMinutes: number;
  freeCancelDays: number;
  directFor: string;
  directWeekdays: number[];
  membersMayRent: boolean;
}

export interface PlaceRow extends PlaceSettings {
  id: string;
  locationId: string;
  name: string;
  /** Turned on, and its location is in use. */
  open: boolean;
  timeZone: string;
  country: string;
  /** Those that can be booked, in order. */
  spaces: BookingSpace[];
  hours: BookingHours;
}

type PlaceDb = {
  id: string;
  location_id: string;
  name: string;
  active: boolean;
  archived: boolean;
  time_zone: string;
  country: string;
  unit_count: number;
  slot_minutes: number;
  max_days_ahead: number;
  min_hours_before: number;
  buffer_minutes: number;
  free_cancel_days: number;
  direct_for: string;
  direct_weekdays: number[];
  members_may_rent: boolean;
  spaces: BookingSpace[];
  weekly: BookingHours["weekly"];
  dates: BookingHours["dates"];
};

const toPlace = (r: PlaceDb): PlaceRow => ({
  id: r.id,
  locationId: r.location_id,
  name: r.name,
  active: r.active,
  open: r.active && !r.archived,
  timeZone: r.time_zone,
  country: r.country,
  unitCount: r.unit_count,
  slotMinutes: r.slot_minutes,
  maxDaysAhead: r.max_days_ahead,
  minHoursBefore: r.min_hours_before,
  bufferMinutes: r.buffer_minutes,
  freeCancelDays: r.free_cancel_days,
  directFor: r.direct_for,
  directWeekdays: r.direct_weekdays,
  membersMayRent: r.members_may_rent,
  spaces: r.spaces,
  hours: { weekly: r.weekly, dates: r.dates },
});

/** Places with their spaces and hours, one statement. */
export async function places(tx: Tx, clubId: string, where: SQL): Promise<PlaceRow[]> {
  const { rows } = await tx.execute<PlaceDb>(sql`
    SELECT p.id, p.location_id, l.name, p.active, l.archived_at IS NOT NULL AS archived,
      c.time_zone, c.country, p.unit_count, p.slot_minutes, p.max_days_ahead, p.min_hours_before,
      p.buffer_minutes, p.free_cancel_days, p.direct_for, to_jsonb(p.direct_weekdays) AS direct_weekdays,
      p.members_may_rent,
      coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'units', s.units)
          ORDER BY s.sort_order, s.id)
        FROM public.booking_spaces s WHERE s.place_id = p.id AND s.archived_at IS NULL), '[]') AS spaces,
      coalesce((SELECT jsonb_agg(jsonb_build_object('weekday', h.weekday,
          'opens', left(h.opens::text, 5), 'closes', left(h.closes::text, 5)) ORDER BY h.weekday)
        FROM public.booking_hours h WHERE h.place_id = p.id AND h.weekday IS NOT NULL
          AND h.opens IS NOT NULL), '[]') AS weekly,
      coalesce((SELECT jsonb_agg(jsonb_build_object('date', h.on_date,
          'opens', left(h.opens::text, 5), 'closes', left(h.closes::text, 5)) ORDER BY h.on_date)
        FROM public.booking_hours h WHERE h.place_id = p.id AND h.on_date IS NOT NULL), '[]') AS dates
    FROM public.booking_places p
    JOIN public.locations l ON l.id = p.location_id
    JOIN public.clubs c ON c.id = p.club_id
    WHERE p.club_id = ${clubId} AND ${where}
    ORDER BY lower(l.name), p.id LIMIT 200`);
  return rows.map(toPlace);
}

export const openPlaces = (tx: Tx, clubId: string) =>
  places(tx, clubId, sql`p.active AND l.archived_at IS NULL`);
export const placeById = async (tx: Tx, clubId: string, id: string) =>
  (await places(tx, clubId, sql`p.id = ${id}`))[0] ?? null;
export const placeOfLocation = async (tx: Tx, clubId: string, locationId: string) =>
  (await places(tx, clubId, sql`p.location_id = ${locationId}`))[0] ?? null;
export const placeOfSpace = async (tx: Tx, clubId: string, spaceId: string) =>
  (
    await places(
      tx,
      clubId,
      sql`p.id = (SELECT s.place_id FROM public.booking_spaces s
        WHERE s.id = ${spaceId} AND s.archived_at IS NULL)`,
    )
  )[0] ?? null;

/**
 * One writer of a place's bookings at a time: whoever comes second waits and
 * then sees what the first booked. The exclusion constraint holds without it.
 */
export async function lockPlace(
  tx: Tx,
  clubId: string,
  by: { id: string } | { spaceId: string },
): Promise<void> {
  await tx.execute(sql`
    SELECT id FROM public.booking_places WHERE club_id = ${clubId} AND id = ${
      "id" in by
        ? sql`${by.id}::uuid`
        : sql`(SELECT place_id FROM public.booking_spaces WHERE id = ${by.spaceId}::uuid)`
    } FOR NO KEY UPDATE`);
}

/** Whom the caller plans activities for: every group, or these and those under the owned ones. */
export type BookableGroups = "all" | { groupIds: readonly string[]; ownedIds: readonly string[] };

/** The groups in use the caller books for, by name (names only). */
export async function bookableGroups(
  tx: Tx,
  clubId: string,
  which: BookableGroups,
): Promise<{ id: string; name: string }[]> {
  if (which !== "all" && which.groupIds.length + which.ownedIds.length === 0) return [];
  const { rows } = await tx.execute<{ id: string; name: string }>(sql`
    SELECT g.id, g.name FROM public.groups g
    WHERE g.club_id = ${clubId} AND g.archived_at IS NULL AND ${
      which === "all"
        ? sql`true`
        : sql`(g.id = ANY (${array([...which.groupIds, ...which.ownedIds])}::uuid[])
            OR EXISTS (SELECT 1 FROM public.group_ancestors a WHERE a.group_id = g.id
              AND a.ancestor_id = ANY (${array(which.ownedIds)}::uuid[])))`
    }
    ORDER BY lower(g.name), g.id LIMIT 200`);
  return rows;
}

/** Whether a group is the club's and not archived. */
export async function groupInUse(tx: Tx, clubId: string, id: string): Promise<boolean> {
  const { rows } = await tx.execute(sql`
    SELECT 1 FROM public.groups WHERE id = ${id} AND club_id = ${clubId} AND archived_at IS NULL`);
  return rows.length > 0;
}

export async function insertPlace(
  tx: Tx,
  clubId: string,
  id: string,
  locationId: string,
  s: PlaceSettings,
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.booking_places (id, club_id, location_id, active, unit_count, slot_minutes,
      max_days_ahead, min_hours_before, buffer_minutes, free_cancel_days, direct_for,
      direct_weekdays, members_may_rent)
    VALUES (${id}, ${clubId}, ${locationId}, ${s.active}, ${s.unitCount}, ${s.slotMinutes},
      ${s.maxDaysAhead}, ${s.minHoursBefore}, ${s.bufferMinutes}, ${s.freeCancelDays},
      ${s.directFor}, ${array(s.directWeekdays)}::smallint[], ${s.membersMayRent})`);
}

export async function updatePlace(tx: Tx, id: string, s: PlaceSettings): Promise<void> {
  await tx.execute(sql`
    UPDATE public.booking_places SET active = ${s.active}, unit_count = ${s.unitCount},
      slot_minutes = ${s.slotMinutes}, max_days_ahead = ${s.maxDaysAhead},
      min_hours_before = ${s.minHoursBefore}, buffer_minutes = ${s.bufferMinutes},
      free_cancel_days = ${s.freeCancelDays}, direct_for = ${s.directFor},
      direct_weekdays = ${array(s.directWeekdays)}::smallint[],
      members_may_rent = ${s.membersMayRent}
    WHERE id = ${id}`);
}

export async function archiveSpaces(tx: Tx, ids: readonly string[]): Promise<void> {
  await tx.execute(sql`
    UPDATE public.booking_spaces SET archived_at = now() WHERE id = ANY (${array(ids)}::uuid[])`);
}

export interface SpaceWrite {
  id: string;
  name: string;
  units: number[];
  sortOrder: number;
}

export async function insertSpaces(
  tx: Tx,
  clubId: string,
  placeId: string,
  spaces: readonly SpaceWrite[],
): Promise<void> {
  if (spaces.length === 0) return;
  await tx.execute(sql`
    INSERT INTO public.booking_spaces (id, club_id, place_id, name, units, sort_order)
    SELECT x.id, ${clubId}, ${placeId}, x.name, ARRAY(SELECT jsonb_array_elements_text(x.units)::smallint),
      x."sortOrder"
    FROM jsonb_to_recordset(${JSON.stringify(spaces)}::jsonb)
      AS x(id uuid, name text, units jsonb, "sortOrder" integer)`);
}

/** Changes the spaces that differ. */
export async function updateSpaces(tx: Tx, spaces: readonly SpaceWrite[]): Promise<void> {
  if (spaces.length === 0) return;
  await tx.execute(sql`
    UPDATE public.booking_spaces s SET name = x.name, sort_order = x."sortOrder",
      units = ARRAY(SELECT jsonb_array_elements_text(x.units)::smallint)
    FROM jsonb_to_recordset(${JSON.stringify(spaces)}::jsonb)
      AS x(id uuid, name text, units jsonb, "sortOrder" integer)
    WHERE s.id = x.id AND (s.name, s.sort_order, to_jsonb(s.units)) IS DISTINCT FROM
      (x.name, x."sortOrder", x.units)`);
}

/** The opening hours as given; rows that are the same are left alone. */
export async function replaceHours(
  tx: Tx,
  clubId: string,
  placeId: string,
  hours: BookingHours,
): Promise<void> {
  const rows = JSON.stringify([
    ...hours.weekly.map((h) => ({ ...h, date: null })),
    ...hours.dates.map((h) => ({ ...h, weekday: null })),
  ]);
  const wanted = sql`jsonb_to_recordset(${rows}::jsonb) AS x(weekday smallint, date date, opens time, closes time)`;
  const same = sql`h.weekday IS NOT DISTINCT FROM x.weekday AND h.on_date IS NOT DISTINCT FROM x.date
    AND h.opens IS NOT DISTINCT FROM x.opens AND h.closes IS NOT DISTINCT FROM x.closes`;
  await tx.execute(sql`
    DELETE FROM public.booking_hours h WHERE h.place_id = ${placeId}
      AND NOT EXISTS (SELECT 1 FROM ${wanted} WHERE ${same})`);
  await tx.execute(sql`
    INSERT INTO public.booking_hours (club_id, place_id, weekday, on_date, opens, closes)
    SELECT ${clubId}, ${placeId}, x.weekday, x.date, x.opens, x.closes FROM ${wanted}
    WHERE NOT EXISTS (SELECT 1 FROM public.booking_hours h WHERE h.place_id = ${placeId} AND ${same})`);
}

/** Coming times booked or asked for per space of a place, counted to 100 each. */
export async function upcomingBySpace(
  tx: Tx,
  placeId: string,
  now: Date,
): Promise<Map<string, number>> {
  const { rows } = await tx.execute<{ id: string; n: number }>(sql`
    SELECT s.id, (SELECT count(*)::int FROM (
        SELECT 1 FROM public.bookings b WHERE b.space_id = s.id AND b.starts_at > ${now.toISOString()}::timestamptz
          AND b.status IN ('requested', 'confirmed') LIMIT 100) x) AS n
    FROM public.booking_spaces s WHERE s.place_id = ${placeId} AND s.archived_at IS NULL`);
  return new Map(rows.map((r) => [r.id, r.n]));
}

/** Those of the activities that have a booking or have asked for one. */
export async function bookedActivities(tx: Tx, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const { rows } = await tx.execute<{ activity_id: string }>(sql`
    SELECT activity_id FROM public.bookings
    WHERE activity_id = ANY (${array(ids)}::uuid[]) AND status IN ('requested', 'confirmed')`);
  return new Set(rows.map((r) => r.activity_id));
}

/** Requests of the club that wait, counted to 100. */
export async function waitingCount(tx: Tx, clubId: string): Promise<number> {
  const { rows } = await tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM (SELECT 1 FROM public.booking_requests
      WHERE club_id = ${clubId} AND status = 'requested' LIMIT 100) x`);
  return rows[0]!.n;
}

// --- The calendar --------------------------------------------------------------

export interface CalendarRow {
  id: string;
  requestId: string;
  activityId: string | null;
  space: BookingSpace;
  startsAt: Date;
  endsAt: Date;
  status: BookingStatus;
  purpose: BookingPurpose;
  takenBy: BookingTakenBy;
  requestedByPersonId: string | null;
  renterPersonId: string | null;
}

type TakenByDb = {
  renter_kind: BookingRenterKind;
  group_id: string | null;
  group_name: string | null;
};
const takenBy = (r: TakenByDb): BookingTakenBy => ({
  kind: r.renter_kind,
  groupId: r.group_id,
  groupName: r.group_name,
});

/** A place's bookings in a range, by bookings_place_idx (a booking lasts at most a week). */
export async function calendar(
  tx: Tx,
  placeId: string,
  range: { from: Date; to: Date },
): Promise<CalendarRow[]> {
  const { rows } = await tx.execute<
    TakenByDb & {
      id: string;
      request_id: string;
      activity_id: string | null;
      space: BookingSpace;
      starts_at: string;
      ends_at: string;
      status: BookingStatus;
      purpose: BookingPurpose;
      requested_by_person_id: string | null;
      renter_person_id: string | null;
    }
  >(sql`
    SELECT b.id, b.request_id, b.activity_id, b.starts_at, b.ends_at, b.status,
      jsonb_build_object('id', s.id, 'name', s.name, 'units', s.units) AS space,
      r.purpose, r.renter_kind, r.group_id, g.name AS group_name, r.requested_by_person_id,
      r.renter_person_id
    FROM public.bookings b
    JOIN public.booking_requests r ON r.id = b.request_id
    JOIN public.booking_spaces s ON s.id = b.space_id
    LEFT JOIN public.groups g ON g.id = r.group_id
    WHERE b.place_id = ${placeId} AND b.status IN ('requested', 'confirmed')
      AND b.starts_at < ${range.to.toISOString()}::timestamptz
      AND b.starts_at > ${range.from.toISOString()}::timestamptz - interval '7 days'
      AND b.ends_at > ${range.from.toISOString()}::timestamptz
    ORDER BY b.starts_at, s.sort_order, b.id`);
  return rows.map((r) => ({
    id: r.id,
    requestId: r.request_id,
    activityId: r.activity_id,
    space: r.space,
    startsAt: new Date(r.starts_at),
    endsAt: new Date(r.ends_at),
    status: r.status,
    purpose: r.purpose,
    takenBy: takenBy(r),
    requestedByPersonId: r.requested_by_person_id,
    renterPersonId: r.renter_person_id,
  }));
}

// --- Free and taken ---------------------------------------------------------------

export interface CollisionRow {
  /** The index of the time that is taken. */
  index: number;
  startsAt: Date;
  endsAt: Date;
  spaceName: string;
  takenBy: BookingTakenBy;
}

/** At most this many bookings are named per time that is taken. */
const COLLISIONS_SHOWN = 10;
/** A booking is at most a week (bookings_times), and its buffer a few hours on each side. */
const OCCUPANCY_DAYS = 8;
const latestEnd = (end: Date) => new Date(end.getTime() + OCCUPANCY_DAYS * 86_400_000);

/**
 * What is booked at each of the times on any of the units: per time and unit
 * the bookings that end from its start to the longest one can after its end
 * (OCCUPANCY_DAYS), by index. The cost follows the times asked for, not the
 * place's bookings.
 */
export async function collisions(
  tx: Tx,
  placeId: string,
  units: readonly number[],
  wanted: readonly { startsAt: Date; endsAt: Date }[],
): Promise<CollisionRow[]> {
  if (wanted.length === 0) return [];
  const { rows } = await tx.execute<
    TakenByDb & { n: number; starts_at: string; ends_at: string; space_name: string }
  >(sql`
    SELECT t.n::int AS n, b.starts_at, b.ends_at, s.name AS space_name, r.renter_kind, r.group_id,
      g.name AS group_name
    FROM unnest(${times(wanted.map((w) => w.startsAt))}::timestamptz[],
        ${times(wanted.map((w) => w.endsAt))}::timestamptz[],
        ${times(wanted.map((w) => latestEnd(w.endsAt)))}::timestamptz[]) WITH ORDINALITY AS t(s, e, latest, n)
    CROSS JOIN LATERAL (
      SELECT DISTINCT taken.booking_id FROM unnest(${array(units)}::smallint[]) AS u(unit)
      CROSS JOIN LATERAL (
        -- In the index's order, with every bound a plain column: arithmetic
        -- here would not be an index condition under row-level security.
        SELECT o.booking_id FROM public.booking_occupancies o
        WHERE o.place_id = ${placeId} AND o.unit = u.unit
          AND o.ends_at > t.s AND o.starts_at < t.e
          AND o.ends_at < t.latest
        ORDER BY o.ends_at LIMIT ${COLLISIONS_SHOWN}) taken
      LIMIT ${COLLISIONS_SHOWN}) o
    JOIN public.bookings b ON b.id = o.booking_id
    JOIN public.booking_requests r ON r.id = b.request_id
    JOIN public.booking_spaces s ON s.id = b.space_id
    LEFT JOIN public.groups g ON g.id = r.group_id
    ORDER BY t.n, b.starts_at, b.id`);
  return rows.map((r) => ({
    index: r.n - 1,
    startsAt: new Date(r.starts_at),
    endsAt: new Date(r.ends_at),
    spaceName: r.space_name,
    takenBy: takenBy(r),
  }));
}

/** Every unit that is taken during a day, buffers included. */
export async function busy(
  tx: Tx,
  placeId: string,
  unitCount: number,
  range: { from: Date; to: Date },
): Promise<{ unit: number; startsAt: Date; endsAt: Date }[]> {
  const { rows } = await tx.execute<{ unit: number; s: string; e: string }>(sql`
    SELECT unit, starts_at AS s, ends_at AS e FROM public.booking_occupancies
    WHERE place_id = ${placeId}
      AND unit = ANY (${array(Array.from({ length: unitCount }, (_, i) => i + 1))}::smallint[])
      AND ends_at > ${range.from.toISOString()}::timestamptz
      AND starts_at < ${range.to.toISOString()}::timestamptz
      AND ends_at < ${latestEnd(range.to).toISOString()}::timestamptz`);
  return rows.map((r) => ({ unit: r.unit, startsAt: new Date(r.s), endsAt: new Date(r.e) }));
}

/**
 * Books times: their units are taken. The exclusion constraint refuses one
 * that overlaps a confirmed booking (booking_occupancies_free).
 */
export async function confirm(
  tx: Tx,
  bookingIds: readonly string[],
  bufferMinutes: number,
): Promise<void> {
  const ids = array(bookingIds);
  await tx.execute(sql`
    UPDATE public.bookings SET status = 'confirmed' WHERE id = ANY (${ids}::uuid[])`);
  await tx.execute(sql`
    INSERT INTO public.booking_occupancies (club_id, booking_id, place_id, unit, during)
    SELECT b.club_id, b.id, b.place_id, u.unit,
      tstzrange(b.starts_at - make_interval(mins => ${bufferMinutes}),
        b.ends_at + make_interval(mins => ${bufferMinutes}))
    FROM public.bookings b JOIN public.booking_spaces s ON s.id = b.space_id
    CROSS JOIN LATERAL unnest(s.units) AS u(unit)
    WHERE b.id = ANY (${ids}::uuid[])`);
}

/** The times that were not booked when the request was decided. */
export async function declineRest(tx: Tx, requestId: string): Promise<void> {
  await tx.execute(sql`
    UPDATE public.bookings SET status = 'declined'
    WHERE request_id = ${requestId} AND status = 'requested'`);
}

export async function cancelBookings(
  tx: Tx,
  rows: readonly { id: string; late: boolean }[],
  by: string,
): Promise<void> {
  const ids = array(rows.map((r) => r.id));
  const late = array(rows.filter((r) => r.late).map((r) => r.id));
  await tx.execute(sql`
    UPDATE public.bookings SET status = 'cancelled', cancelled_at = now(),
      cancelled_by_person_id = ${by}, cancelled_late = id = ANY (${late}::uuid[])
    WHERE id = ANY (${ids}::uuid[])`);
  await tx.execute(sql`
    DELETE FROM public.booking_occupancies WHERE booking_id = ANY (${ids}::uuid[])`);
}

// --- Requests ---------------------------------------------------------------------

export interface RequestRow {
  id: string;
  clubId: string;
  timeZone: string;
  placeId: string;
  placeName: string;
  spaceId: string;
  spaceName: string;
  units: number[];
  takenBy: BookingTakenBy;
  renterPersonId: string | null;
  requestedByPersonId: string | null;
  purpose: BookingPurpose;
  note: string | null;
  reason: string | null;
  status: BookingRequestStatus;
  firstStartsAt: Date;
  lastEndsAt: Date;
  times: number;
  confirmed: number;
  createdAt: Date;
  decidedAt: Date | null;
}

type RequestDb = TakenByDb & {
  id: string;
  club_id: string;
  time_zone: string;
  place_id: string;
  place_name: string;
  space_id: string;
  space_name: string;
  units: number[];
  renter_person_id: string | null;
  requested_by_person_id: string | null;
  purpose: BookingPurpose;
  note: string | null;
  reason: string | null;
  status: BookingRequestStatus;
  first_starts_at: string;
  last_ends_at: string;
  times: number;
  confirmed: number;
  created_at: string;
  decided_at: string | null;
};

const toRequest = (r: RequestDb): RequestRow => ({
  id: r.id,
  clubId: r.club_id,
  timeZone: r.time_zone,
  placeId: r.place_id,
  placeName: r.place_name,
  spaceId: r.space_id,
  spaceName: r.space_name,
  units: r.units,
  takenBy: takenBy(r),
  renterPersonId: r.renter_person_id,
  requestedByPersonId: r.requested_by_person_id,
  purpose: r.purpose,
  note: r.note,
  reason: r.reason,
  status: r.status,
  firstStartsAt: new Date(r.first_starts_at),
  lastEndsAt: new Date(r.last_ends_at),
  times: r.times,
  confirmed: r.confirmed,
  createdAt: new Date(r.created_at),
  decidedAt: r.decided_at === null ? null : new Date(r.decided_at),
});

/** Requests, newest first (keyset by ID). */
export async function requests(
  tx: Tx,
  where: SQL,
  page: { cursor?: string | undefined; limit: number },
): Promise<RequestRow[]> {
  const { rows } = await tx.execute<RequestDb>(sql`
    SELECT r.id, r.club_id, c.time_zone, r.place_id, l.name AS place_name, r.space_id,
      s.name AS space_name, to_jsonb(s.units) AS units, r.renter_kind, r.group_id,
      g.name AS group_name, r.renter_person_id, r.requested_by_person_id, r.purpose, r.note,
      r.reason, r.status, r.first_starts_at, r.last_ends_at, n.times, n.confirmed, r.created_at,
      r.decided_at
    FROM (SELECT * FROM public.booking_requests r
      WHERE ${where} AND ${page.cursor ? sql`r.id < ${page.cursor}` : sql`true`}
      ORDER BY r.id DESC LIMIT ${page.limit}) r
    JOIN public.clubs c ON c.id = r.club_id
    JOIN public.booking_places p ON p.id = r.place_id
    JOIN public.locations l ON l.id = p.location_id
    JOIN public.booking_spaces s ON s.id = r.space_id
    LEFT JOIN public.groups g ON g.id = r.group_id
    CROSS JOIN LATERAL (
      SELECT count(*)::int AS times, (count(*) FILTER (WHERE b.status = 'confirmed'))::int AS confirmed
      FROM public.bookings b WHERE b.request_id = r.id) n
    ORDER BY r.id DESC`);
  return rows.map(toRequest);
}

export const requestById = async (tx: Tx, clubId: string, id: string) =>
  (await requests(tx, sql`r.id = ${id} AND r.club_id = ${clubId}`, { limit: 1 }))[0] ?? null;

export interface LockedRequest {
  id: string;
  placeId: string;
  spaceId: string;
  renterKind: BookingRenterKind;
  requestedByPersonId: string | null;
  status: BookingRequestStatus;
  firstStartsAt: Date;
}

/** The request by its ID, locked: one decision, cancellation or expiry at a time. */
export async function lockRequest(
  tx: Tx,
  clubId: string,
  id: string,
): Promise<LockedRequest | null> {
  const { rows } = await tx.execute<{
    id: string;
    place_id: string;
    space_id: string;
    renter_kind: BookingRenterKind;
    requested_by_person_id: string | null;
    status: BookingRequestStatus;
    first_starts_at: string;
  }>(sql`
    SELECT id, place_id, space_id, renter_kind, requested_by_person_id, status, first_starts_at
    FROM public.booking_requests WHERE id = ${id} AND club_id = ${clubId} FOR UPDATE`);
  const r = rows[0];
  return r
    ? {
        id: r.id,
        placeId: r.place_id,
        spaceId: r.space_id,
        renterKind: r.renter_kind,
        requestedByPersonId: r.requested_by_person_id,
        status: r.status,
        firstStartsAt: new Date(r.first_starts_at),
      }
    : null;
}

export interface BookingRow {
  id: string;
  startsAt: Date;
  endsAt: Date;
  status: BookingStatus;
}

export async function bookingsOf(tx: Tx, requestId: string): Promise<BookingRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    starts_at: string;
    ends_at: string;
    status: BookingStatus;
  }>(sql`
    SELECT id, starts_at, ends_at, status FROM public.bookings
    WHERE request_id = ${requestId} ORDER BY starts_at, id`);
  return rows.map((r) => ({
    id: r.id,
    startsAt: new Date(r.starts_at),
    endsAt: new Date(r.ends_at),
    status: r.status,
  }));
}

export interface NewRequest {
  id: string;
  clubId: string;
  placeId: string;
  spaceId: string;
  renterKind: BookingRenterKind;
  groupId: string | null;
  renterPersonId: string | null;
  seriesId: string | null;
  programmeId: string | null;
  purpose: BookingPurpose;
  note: string | null;
  requestedByPersonId: string | null;
  bookings: readonly { id: string; startsAt: Date; endsAt: Date; activityId: string | null }[];
}

/** A request and its times, all waiting; two statements however many times. */
export async function insertRequest(tx: Tx, r: NewRequest): Promise<void> {
  const starts = r.bookings.map((b) => b.startsAt.getTime());
  const ends = r.bookings.map((b) => b.endsAt.getTime());
  await tx.execute(sql`
    INSERT INTO public.booking_requests (id, club_id, place_id, space_id, renter_kind, group_id,
      renter_person_id, series_id, programme_id, purpose, note, first_starts_at, last_ends_at,
      requested_by_person_id)
    VALUES (${r.id}, ${r.clubId}, ${r.placeId}, ${r.spaceId}, ${r.renterKind}, ${r.groupId},
      ${r.renterPersonId}, ${r.seriesId}, ${r.programmeId}, ${r.purpose}, ${r.note},
      ${new Date(Math.min(...starts)).toISOString()}::timestamptz,
      ${new Date(Math.max(...ends)).toISOString()}::timestamptz, ${r.requestedByPersonId})`);
  await tx.execute(sql`
    INSERT INTO public.bookings (id, club_id, request_id, place_id, space_id, activity_id, starts_at, ends_at)
    SELECT x.id, ${r.clubId}, ${r.id}, ${r.placeId}, ${r.spaceId}, x."activityId", x."startsAt", x."endsAt"
    FROM jsonb_to_recordset(${JSON.stringify(r.bookings)}::jsonb)
      AS x(id uuid, "activityId" uuid, "startsAt" timestamptz, "endsAt" timestamptz)`);
}

export async function setStatus(
  tx: Tx,
  id: string,
  status: BookingRequestStatus,
  decision?: { by: string | null; reason: string | null },
): Promise<void> {
  await tx.execute(
    decision
      ? sql`UPDATE public.booking_requests SET status = ${status}, decided_at = now(),
          decided_by_person_id = ${decision.by}, reason = ${decision.reason} WHERE id = ${id}`
      : sql`UPDATE public.booking_requests SET status = ${status} WHERE id = ${id}`,
  );
}

/**
 * After cancelling: the first and last time that are left, and a request
 * with none left is cancelled.
 */
export async function settle(tx: Tx, id: string): Promise<BookingRequestStatus> {
  const { rows } = await tx.execute<{ status: BookingRequestStatus }>(sql`
    UPDATE public.booking_requests r SET
      status = CASE WHEN n.live = 0 THEN 'cancelled' ELSE r.status END,
      first_starts_at = coalesce(n.first, r.first_starts_at),
      last_ends_at = coalesce(n.last, r.last_ends_at)
    FROM (SELECT count(*) AS live, min(starts_at) AS first, max(ends_at) AS last
      FROM public.bookings WHERE request_id = ${id} AND status IN ('requested', 'confirmed')) n
    WHERE r.id = ${id} RETURNING r.status`);
  return rows[0]!.status;
}

// --- The job ----------------------------------------------------------------------

export type DueKind = "expire" | "waiting" | "soon";

/** Requests in every club that have to be expired or reminded of (booking_requests_waiting_idx). */
export async function dueRequests(
  tx: Tx,
  now: Date,
  reminderDays: number,
  limit: number,
): Promise<{ id: string; clubId: string }[]> {
  const at = sql`${now.toISOString()}::timestamptz`;
  const { rows } = await tx.execute<{ id: string; club_id: string }>(sql`
    SELECT id, club_id FROM public.booking_requests
    WHERE status = 'requested' AND (first_starts_at <= ${at}
      OR (soon_reminded_at IS NULL AND first_starts_at <= ${at} + interval '1 day')
      OR (waiting_reminded_at IS NULL AND created_at <= ${at} - make_interval(days => ${reminderDays})))
    ORDER BY first_starts_at, id LIMIT ${limit}`);
  return rows.map((r) => ({ id: r.id, clubId: r.club_id }));
}

/** What is due for a locked request, now. */
export async function dueKind(
  tx: Tx,
  id: string,
  now: Date,
  reminderDays: number,
): Promise<DueKind | null> {
  const at = sql`${now.toISOString()}::timestamptz`;
  const { rows } = await tx.execute<{ kind: DueKind | null }>(sql`
    SELECT CASE WHEN first_starts_at <= ${at} THEN 'expire'
      WHEN soon_reminded_at IS NULL AND first_starts_at <= ${at} + interval '1 day' THEN 'soon'
      WHEN waiting_reminded_at IS NULL
        AND created_at <= ${at} - make_interval(days => ${reminderDays}) THEN 'waiting' END AS kind
    FROM public.booking_requests WHERE id = ${id} AND status = 'requested'`);
  return rows[0]?.kind ?? null;
}

/** The day before also counts as the reminder after some days. */
export async function markReminded(tx: Tx, id: string, kind: "waiting" | "soon"): Promise<void> {
  await tx.execute(sql`
    UPDATE public.booking_requests SET waiting_reminded_at = coalesce(waiting_reminded_at, now()),
      soon_reminded_at = CASE WHEN ${kind === "soon"} THEN now() ELSE soon_reminded_at END
    WHERE id = ${id}`);
}
