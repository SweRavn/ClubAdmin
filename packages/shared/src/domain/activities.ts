// SPDX-License-Identifier: AGPL-3.0-only
// Activities (P1.4, ADR 0034): locations, recurring series of trainings,
// single activities (matches, meetings), the group and club calendars and
// "My schedule". Calendar data never lists participants (ADR 0021, 0022);
// people appear only as PersonSummary (the leaders of an activity's groups
// and whose schedule an entry is).

import { PersonSummarySchema } from "../auth/schemas.ts";
import { FieldWithValueSchema, ProfileFieldPatchSchema } from "../profiles/fields.ts";
import { z } from "../zod.ts";
import {
  CallUpRevocationSchema,
  RESPONSE_MODES,
  RESPONSE_STATUSES,
  ResponseCountsSchema,
} from "./attendance.ts";
import { TRANSPORT_MODES } from "./carpool.ts";
import { ScheduleDutySchema } from "./duties.ts";
import { RECURRENCE_FREQS, ruleProblem, type SeriesRule, WEEKDAY_ORDINALS } from "./recurrence.ts";

export const ACTIVITY_KINDS = ["training", "match", "meeting", "other"] as const;
export type ActivityKind = (typeof ACTIVITY_KINDS)[number];

export const ACTIVITY_STATUSES = ["scheduled", "cancelled"] as const;
export type ActivityStatus = (typeof ACTIVITY_STATUSES)[number];

export const HOME_AWAY = ["home", "away", "neutral"] as const;
export type HomeAway = (typeof HOME_AWAY)[number];

/** ISO weekday: 1 = Monday … 7 = Sunday. */
export const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;

/** A series' sessions exist at most this far ahead (ADR 0034; P1.14: open-ended series are extended daily). */
export const SERIES_MAX_DAYS = 400;
/** A calendar range asked for at once. */
export const CALENDAR_MAX_DAYS = 400;

const localTime = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, "HH:MM");
const text = (max: number) => z.string().trim().min(1).max(max);
const dateRange = { from: z.iso.datetime({ offset: true }), to: z.iso.datetime({ offset: true }) };

// --- Locations ---------------------------------------------------------------

export const LocationInputSchema = z
  .object({
    name: text(100),
    street: text(200).nullish(),
    postalCode: text(20).nullish(),
    city: text(100).nullish(),
    latitude: z.number().min(-90).max(90).nullish(),
    longitude: z.number().min(-180).max(180).nullish(),
    directions: text(500).nullish(),
    /** The distance by car from the club's starting place (km, one way; P2.5). */
    distanceKm: z.number().min(0).max(5000).nullish(),
  })
  .strict()
  .openapi("LocationInput");
export type LocationInput = z.input<typeof LocationInputSchema>;

export const UpdateLocationSchema = LocationInputSchema.partial()
  .extend({ archived: z.boolean().optional() })
  .strict()
  .openapi("UpdateLocationRequest");
export type UpdateLocationInput = z.input<typeof UpdateLocationSchema>;

export const LocationSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    street: z.string().nullable(),
    postalCode: z.string().nullable(),
    city: z.string().nullable(),
    latitude: z.number().nullable(),
    longitude: z.number().nullable(),
    directions: z.string().nullable(),
    /** An OpenStreetMap link (coordinates, or the address searched). */
    mapUrl: z.url().nullable(),
    /** The distance by car from the club's starting place (km, one way; P2.5). */
    distanceKm: z.number().nullable().optional(),
    archived: z.boolean(),
    /** The viewer may change it: those who add places change every place (P2.5). */
    canEdit: z.boolean().optional(),
    /** The viewer may archive it (club.locations.manage). */
    canArchive: z.boolean().optional(),
    /**
     * How many activities, series, events, duty shifts and club settings use
     * it (in lists; P2.7c): only an unused place can be deleted.
     */
    useCount: z.number().int().min(0).optional(),
    /** The viewer may delete it when unused: managers, or the one who added it. */
    canDelete: z.boolean().optional(),
  })
  .openapi("Location");
