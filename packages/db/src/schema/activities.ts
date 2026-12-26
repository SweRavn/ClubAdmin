// SPDX-License-Identifier: AGPL-3.0-only
// Activities (P1.4, ADR 0034): the club's locations, recurring series and
// their materialised sessions, single activities, the groups of each, and
// `schedule_entries` (one row per activity and group, the read model of the
// calendars and "My schedule"). Times are timestamptz (UTC); a series' rules
// are local times in the club's time zone.

import {
  ACTIVITY_KINDS,
  ACTIVITY_STATUSES,
  type ActivityKind,
  type ActivityStatus,
  HOME_AWAY,
  type HomeAway,
  type ProfileFieldValues,
  type RequestLead,
  RESPONSE_MODES,
  type ResponseMode,
  type SeriesRule,
  type SeriesSlot,
  type TransportMode,
} from "@laganda/shared";
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  doublePrecision,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { clubRef, personRef } from "./clubs.ts";
import { id, oneOf, timestamps, tz } from "./columns.ts";
import { groups } from "./groups.ts";
import { people } from "./people.ts";

export const locations = pgTable(
  "locations",
  {
    id: id(),
    clubId: clubRef(),
    name: text().notNull(),
    street: text(),
    postalCode: text(),
    city: text(),
    latitude: doublePrecision(),
    longitude: doublePrecision(),
    /** "Entrance B, hall 2". */
    directions: text(),
    /** The distance by car from the club's starting place (km, one way; P2.5). */
    distanceKm: numeric({ precision: 6, scale: 1, mode: "number" }),
    archivedAt: timestamp(tz),
    /** Who added it (P1.6b): they and club managers may change it; null = a club manager. */
    createdByPersonId: uuid().references(() => people.id),
    ...timestamps,
  },
  (t) => [
    unique("locations_club_id_unique").on(t.clubId, t.id),
    index("locations_creator_idx").on(t.createdByPersonId),
    uniqueIndex("locations_name_unique")
      .on(t.clubId, sql`lower(${t.name})`)
      .where(sql`${t.archivedAt} IS NULL`),
    check("locations_coordinates", sql`(${t.latitude} IS NULL) = (${t.longitude} IS NULL)`),
  ],
);

export const activitySeries = pgTable(
  "activity_series",
  {
    id: id(),
    clubId: clubRef(),
    kind: text().$type<ActivityKind>().notNull(),
    /** One of the profile's own kinds and its name (P3.23), copied to each session. */
    profileKind: text(),
    kindLabel: text(),
    title: text().notNull(),
    notes: text(),
    leaderNotes: text(),
    locationId: uuid(),
    locationText: text(),
    /** Weekly sessions: ISO weekday, local start time, duration (weekly rules). */
    slots: jsonb().$type<SeriesSlot[]>().notNull(),
    /** How it repeats (P1.14): a subset of RFC 5545 RRULE. */
    rule: jsonb()
      .$type<SeriesRule>()
      .notNull()
      .default(sql`'{"freq": "weekly", "interval": 1}'::jsonb`),
    startsOn: date({ mode: "string" }).notNull(),
    /** Null: until further notice (P1.14). */
    endsOn: date({ mode: "string" }),
    /** Sessions exist up to this date; open-ended series are extended daily (P1.14). */
    materializedUntil: date({ mode: "string" }).notNull(),
    /** The answer request before each session (P1.14); null: none. */
    requestLead: jsonb().$type<RequestLead>(),
    skipDates: date({ mode: "string" })
      .array()
      .notNull()
      .default(sql`'{}'::date[]`),
    skipPublicHolidays: boolean().notNull().default(false),
    /** Answers (P1.5): copied to each session, the deadline relative to its start. */
    responseMode: text().$type<ResponseMode>().notNull().default("optional"),
    respondByMinutes: integer(),
    /** How participants get there (P2.5); copied to each session. */
    transportMode: text().$type<TransportMode>(),
    /** The series' own call-up (P2.10, ADR 0056): its sessions follow it. */
    inviteesOnly: boolean().notNull().default(false),
    createdByPersonId: personRef(),
    ...timestamps,
  },
  (t) => [
    unique("activity_series_club_id_unique").on(t.clubId, t.id),
    check("activity_series_response_mode", oneOf(t.responseMode, RESPONSE_MODES)),
    check(
      "activity_series_respond_by_minutes",
      sql`${t.respondByMinutes} IS NULL OR ${t.respondByMinutes} BETWEEN 0 AND 20160`,
    ),
    foreignKey({
      name: "activity_series_location_fk",
      columns: [t.clubId, t.locationId],
      foreignColumns: [locations.clubId, locations.id],
    }),
    check("activity_series_kind", oneOf(t.kind, ACTIVITY_KINDS)),
    check("activity_series_period", sql`${t.endsOn} >= ${t.startsOn}`),
    check("activity_series_rule", sql`${t.rule}->>'freq' IN ('daily', 'weekly', 'monthly')`),
    check(
      "activity_series_request_lead",
      sql`${t.requestLead} IS NULL OR ${t.requestLead}->>'kind' IN ('days', 'hours')`,
    ),
    index("activity_series_extend_idx")
      .on(t.materializedUntil)
      .where(sql`${t.endsOn} IS NULL OR ${t.endsOn} > ${t.materializedUntil}`),
    index("activity_series_club_idx").on(t.clubId, t.startsOn),
    index("activity_series_creator_idx").on(t.createdByPersonId),
    // Whether a place is in use (P2.7c).
    index("activity_series_location_idx")
      .on(t.clubId, t.locationId)
      .where(sql`${t.locationId} IS NOT NULL`),
  ],
);

