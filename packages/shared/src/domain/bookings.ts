// SPDX-License-Identifier: AGPL-3.0-only
// Facility booking (P3.15 part A, ADR 0079): a place of the club divided
// into units, the spaces people book (names for sets of units), requests
// that are decided as one, and bookings, one per time. Entered in the club's
// local time: a weekly series keeps its local times over daylight-saving
// changes. The pure rules here are shared by the API and its tests.

import { PersonSummarySchema } from "../auth/schemas.ts";
import { z } from "../zod.ts";
import { addDays, isoWeekday } from "./recurrence.ts";
import { PageQuerySchema } from "./responses.ts";
import { localDate, localTime, zonedTime } from "./zoned-time.ts";

export const BOOKING_LIMITS = {
  /** The smallest pieces a place is divided into. */
  units: 24,
  /** Spaces of a place that can be booked at once. */
  spaces: 60,
  /** Times of one request (a weekly series over a year). */
  times: 60,
  /** Dates with other opening hours. */
  dates: 100,
  /** Days a calendar shows at once. */
  calendarDays: 31,
  /** Other times and spaces suggested when one is taken. */
  suggestions: 3,
} as const;

/** The decider is reminded of a request that has waited this long (decision 5). */
export const BOOKING_REMINDER_DAYS = 3;
/** Requests that never became bookings, and private renters' bookings, are kept this long. */
export const BOOKING_REQUEST_RETENTION_MONTHS = 12;
export const BOOKING_RENTAL_RETENTION_MONTHS = 24;

export const BOOKING_PURPOSES = [
  "training",
  "match",
  "event",
  "meeting",
  "party",
  "cleaning",
  "maintenance",
  "other",
] as const;
export type BookingPurpose = (typeof BOOKING_PURPOSES)[number];

/** Who rents: a group of the club, a person in it, or nobody (a blocked time). */
export const BOOKING_RENTER_KINDS = ["group", "person", "none"] as const;
export type BookingRenterKind = (typeof BOOKING_RENTER_KINDS)[number];

export const BOOKING_REQUEST_STATUSES = [
  "requested",
  "approved",
  "partly_approved",
  "declined",
  "expired",
  "cancelled",
] as const;
export type BookingRequestStatus = (typeof BOOKING_REQUEST_STATUSES)[number];

export const BOOKING_STATUSES = ["requested", "confirmed", "declined", "cancelled"] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];

const clock = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/, "HH:MM");
/** The end of a time may be the end of the day. */
const endClock = z.string().regex(/^(([01][0-9]|2[0-3]):[0-5][0-9]|24:00)$/, "HH:MM");
const text = (max: number) => z.string().trim().min(1).max(max);
const instant = z.iso.datetime({ offset: true });

// --- Setup -------------------------------------------------------------------

export const BookingHoursSchema = z
  .object({
    /** Open weekdays (1 = Monday); a weekday that is left out is closed. */
    weekly: z
      .array(z.object({ weekday: z.int().min(1).max(7), opens: clock, closes: endClock }).strict())
      .max(7),
    /** Dates that differ; `opens` and `closes` null: closed. */
    dates: z
      .array(
        z
          .object({ date: z.iso.date(), opens: clock.nullable(), closes: endClock.nullable() })
          .strict(),
      )
      .max(BOOKING_LIMITS.dates),
  })
  .strict()
  .openapi("BookingHours");
export type BookingHours = z.infer<typeof BookingHoursSchema>;

const rules = {
  active: z.boolean(),
  unitCount: z.int().min(1).max(BOOKING_LIMITS.units),
  /** Bookings start and end on these minutes. */
  slotMinutes: z.union([z.literal(15), z.literal(30)]),
  /** How far ahead one may ask, and how late (0: until the start). */
  maxDaysAhead: z.int().min(1).max(800),
  minHoursBefore: z.int().min(0).max(2160),
  /** Free time kept before and after someone who is not a group of the club. */
  bufferMinutes: z.int().min(0).max(240),
  /** Cancelling is free until this many days before. */
  freeCancelDays: z.int().min(0).max(365),
  /** Who is confirmed at once when the space is free. */
  directFor: z.enum(["none", "groups"]),
  /** On these weekdays only. */
  directWeekdays: z.array(z.int().min(1).max(7)).max(7),
  /** Adult members may ask to rent for themselves. */
  membersMayRent: z.boolean(),
};