export type Location = z.infer<typeof LocationSchema>;

export const LocationListSchema = z
  .object({ items: z.array(LocationSchema), nextCursor: z.uuid().nullable() })
  .openapi("LocationList");
export type LocationList = z.infer<typeof LocationListSchema>;

export const LocationParamsSchema = z.object({ clubId: z.uuid(), locationId: z.uuid() });
export const LocationListQuerySchema = z.object({
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  archived: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true"),
  /**
   * Count each place's uses (P2.7g): `false` for a form's list of places (the
   * app), which needs no counts; `useCount` is then 0.
   */
  usage: z
    .enum(["true", "false"])
    .default("true")
    .transform((v) => v === "true")
    .describe("false: useCount is not counted (0); for a form's list of places"),
});

// --- Activities --------------------------------------------------------------

/** When the group is asked to answer (P1.14): N days before at a local time, or N hours before. */
export const RequestLeadSchema = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("days"), days: z.number().int().min(0).max(14), time: localTime }),
    z.object({ kind: z.literal("hours"), hours: z.number().int().min(1).max(72) }),
  ])
  .openapi("RequestLead");

/** Where an activity is: a club location, a free-text address, or neither. */
const place = {
  locationId: z.uuid().nullish(),
  locationText: text(200).nullish(),
};

/** How participants get there (P2.5): on their own, or car pooling; null: not said. */
const transport = { transportMode: z.enum(TRANSPORT_MODES).nullish() };
/** A single activity's way home (P2.7f): minutes after its end; null: the driver's or club's. */
const returnMinutes = { carpoolReturnMinutes: z.number().int().min(0).max(240).nullish() };

/** Answers (P1.5): the mode (default by kind) and a deadline. */
const answers = {
  responseMode: z.enum(RESPONSE_MODES).optional(),
  respondBy: z.iso.datetime({ offset: true }).nullish(),
  /** The answer request before the start (P1.14); null: none. */
  requestLead: RequestLeadSchema.nullish(),
};

const details = {
  title: text(120),
  notes: text(2000).nullish(),
  leaderNotes: text(2000).nullish(),
  meetPlace: text(200).nullish(),
  opponent: text(120).nullish(),
  homeAway: z.enum(HOME_AWAY).nullish(),
  competition: text(120).nullish(),
};

/** What an `other` activity is ("Cup", "Lunch"; P1.6b). */
const kindLabel = text(60).nullish();
/**
 * One of the kinds of the group's profile (P3.23). Its base kind and its name
 * are the activity's `kind` and `kindLabel`, whatever was sent as those.
 */
const profileKind = z.string().max(40).nullish();
/** The profile's details about the activity: null empties one. */
const fields = ProfileFieldPatchSchema.optional();

export const CreateActivitySchema = z
  .object({
    kind: z.enum(ACTIVITY_KINDS),
    kindLabel,
    profileKind,
    fields,
    ...details,
    ...place,
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
    /** All-day (the dates of startsAt and endsAt in the club's time zone count). */
    allDay: z.boolean().default(false),
    meetAt: z.iso.datetime({ offset: true }).nullish(),
    ...answers,
    ...transport,
    ...returnMinutes,
    /** More groups for a joint activity (the caller must manage each). */
    groupIds: z.array(z.uuid()).max(20).default([]),
    /**
     * P2.7e: the groups' participants not called up. Left out or empty:
     * everyone takes part; otherwise the activity has a call-up of the
     * others (ADR 0036).
     */
    notCalledUp: z.array(z.uuid()).max(200).optional(),
  })
  .strict()
  .refine((v) => Date.parse(v.endsAt) > Date.parse(v.startsAt), {
    message: "endsAt must be after startsAt",
    path: ["endsAt"],
  })
  .openapi("CreateActivityRequest");
export type CreateActivityInput = z.input<typeof CreateActivitySchema>;