export const activitySeriesGroups = pgTable(
  "activity_series_groups",
  {
    id: id(),
    clubId: clubRef(),
    seriesId: uuid().notNull(),
    groupId: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: "activity_series_groups_series_fk",
      columns: [t.clubId, t.seriesId],
      foreignColumns: [activitySeries.clubId, activitySeries.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "activity_series_groups_group_fk",
      columns: [t.clubId, t.groupId],
      foreignColumns: [groups.clubId, groups.id],
    }),
    unique("activity_series_groups_unique").on(t.seriesId, t.groupId),
    index("activity_series_groups_group_idx").on(t.clubId, t.groupId),
  ],
);

export const activities = pgTable(
  "activities",
  {
    id: id(),
    clubId: clubRef(),
    seriesId: uuid(),
    /** The local date of the session in its series (matches it when the series changes). */
    occurrenceOn: date({ mode: "string" }),
    kind: text().$type<ActivityKind>().notNull(),
    /** What an `other` activity is ("Cup", "Lunch"; P1.6b), or the profile kind's name. */
    kindLabel: text(),
    /** One of the group's profile's own kinds (P3.23); `kind` is its base. */
    profileKind: text(),
    /** The values of the profile's fields, by key. */
    profileFields: jsonb().$type<ProfileFieldValues>().notNull().default({}),
    title: text().notNull(),
    status: text().$type<ActivityStatus>().notNull().default("scheduled"),
    cancelledReason: text(),
    startsAt: timestamp(tz).notNull(),
    endsAt: timestamp(tz).notNull(),
    allDay: boolean().notNull().default(false),
    meetAt: timestamp(tz),
    meetPlace: text(),
    locationId: uuid(),
    locationText: text(),
    notes: text(),
    leaderNotes: text(),
    opponent: text(),
    homeAway: text().$type<HomeAway>(),
    competition: text(),
    /** Edited apart from its series: series changes leave it alone. */
    detached: boolean().notNull().default(false),
    sequence: integer().notNull().default(0),
    changedAt: timestamp(tz).notNull().defaultNow(),
    /** Answers (P1.5): none, optional or requested (by respondBy, if set). */
    responseMode: text().$type<ResponseMode>().notNull().default("optional"),
    respondBy: timestamp(tz),
    /** Only the people called up (activity_invitees) take part and answer (#19). */
    inviteesOnly: boolean().notNull().default(false),
    /** The answer request (P1.14): its lead, when it goes out, when it went out. */
    requestLead: jsonb().$type<RequestLead>(),
    requestAt: timestamp(tz),
    requestedAt: timestamp(tz),
    /** How participants get there (P2.5): own transport opens the car pool. */
    /** Minutes after the end that the way home leaves (P2.7f); null: the driver's or club's. */
    carpoolReturnMinutes: integer(),
    transportMode: text().$type<TransportMode>(),
    /** The programme it belongs to (P2.9, ADR 0054); null for most. */
    programmeId: uuid(),
    createdByPersonId: personRef(),
    ...timestamps,
  },
  (t) => [
    unique("activities_club_id_unique").on(t.clubId, t.id),
    index("activities_programme_idx")
      .on(t.programmeId, t.startsAt)
      .where(sql`${t.programmeId} IS NOT NULL`),
    check("activities_response_mode", oneOf(t.responseMode, RESPONSE_MODES)),
    foreignKey({
      name: "activities_series_fk",
      columns: [t.clubId, t.seriesId],
      foreignColumns: [activitySeries.clubId, activitySeries.id],
    }),
    foreignKey({
      name: "activities_location_fk",
      columns: [t.clubId, t.locationId],
      foreignColumns: [locations.clubId, locations.id],
    }),
    check("activities_kind", oneOf(t.kind, ACTIVITY_KINDS)),
    check(
      "activities_kind_label",
      sql`CASE WHEN ${t.profileKind} IS NULL THEN ${t.kindLabel} IS NULL OR (${t.kind} = 'other' AND length(${t.kindLabel}) BETWEEN 1 AND 60) ELSE ${t.kindLabel} IS NOT NULL AND length(${t.kindLabel}) BETWEEN 1 AND 60 END`,
    ),
    check("activities_status", oneOf(t.status, ACTIVITY_STATUSES)),
    check("activities_home_away", sql`${t.homeAway} IS NULL OR ${oneOf(t.homeAway, HOME_AWAY)}`),
    check("activities_period", sql`${t.endsAt} > ${t.startsAt}`),
    check(
      "activities_cancelled_reason",
      sql`${t.cancelledReason} IS NULL OR ${t.status} = 'cancelled'`,
    ),
    uniqueIndex("activities_series_occurrence_unique")
      .on(t.seriesId, t.occurrenceOn)
      .where(sql`${t.seriesId} IS NOT NULL`),
    index("activities_club_starts_idx").on(t.clubId, t.startsAt),
    index("activities_location_idx")
      .on(t.clubId, t.locationId, t.startsAt)
      .where(sql`${t.locationId} IS NOT NULL`),
    index("activities_creator_idx").on(t.createdByPersonId),
    // Answer reminders (P1.7): requested, scheduled activities by their deadline (or start).
    index("activities_reminder_idx")
      .on(sql`coalesce(${t.respondBy}, ${t.startsAt})`)
      .where(sql`${t.responseMode} = 'requested' AND ${t.status} = 'scheduled'`),
    // Answer requests (P1.14): unsent requests by their time, per club.
    index("activities_request_idx")
      .on(t.clubId, t.requestAt)
      .where(
        sql`${t.requestedAt} IS NULL AND ${t.requestAt} IS NOT NULL AND ${t.status} = 'scheduled'`,
      ),
    check(
      "activities_request_lead",
      sql`${t.requestLead} IS NULL OR ${t.requestLead}->>'kind' IN ('days', 'hours')`,
    ),
  ],
);