const units = z.array(z.int().min(1).max(BOOKING_LIMITS.units)).min(1).max(BOOKING_LIMITS.units);

export const UpdateBookingSetupSchema = z
  .object({
    ...rules,
    /** In the order they are shown. A space that is left out can no longer be booked. */
    spaces: z
      .array(z.object({ id: z.uuid().optional(), name: text(60), units }).strict())
      .min(1)
      .max(BOOKING_LIMITS.spaces),
    hours: BookingHoursSchema,
    /** Save although something is affected; without it the answer says what. */
    confirm: z.boolean().default(false),
  })
  .strict()
  .superRefine((value, ctx) => {
    const problem = (path: (string | number)[], message: string) =>
      ctx.addIssue({ code: "custom", path, message });
    const names = new Set<string>();
    const ids = new Set<string>();
    value.spaces.forEach((space, i) => {
      const name = space.name.toLowerCase();
      if (names.has(name)) problem(["spaces", i, "name"], "duplicate");
      names.add(name);
      if (space.id && ids.has(space.id)) problem(["spaces", i, "id"], "duplicate");
      if (space.id) ids.add(space.id);
      if (space.units.some((u) => u > value.unitCount)) problem(["spaces", i, "units"], "unit");
    });
    const weekdays = new Set(value.hours.weekly.map((h) => h.weekday));
    if (weekdays.size !== value.hours.weekly.length) problem(["hours", "weekly"], "duplicate");
    if (new Set(value.hours.dates.map((h) => h.date)).size !== value.hours.dates.length) {
      problem(["hours", "dates"], "duplicate");
    }
    value.hours.weekly.forEach((h, i) => {
      if (h.closes <= h.opens) problem(["hours", "weekly", i, "closes"], "before_start");
    });
    value.hours.dates.forEach((h, i) => {
      if ((h.opens === null) !== (h.closes === null)) {
        problem(["hours", "dates", i, "closes"], "both");
      } else if (h.opens !== null && h.closes !== null && h.closes <= h.opens) {
        problem(["hours", "dates", i, "closes"], "before_start");
      }
    });
  })
  .openapi("UpdateBookingSetup");
export type UpdateBookingSetupInput = z.input<typeof UpdateBookingSetupSchema>;

export const BookingSetupSchema = z
  .object({
    /** Null: booking has not been turned on for the place. */
    placeId: z.uuid().nullable(),
    location: z.object({ id: z.uuid(), name: z.string(), archived: z.boolean() }),
    timeZone: z.string(),
    ...rules,
    slotMinutes: z.int(),
    directFor: z.string(),
    spaces: z.array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        units: z.array(z.int()),
        /** Coming times that are booked or asked for: its units cannot change. */
        upcoming: z.int(),
      }),
    ),
    hours: BookingHoursSchema,
  })
  .openapi("BookingSetup");
export type BookingSetup = z.infer<typeof BookingSetupSchema>;

/** What saving a setup affects. */
export const BookingSetupEffectsSchema = z.object({
  /** Coming activities at the place that have no booking: they do not hold their time. */
  activities: z.int(),
  /** Spaces that can no longer be booked, with their coming times (kept). */
  spaces: z.array(z.object({ id: z.uuid(), name: z.string(), upcoming: z.int() })),
});
export type BookingSetupEffects = z.infer<typeof BookingSetupEffectsSchema>;

export const BookingSetupResultSchema = z
  .object({
    /** False: nothing was saved, `effects` says what `confirm` would do. */
    saved: z.boolean(),
    effects: BookingSetupEffectsSchema,
    setup: BookingSetupSchema,
  })
  .openapi("BookingSetupResult");
export type BookingSetupResult = z.infer<typeof BookingSetupResultSchema>;

// --- Places and the calendar ---------------------------------------------------