export const UpdateActivitySchema = z
  .object({
    kind: z.enum(ACTIVITY_KINDS).optional(),
    kindLabel,
    profileKind,
    fields,
    title: details.title.optional(),
    notes: details.notes,
    leaderNotes: details.leaderNotes,
    meetPlace: details.meetPlace,
    opponent: details.opponent,
    homeAway: details.homeAway,
    competition: details.competition,
    ...place,
    startsAt: z.iso.datetime({ offset: true }).optional(),
    endsAt: z.iso.datetime({ offset: true }).optional(),
    meetAt: z.iso.datetime({ offset: true }).nullish(),
    ...answers,
    ...transport,
    ...returnMinutes,
  })
  .strict()
  .openapi("UpdateActivityRequest");
export type UpdateActivityInput = z.input<typeof UpdateActivitySchema>;

export const CancelActivitySchema = z
  .object({ reason: text(300).optional() })
  .strict()
  .openapi("CancelActivityRequest");
export type CancelActivityInput = z.input<typeof CancelActivitySchema>;

/** What cancelling does (P3.33): how many people are told, never who. */
export const ActivityCancellationSchema = z
  .object({
    /** People with an account who get a notice: the participants and their guardians. */
    recipients: z.number().int(),
    /** Why nobody is told: it has started, or is more than NOTICE_HORIZON_DAYS ahead. */
    untold: z.enum(["started", "far_ahead"]).nullable(),
  })
  .openapi("ActivityCancellation");
export type ActivityCancellation = z.infer<typeof ActivityCancellationSchema>;

/** What a new activity in the group starts with (P3.33): the kind added last, else practice. */
export const ActivityDefaultsSchema = z
  .object({
    kind: z.enum(ACTIVITY_KINDS),
    /** One of the group's profile's own kinds, if it was one and still is. */
    profileKind: z.string().nullable(),
  })
  .openapi("ActivityDefaults");
export type ActivityDefaults = z.infer<typeof ActivityDefaultsSchema>;

// --- Series --------------------------------------------------------------------

export const SeriesSlotSchema = z
  .object({
    weekday: z.number().int().min(1).max(7),
    startTime: localTime,
    durationMinutes: z.number().int().min(15).max(720),
    /**
     * This weekday's own place (P2.7d): Tuesdays in one hall, Thursdays in
     * another. Neither: the series' place.
     */
    locationId: z.uuid().nullish(),
    locationText: text(200).nullish(),
  })
  .strict();
export type SeriesSlot = z.infer<typeof SeriesSlotSchema>;

/**
 * How a series repeats (P1.14): a subset of RFC 5545 RRULE. Weekly rules take
 * their weekdays and times from `slots`; daily and monthly rules carry one
 * start time and length.
 */
export const SeriesRuleSchema = z
  .object({
    freq: z.enum(RECURRENCE_FREQS),
    interval: z.number().int().min(1).max(52).default(1),
    /** Monthly by position: "first Wednesday" = { weekday: 3, ordinal: 1 }; last = −1. */
    byDay: z
      .array(
        z
          .object({
            weekday: z.number().int().min(1).max(7),
            ordinal: z.union(WEEKDAY_ORDINALS.map((o) => z.literal(o))),
          })
          .strict(),
      )
      .max(10)
      .optional(),
    /** Monthly by day of the month (1–31; a month without the day skips it). */
    byMonthDay: z.array(z.number().int().min(1).max(31)).max(10).optional(),
    startTime: localTime.optional(),
    durationMinutes: z.number().int().min(15).max(720).optional(),
  })
  .strict()
  .openapi("SeriesRule");

/** A rule and its slots fit together (weekly rules need slots, the others a time). */
const ruleFits = (v: {
  rule?: SeriesRule | undefined;
  slots?: readonly SeriesSlot[] | undefined;
}) =>
  v.rule === undefined
    ? (v.slots?.length ?? 0) > 0
    : ruleProblem(v.rule, v.rule.freq === "weekly" ? (v.slots ?? []) : []) === null;
const ruleMessage = { message: "rule and slots do not fit", path: ["rule"] };