export const activityGroups = pgTable(
  "activity_groups",
  {
    id: id(),
    clubId: clubRef(),
    activityId: uuid().notNull(),
    groupId: uuid().notNull(),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: "activity_groups_activity_fk",
      columns: [t.clubId, t.activityId],
      foreignColumns: [activities.clubId, activities.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "activity_groups_group_fk",
      columns: [t.clubId, t.groupId],
      foreignColumns: [groups.clubId, groups.id],
    }),
    unique("activity_groups_unique").on(t.activityId, t.groupId),
    index("activity_groups_group_activity_idx").on(t.clubId, t.groupId, t.activityId),
  ],
);

/**
 * The read model of the calendars (ADR 0034): one row per activity and group
 * with what a calendar shows (never participants). Written in the same
 * transaction as the activity; readable in the club's context and, across
 * clubs, by members of the group and their guardians (RLS).
 */
export const scheduleEntries = pgTable(
  "schedule_entries",
  {
    id: id(),
    clubId: clubRef(),
    activityId: uuid().notNull(),
    groupId: uuid().notNull(),
    kind: text().$type<ActivityKind>().notNull(),
    kindLabel: text(),
    profileKind: text(),
    title: text().notNull(),
    status: text().$type<ActivityStatus>().notNull(),
    cancelledReason: text(),
    startsAt: timestamp(tz).notNull(),
    endsAt: timestamp(tz).notNull(),
    allDay: boolean().notNull(),
    meetAt: timestamp(tz),
    /** The location's name (or the free-text place). */
    place: text(),
    changedAt: timestamp(tz).notNull(),
    responseMode: text().$type<ResponseMode>().notNull().default("optional"),
    respondBy: timestamp(tz),
    inviteesOnly: boolean().notNull().default(false),
    /** For calendar feeds (P1.11): the activity's sequence, meeting place, the location's address and position. */
    sequence: integer().notNull().default(0),
    meetPlace: text(),
    address: text(),
    latitude: doublePrecision(),
    longitude: doublePrecision(),
    ...timestamps,
  },
  (t) => [
    foreignKey({
      name: "schedule_entries_activity_fk",
      columns: [t.clubId, t.activityId],
      foreignColumns: [activities.clubId, activities.id],
    }).onDelete("cascade"),
    unique("schedule_entries_unique").on(t.activityId, t.groupId),
    index("schedule_entries_group_idx").on(t.groupId, t.startsAt),
    index("schedule_entries_club_idx").on(t.clubId, t.startsAt),
  ],
);