export const BookingSpaceSchema = z
  .object({ id: z.uuid(), name: z.string(), units: z.array(z.int()) })
  .openapi("BookingSpace");
export type BookingSpace = z.infer<typeof BookingSpaceSchema>;

export const BookingPlaceSchema = z
  .object({
    id: z.uuid(),
    locationId: z.uuid(),
    name: z.string(),
    unitCount: z.int(),
    slotMinutes: z.int(),
    membersMayRent: z.boolean(),
    freeCancelDays: z.int(),
    spaces: z.array(BookingSpaceSchema),
  })
  .openapi("BookingPlace");
export type BookingPlace = z.infer<typeof BookingPlaceSchema>;

export const BookingPlaceListSchema = z
  .object({
    timeZone: z.string(),
    items: z.array(BookingPlaceSchema),
    canManage: z.boolean(),
    canDecide: z.boolean(),
    canRead: z.boolean(),
    /** Requests that wait, for those who read them; null for others. */
    waiting: z.int().nullable(),
    /** The groups the caller books for (at most 200). */
    groups: z.array(z.object({ id: z.uuid(), name: z.string() })),
  })
  .openapi("BookingPlaceList");
export type BookingPlaceList = z.infer<typeof BookingPlaceListSchema>;

export const BookingPlaceParamsSchema = z.object({ clubId: z.uuid(), placeId: z.uuid() });

/** Local dates, both included. */
export const BookingCalendarQuerySchema = z.object({ from: z.iso.date(), to: z.iso.date() });
export type BookingCalendarQuery = z.infer<typeof BookingCalendarQuerySchema>;

/**
 * Who a time is taken by, as everyone in the club sees it: the group's name,
 * or only that it is let or blocked. Never a person's name.
 */
const TakenBySchema = z.object({
  /** group, person, none; clients treat a kind they do not know as let. */
  kind: z.string(),
  groupId: z.uuid().nullable(),
  groupName: z.string().nullable(),
});
export type BookingTakenBy = z.infer<typeof TakenBySchema>;

export const BookingCalendarSchema = z
  .object({
    place: BookingPlaceSchema,
    timeZone: z.string(),
    days: z.array(
      z.object({
        date: z.iso.date(),
        /** Null: closed. */
        opens: z.string().nullable(),
        closes: z.string().nullable(),
      }),
    ),
    items: z.array(
      z.object({
        bookingId: z.uuid(),
        /** For those who may read the request. */
        requestId: z.uuid().nullable(),
        space: BookingSpaceSchema,
        startsAt: instant,
        endsAt: instant,
        /** confirmed, or requested (only for those who read or made the request). */
        status: z.string(),
        /** `private`: a person rents, and the reader may not read the request. */
        purpose: z.string(),
        takenBy: TakenBySchema,
      }),
    ),
    /** Activities at the place without a booking: they do not hold their time. */
    unbooked: z.array(
      z.object({
        /** For those who read the club's activities. */
        activityId: z.uuid().nullable(),
        startsAt: instant,
        endsAt: instant,
      }),
    ),
  })
  .openapi("BookingCalendar");
export type BookingCalendar = z.infer<typeof BookingCalendarSchema>;

// --- Asking --------------------------------------------------------------------

/** A time in the club's local time, once or every week until a date. */
const when = {
  date: z.iso.date(),
  startTime: clock,
  endTime: endClock,
  repeatUntil: z.iso.date().nullish(),
  /** Dates of the series that are left out. */
  skipDates: z.array(z.iso.date()).max(BOOKING_LIMITS.times).optional(),
};
export interface BookingWhen {
  date: string;
  startTime: string;
  endTime: string;
  repeatUntil?: string | null | undefined;
  skipDates?: readonly string[] | undefined;
}

export const BookingCheckInputSchema = z
  .object({
    spaceId: z.uuid(),
    ...when,
    /** Who it is for: a private renter's time has the place's buffer around it. */
    renter: z.enum(BOOKING_RENTER_KINDS).default("group"),
  })
  .strict()
  .openapi("BookingCheckInput");