/** A series' answers: the mode and a deadline before each session (minutes, up to two weeks). */
const seriesAnswers = {
  responseMode: z.enum(RESPONSE_MODES).optional(),
  respondByMinutes: z.number().int().min(0).max(20_160).nullish(),
};

const recurrence = {
  /** Weekly rules (and requests without a rule): a slot per weekday. */
  slots: z.array(SeriesSlotSchema).max(14).default([]),
  /** Absent: weekly by the slots (as before P1.14). */
  rule: SeriesRuleSchema.optional(),
  startsOn: z.iso.date(),
  /** Null: until further notice (P1.14). */
  endsOn: z.iso.date().nullable(),
  skipDates: z.array(z.iso.date()).max(200).default([]),
  skipPublicHolidays: z.boolean().default(false),
};

export const CreateSeriesSchema = z
  .object({
    kind: z.enum(ACTIVITY_KINDS).default("training"),
    profileKind,
    title: details.title,
    notes: details.notes,
    leaderNotes: details.leaderNotes,
    ...place,
    ...recurrence,
    ...seriesAnswers,
    /** The answer request before each session (P1.14); null or absent: none. */
    requestLead: RequestLeadSchema.nullish(),
    ...transport,
    groupIds: z.array(z.uuid()).max(20).default([]),
  })
  .strict()
  .refine((v) => v.endsOn === null || v.endsOn >= v.startsOn, {
    message: "endsOn before startsOn",
    path: ["endsOn"],
  })
  .refine(ruleFits, ruleMessage)
  .openapi("CreateSeriesRequest");
export type CreateSeriesInput = z.input<typeof CreateSeriesSchema>;

/** Changes to a series from a date (default today): its future, non-detached sessions follow. */
export const UpdateSeriesSchema = z
  .object({
    from: z.iso.date().optional(),
    kind: z.enum(ACTIVITY_KINDS).optional(),
    profileKind,
    title: details.title.optional(),
    notes: details.notes,
    leaderNotes: details.leaderNotes,
    ...place,
    slots: z.array(SeriesSlotSchema).max(14).optional(),
    rule: SeriesRuleSchema.optional(),
    /** Null: until further notice (P1.14). */
    endsOn: z.iso.date().nullable().optional(),
    skipDates: z.array(z.iso.date()).max(400).optional(),
    skipPublicHolidays: z.boolean().optional(),
    ...seriesAnswers,
    requestLead: RequestLeadSchema.nullish(),
    ...transport,
  })
  .strict()
  .openapi("UpdateSeriesRequest");
export type UpdateSeriesInput = z.input<typeof UpdateSeriesSchema>;

/** "This and following": the series ends before the session; a new one starts with the changes. */
export const SplitSeriesSchema = UpdateSeriesSchema.omit({ from: true })
  .extend({ activityId: z.uuid() })
  .strict()
  .openapi("SplitSeriesRequest");
export type SplitSeriesInput = z.input<typeof SplitSeriesSchema>;

export const SeriesPreviewSchema = z
  .object({
    ...recurrence,
  })
  .strict()
  .refine((v) => v.endsOn === null || v.endsOn >= v.startsOn, {
    message: "endsOn before startsOn",
    path: ["endsOn"],
  })
  .refine(ruleFits, ruleMessage)
  .openapi("SeriesPreviewRequest");

/** Removing a date or a range of dates from a series (P1.14): every session in it. */
export const SkipDatesSchema = z
  .object({ from: z.iso.date(), to: z.iso.date().optional() })
  .strict()
  .refine((v) => v.to === undefined || v.to >= v.from, { message: "to before from", path: ["to"] })
  .openapi("SkipDatesRequest");
export type SkipDatesInput = z.input<typeof SkipDatesSchema>;
export const SkippedDateParamsSchema = z.object({ seriesId: z.uuid(), date: z.iso.date() });
export type SeriesPreviewInput = z.input<typeof SeriesPreviewSchema>;