export type BookingCheckInput = z.input<typeof BookingCheckInputSchema>;

const CollisionSchema = z.object({
  startsAt: instant,
  endsAt: instant,
  spaceName: z.string(),
  takenBy: TakenBySchema,
});
export type BookingCollision = z.infer<typeof CollisionSchema>;

export const BookingCheckSchema = z
  .object({
    /** Why the place's rules refuse it (an error code), whatever is free; null: they do not. */
    problem: z.string().nullable(),
    /** A group is confirmed at once when every time is free. */
    direct: z.boolean(),
    times: z.array(
      z.object({
        date: z.iso.date(),
        startsAt: instant,
        endsAt: instant,
        free: z.boolean(),
        /** What is in the way. */
        collisions: z.array(CollisionSchema),
      }),
    ),
    /** The nearest free times the day of the first time that is taken. */
    suggestions: z.array(
      z.object({
        spaceId: z.uuid(),
        spaceName: z.string(),
        date: z.iso.date(),
        startTime: z.string(),
        endTime: z.string(),
      }),
    ),
  })
  .openapi("BookingCheck");
export type BookingCheck = z.infer<typeof BookingCheckSchema>;

const request = {
  spaceId: z.uuid(),
  purpose: z.enum(BOOKING_PURPOSES),
  /** Read by the renter and those who decide. */
  note: text(500).nullish(),
  ...when,
};
export const CreateGroupBookingRequestSchema = z
  .object(request)
  .strict()
  .openapi("CreateGroupBookingRequest");
export type CreateGroupBookingRequestInput = z.input<typeof CreateGroupBookingRequestSchema>;

export const CreateBookingRequestSchema = z
  .object({
    /** For oneself, or (those who decide) a blocked time. */
    renter: z.enum(["me", "none"]),
    ...request,
  })
  .strict()
  .openapi("CreateBookingRequest");
export type CreateBookingRequestInput = z.input<typeof CreateBookingRequestSchema>;

export const DecideBookingRequestSchema = z
  .object({
    /** Every time (409 space_taken when one is not free), only the free ones, or none. */
    decision: z.enum(["approve", "approve_free", "decline"]),
    /** Read by the renter; needed to decline. */
    reason: text(500).nullish(),
  })
  .strict()
  .refine((v) => v.decision !== "decline" || Boolean(v.reason), {
    path: ["reason"],
    message: "required",
  })
  .openapi("DecideBookingRequest");
export type DecideBookingRequestInput = z.input<typeof DecideBookingRequestSchema>;

export const CancelBookingSchema = z.object({}).strict().openapi("CancelBooking");

// --- Requests ------------------------------------------------------------------

const summary = {
  id: z.uuid(),
  clubId: z.uuid(),
  timeZone: z.string(),
  place: z.object({ id: z.uuid(), name: z.string() }),
  space: z.object({ id: z.uuid(), name: z.string() }),
  takenBy: TakenBySchema,
  /** The private renter, for themselves and those who may see who rents. */
  renter: PersonSummarySchema.nullable(),
  /** Who asked, for the renter's side and those who decide. */
  requestedBy: PersonSummarySchema.nullable(),
  purpose: z.string(),
  status: z.string(),
  firstStartsAt: instant,
  lastEndsAt: instant,
  /** How many times it is for, and how many of them are booked. */
  times: z.int(),
  confirmed: z.int(),
  createdAt: instant,
  decidedAt: instant.nullable(),
};
export const BookingRequestSummarySchema = z.object(summary).openapi("BookingRequestSummary");
export type BookingRequestSummary = z.infer<typeof BookingRequestSummarySchema>;

export const BookingRequestSchema = z
  .object({
    ...summary,
    note: z.string().nullable(),
    reason: z.string().nullable(),
    bookings: z.array(
      z.object({
        id: z.uuid(),
        startsAt: instant,
        endsAt: instant,
        status: z.string(),
        /** What is in the way, while the request waits. */
        collisions: z.array(CollisionSchema),
        canCancel: z.boolean(),
        /** Cancelling is free until then. */
        freeUntil: instant,
      }),
    ),
    canDecide: z.boolean(),
    /** Withdraw the request, or cancel all its coming times. */
    canCancel: z.boolean(),
  })
  .openapi("BookingRequest");