export const SeriesPreviewResultSchema = z
  .object({
    timeZone: z.string(),
    sessions: z.array(
      z.object({
        date: z.iso.date(),
        startsAt: z.iso.datetime({ offset: true }),
        endsAt: z.iso.datetime({ offset: true }),
      }),
    ),
    /** Dates of the pattern left out: the skipped dates and public holidays that fell on it. */
    skipped: z.array(z.object({ date: z.iso.date(), holiday: z.boolean() })),
  })
  .openapi("SeriesPreview");
export type SeriesPreviewResult = z.infer<typeof SeriesPreviewResultSchema>;

// --- Responses -------------------------------------------------------------------

export const ActivityGroupRefSchema = z.object({ id: z.uuid(), name: z.string() });

export const ActivitySchema = z
  .object({
    id: z.uuid(),
    clubId: z.uuid(),
    /** The club's IANA time zone: local times and all-day dates are in it. */
    timeZone: z.string(),
    seriesId: z.uuid().nullable(),
    kind: z.enum(ACTIVITY_KINDS),
    /** What an `other` activity is (P1.6b). */
    kindLabel: z.string().nullable().optional(),
    /** One of the profile's own kinds (P3.23); `kindLabel` has its name. */
    profileKind: z.string().nullable().optional(),
    title: z.string(),
    status: z.enum(ACTIVITY_STATUSES),
    cancelledReason: z.string().nullable(),
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
    allDay: z.boolean(),
    meetAt: z.iso.datetime({ offset: true }).nullable(),
    meetPlace: z.string().nullable(),
    location: LocationSchema.nullable(),
    locationText: z.string().nullable(),
    notes: z.string().nullable(),
    /** Only for those who manage the activity. */
    leaderNotes: z.string().nullable().optional(),
    opponent: z.string().nullable(),
    homeAway: z.enum(HOME_AWAY).nullable(),
    competition: z.string().nullable(),
    /** Edited apart from its series. */
    detached: z.boolean(),
    /** Increases with every change a calendar must show (P1.11). */
    sequence: z.number().int(),
    changedAt: z.iso.datetime({ offset: true }),
    groups: z.array(ActivityGroupRefSchema),
    canManage: z.boolean(),
    /** Answers (P1.5). */
    responseMode: z.enum(RESPONSE_MODES).optional(),
    respondBy: z.iso.datetime({ offset: true }).nullable().optional(),
    /** The answer request (P1.14): when it goes out, and whether it has. */
    requestLead: RequestLeadSchema.nullable().optional(),
    requestAt: z.iso.datetime({ offset: true }).nullable().optional(),
    /** Only those called up take part and answer (#19). */
    inviteesOnly: z.boolean().optional(),
    /** How participants get there (P2.5); null: not said. */
    transportMode: z.enum(TRANSPORT_MODES).nullable().optional(),
    /** Minutes after the end that the way home leaves (P2.7f); null: not said. */
    carpoolReturnMinutes: z.number().int().nullable().optional(),
    /** The programme it belongs to (P2.9: "Del av Höstcupen"), or null. */
    programmeId: z.uuid().nullable().optional(),
    /** For those who manage it, in the group calendar. */
    responseCounts: ResponseCountsSchema.optional(),
  })
  .openapi("Activity");
export type Activity = z.infer<typeof ActivitySchema>;

/** How a session's series repeats, for its summary ("every other Wednesday …"; P1.14). */
export const SeriesRecurrenceSchema = z
  .object({
    rule: SeriesRuleSchema,
    slots: z.array(SeriesSlotSchema),
    startsOn: z.iso.date(),
    endsOn: z.iso.date().nullable(),
  })
  .openapi("SeriesRecurrence");
export type SeriesRecurrence = z.infer<typeof SeriesRecurrenceSchema>;