export type BookingRequest = z.infer<typeof BookingRequestSchema>;

export const BookingRequestPageSchema = z
  .object({ items: z.array(BookingRequestSummarySchema), nextCursor: z.uuid().nullable() })
  .openapi("BookingRequestPage");
export type BookingRequestPage = z.infer<typeof BookingRequestPageSchema>;

export const BookingRequestQuerySchema = PageQuerySchema.extend({
  limit: z.coerce.number().int().min(1).max(50).default(25),
  status: z.enum(BOOKING_REQUEST_STATUSES).optional(),
});
export type BookingRequestQuery = z.infer<typeof BookingRequestQuerySchema>;
export const MyBookingRequestQuerySchema = BookingRequestQuerySchema.omit({ status: true });
export type MyBookingRequestQuery = z.infer<typeof MyBookingRequestQuerySchema>;

export const BookingRequestParamsSchema = z.object({ bookingRequestId: z.uuid() });
export const BookingParamsSchema = z.object({ bookingId: z.uuid() });

// --- The rules -------------------------------------------------------------------

export interface BookingTime {
  /** The local date. */
  date: string;
  startsAt: Date;
  endsAt: Date;
}

export class BookingWhenError extends Error {
  readonly code: "invalid_recurrence" | "nonexistent_local_time" | "booking_too_many_times";

  constructor(code: BookingWhenError["code"]) {
    super(code);
    this.name = "BookingWhenError";
    this.code = code;
  }
}

/**
 * The times of a request, once or weekly, in the club's time zone. Both the
 * start and the end keep their local time over a daylight-saving change (a
 * night booking is then an hour longer or shorter); a local time that the
 * spring change skips is refused.
 */
export function bookingTimes(input: BookingWhen, timeZone: string): BookingTime[] {
  const until = input.repeatUntil ?? input.date;
  if (until < input.date || input.endTime <= input.startTime) {
    throw new BookingWhenError("invalid_recurrence");
  }
  const skip = new Set(input.skipDates ?? []);
  const times: BookingTime[] = [];
  for (let date = input.date; date <= until; date = addDays(date, 7)) {
    if (skip.has(date)) continue;
    if (times.length >= BOOKING_LIMITS.times) throw new BookingWhenError("booking_too_many_times");
    const startsAt = zonedTime(date, input.startTime, timeZone);
    const endsAt = zonedTime(date, input.endTime, timeZone);
    if (!startsAt || !endsAt) throw new BookingWhenError("nonexistent_local_time");
    times.push({ date, startsAt, endsAt });
  }
  if (times.length === 0) throw new BookingWhenError("invalid_recurrence");
  return times;
}

/** When a place is open on a date, or null when it is closed. */
export function openingOn(
  hours: BookingHours,
  date: string,
): { opens: string; closes: string } | null {
  const special = hours.dates.find((h) => h.date === date);
  if (special) {
    return special.opens !== null && special.closes !== null
      ? { opens: special.opens, closes: special.closes }
      : null;
  }
  const weekday = isoWeekday(date);
  const usual = hours.weekly.find((h) => h.weekday === weekday);
  return usual ? { opens: usual.opens, closes: usual.closes } : null;
}

export interface BookingRules {
  slotMinutes: number;
  maxDaysAhead: number;
  minHoursBefore: number;
  hours: BookingHours;
}

export type BookingRuleProblem =
  | "booking_past"
  | "booking_step"
  | "booking_lead_time"
  | "booking_horizon"
  | "booking_outside_hours";

const minuteOf = (time: string) => Number(time.slice(3, 5));
/** The local time an instant ends on `date`: midnight after it is 24:00; null on a later day. */
function endOn(date: string, instant_: Date, timeZone: string): string | null {
  const day = localDate(instant_, timeZone);
  const time = localTime(instant_, timeZone);
  if (day === date) return time;
  return day === addDays(date, 1) && time === "00:00" ? "24:00" : null;
}