export const ActivityDetailSchema = ActivitySchema.extend({
  /** The leaders of its groups the viewer may see (never participants). */
  leaders: z.array(PersonSummarySchema),
  /** A series session: how the series repeats (P1.14). */
  recurrence: SeriesRecurrenceSchema.nullable().optional(),
  /** My and my wards' call-ups taken back (P2.10), with the reason. */
  revocations: z.array(CallUpRevocationSchema).optional(),
  /** The profile's details (P3.23), those the viewer may read. */
  fields: z.array(FieldWithValueSchema).optional(),
  /** The tools in use for one of its groups (P3.23); using one is a permission. */
  tools: z.array(z.string()).optional(),
  /** The viewer reads and chooses its training plan (P3.13): a leader of one of its groups. */
  canPlan: z.boolean().optional(),
}).openapi("ActivityDetail");
export type ActivityDetail = z.infer<typeof ActivityDetailSchema>;

export const ActivityPageSchema = z
  .object({ items: z.array(ActivitySchema), nextCursor: z.uuid().nullable() })
  .openapi("ActivityPage");
export type ActivityPage = z.infer<typeof ActivityPageSchema>;

export const GroupCalendarSchema = ActivityPageSchema.extend({
  /** Whether the viewer may add activities and series to the group. */
  canManage: z.boolean(),
  /** Whether the viewer may read the group's attendance summary (P1.5). */
  canReadAttendance: z.boolean(),
}).openapi("GroupCalendar");
export type GroupCalendar = z.infer<typeof GroupCalendarSchema>;

export const SeriesSchema = z
  .object({
    id: z.uuid(),
    clubId: z.uuid(),
    timeZone: z.string(),
    kind: z.enum(ACTIVITY_KINDS),
    /** The name of a kind of the profile's own (P3.23), and which it is. */
    kindLabel: z.string().nullable().optional(),
    profileKind: z.string().nullable().optional(),
    title: z.string(),
    notes: z.string().nullable(),
    leaderNotes: z.string().nullable().optional(),
    location: LocationSchema.nullable(),
    locationText: z.string().nullable(),
    slots: z.array(SeriesSlotSchema),
    /** How it repeats (P1.14); weekly rules take their days from `slots`. */
    rule: SeriesRuleSchema.optional(),
    /** The rule as an RFC 5545 RRULE value. */
    rrule: z.string().optional(),
    startsOn: z.iso.date(),
    /** The last date: the end date, or for an open-ended series the last date sessions exist yet. */
    endsOn: z.iso.date(),
    /** Runs until further notice (P1.14): `endsOn` moves ahead daily. */
    openEnded: z.boolean().optional(),
    skipDates: z.array(z.iso.date()),
    skipPublicHolidays: z.boolean(),
    responseMode: z.enum(RESPONSE_MODES).optional(),
    respondByMinutes: z.number().int().nullable().optional(),
    requestLead: RequestLeadSchema.nullable().optional(),
    transportMode: z.enum(TRANSPORT_MODES).nullable().optional(),
    groups: z.array(ActivityGroupRefSchema),
    /** Sessions it has now (scheduled and cancelled). */
    sessions: z.number().int(),
    canManage: z.boolean(),
    /** The viewer reads and chooses its training plans (P3.13). */
    canPlan: z.boolean().optional(),
  })
  .openapi("ActivitySeries");
export type Series = z.infer<typeof SeriesSchema>;

export const SeriesChangeResultSchema = z
  .object({
    series: SeriesSchema,
    created: z.number().int(),
    updated: z.number().int(),
    removed: z.number().int(),
  })
  .openapi("ActivitySeriesChange");
export type SeriesChangeResult = z.infer<typeof SeriesChangeResultSchema>;