/** The first of the place's rules that a request breaks. Whoever decides may book past them. */
export function bookingRuleProblem(
  times: readonly BookingTime[],
  place: BookingRules,
  options: { now: Date; timeZone: string },
): BookingRuleProblem | null {
  const { now, timeZone } = options;
  if (times.some((t) => t.startsAt <= now)) return "booking_past";
  const last = addDays(localDate(now, timeZone), place.maxDaysAhead);
  const earliest = now.getTime() + place.minHoursBefore * 3_600_000;
  for (const time of times) {
    const start = localTime(time.startsAt, timeZone);
    const end = endOn(time.date, time.endsAt, timeZone);
    if (minuteOf(start) % place.slotMinutes || (end && minuteOf(end) % place.slotMinutes)) {
      return "booking_step";
    }
    if (time.startsAt.getTime() < earliest) return "booking_lead_time";
    if (time.date > last) return "booking_horizon";
    const open = openingOn(place.hours, time.date);
    if (!open || !end || start < open.opens || end > open.closes) return "booking_outside_hours";
  }
  return null;
}

/** Whether two spaces collide: they share a unit. */
export const spacesCollide = (a: readonly number[], b: readonly number[]): boolean =>
  a.some((unit) => b.includes(unit));

const clockOf = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + minuteOf(time);

export interface BookingSuggestion {
  spaceId: string;
  spaceName: string;
  date: string;
  startTime: string;
  endTime: string;
}

/**
 * The nearest free times of the same length on the same day, the asked
 * space first and then the others: at most one per space, the nearest first.
 */
export function suggestBookingTimes(input: {
  wanted: { spaceId: string; date: string; startTime: string; endTime: string };
  spaces: readonly BookingSpace[];
  busy: readonly { unit: number; startsAt: Date; endsAt: Date }[];
  open: { opens: string; closes: string } | null;
  slotMinutes: number;
  bufferMinutes: number;
  earliest: Date;
  timeZone: string;
}): BookingSuggestion[] {
  const { wanted, open, slotMinutes: slot, timeZone } = input;
  if (!open) return [];
  const start = minutesOf(wanted.startTime);
  const length = minutesOf(wanted.endTime) - start;
  const instants = new Map<number, number | null>();
  const at = (minutes: number) => {
    let value = instants.get(minutes);
    if (value === undefined) {
      value = zonedTime(wanted.date, clockOf(minutes), timeZone)?.getTime() ?? null;
      instants.set(minutes, value);
    }
    return value;
  };
  const buffer = input.bufferMinutes * 60_000;
  const candidates: number[] = [];
  const last = minutesOf(open.closes) - length;
  for (let m = Math.ceil(minutesOf(open.opens) / slot) * slot; m <= last; m += slot) {
    candidates.push(m);
  }
  candidates.sort((a, b) => Math.abs(a - start) - Math.abs(b - start) || a - b);
  const found = input.spaces.flatMap((space, order) => {
    const busy = input.busy.filter((b) => space.units.includes(b.unit));
    const minutes = candidates.find((m) => {
      const from = at(m);
      const to = at(m + length);
      if (from === null || to === null || from < input.earliest.getTime()) return false;
      return !busy.some(
        (b) => b.startsAt.getTime() < to + buffer && b.endsAt.getTime() > from - buffer,
      );
    });
    return minutes === undefined
      ? []
      : [{ space, minutes, order: space.id === wanted.spaceId ? -1 : order }];
  });
  return found
    .sort((a, b) => Math.abs(a.minutes - start) - Math.abs(b.minutes - start) || a.order - b.order)
    .slice(0, BOOKING_LIMITS.suggestions)
    .map(({ space, minutes }) => ({
      spaceId: space.id,
      spaceName: space.name,
      date: wanted.date,
      startTime: clockOf(minutes),
      endTime: clockOf(minutes + length),
    }));
}

/** Until when cancelling a time is free. */
export const freeCancellationUntil = (startsAt: Date, freeCancelDays: number): Date =>
  new Date(startsAt.getTime() - freeCancelDays * 86_400_000);