export const CalendarQuerySchema = z.object({
  ...dateRange,
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
export type CalendarQuery = z.infer<typeof CalendarQuerySchema>;

export const ClubCalendarQuerySchema = CalendarQuerySchema.extend({
  groupId: z.uuid().optional(),
  locationId: z.uuid().optional(),
});
export type ClubCalendarQuery = z.infer<typeof ClubCalendarQuerySchema>;

export const LocationConflictsQuerySchema = z.object(dateRange);

export const LocationConflictsSchema = z
  .object({
    conflicts: z.array(z.object({ first: ActivitySchema, second: ActivitySchema })),
  })
  .openapi("LocationConflicts");
export type LocationConflicts = z.infer<typeof LocationConflictsSchema>;

export const ScheduleQuerySchema = z.object({
  ...dateRange,
  /** Only this person (me or a ward whose schedule I may see). */
  personId: z.uuid().optional(),
  clubId: z.uuid().optional(),
  /** Entries changed after this time are marked `changed`. */
  changedSince: z.iso.datetime({ offset: true }).optional(),
  cursor: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
export type ScheduleQuery = z.infer<typeof ScheduleQuerySchema>;

export const ScheduleEntrySchema = z
  .object({
    activityId: z.uuid(),
    club: z.object({ id: z.uuid(), name: z.string(), timeZone: z.string() }),
    kind: z.enum(ACTIVITY_KINDS),
    /** What an `other` activity is (P1.6b). */
    kindLabel: z.string().nullable().optional(),
    /** One of the profile's own kinds (P3.23); `kindLabel` has its name. */
    profileKind: z.string().nullable().optional(),
    title: z.string(),
    status: z.enum(ACTIVITY_STATUSES),
    cancelledReason: z.string().nullable(),
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
    allDay: z.boolean(),
    meetAt: z.iso.datetime({ offset: true }).nullable(),
    place: z.string().nullable(),
    groups: z.array(ActivityGroupRefSchema),
    /** Whose schedule it is on (me and/or my wards). */
    people: z.array(PersonSummarySchema),
    changed: z.boolean(),
    /** The event the activity belongs to (P1.6); its sign-up is on the event. */
    eventId: z.uuid().nullable().optional(),
    changedAt: z.iso.datetime({ offset: true }),
    /** Answers (P1.5). */
    responseMode: z.enum(RESPONSE_MODES).optional(),
    respondBy: z.iso.datetime({ offset: true }).nullable().optional(),
    /** The answer request (P1.14): when it goes out, and whether it has. */
    requestLead: RequestLeadSchema.nullable().optional(),
    requestAt: z.iso.datetime({ offset: true }).nullable().optional(),
    /** Per person in `people`: their answer and whether the viewer may give it. */
    responses: z
      .array(
        z.object({
          personId: z.uuid(),
          status: z.enum(RESPONSE_STATUSES).nullable(),
          canRespond: z.boolean(),
        }),
      )
      .optional(),
    /** Call-ups of `people` taken back (P2.10), until the session has ended. */
    revocations: z.array(CallUpRevocationSchema).optional(),
  })
  .openapi("ScheduleEntry");
export type ScheduleEntry = z.infer<typeof ScheduleEntrySchema>;

export const SchedulePageSchema = z
  .object({
    items: z.array(ScheduleEntrySchema),
    nextCursor: z.uuid().nullable(),
    /** The people this schedule covers (me and the wards whose schedule I may see). */
    people: z.array(PersonSummarySchema),
    /** Their duty shifts in the period (P2.6), on the first page only. */
    duties: z.array(ScheduleDutySchema).optional(),
  })
  .openapi("SchedulePage");
export type SchedulePage = z.infer<typeof SchedulePageSchema>;

export const ActivityParamsSchema = z.object({ activityId: z.uuid() });
export const SeriesParamsSchema = z.object({ seriesId: z.uuid() });

/** An OpenStreetMap link for a location (no third-party script, no embedded map). */
export function mapUrlOf(location: {
  latitude: number | null;
  longitude: number | null;
  street: string | null;
  postalCode: string | null;
  city: string | null;
}): string | null {
  if (location.latitude !== null && location.longitude !== null) {
    return `https://www.openstreetmap.org/?mlat=${location.latitude}&mlon=${location.longitude}#map=17/${location.latitude}/${location.longitude}`;
  }
  const query = [location.street, location.postalCode, location.city].filter(Boolean).join(", ");
  return query ? `https://www.openstreetmap.org/search?query=${encodeURIComponent(query)}` : null;
}
