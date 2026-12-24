// SPDX-License-Identifier: AGPL-3.0-only
// Facility booking (P3.15 part A, ADR 0079): bookable places, their
// calendar, requests and decisions.
//
// - A place's units are taken by confirmed bookings only
//   (booking_occupancies, whose exclusion constraint makes a double booking
//   impossible). Writers of a place also take turns (lockPlace), so that the
//   one who comes second is told what is in the way; a race that still
//   reaches the constraint is the same `space_taken`.
// - Locks in one order: the request, then the place.
// - The place's rules (steps, lead time, horizon, opening hours) bind
//   everyone but those who decide. Nobody books the past.
// - Who may do what is the controllers' (policies); `BookingAccess` says what
//   the caller may see and whether they decide.
//
// Parts C-F attach here: `createInTx` takes activities, a series and a
// programme (C); customers are a renter kind and prices a step of `createInTx`
// and `decide` (B, E); a place owned by another system decides elsewhere (D).

import { ageOn, getCountryPack, isSupportedCountry } from "@laganda/country-packs";
import {
  type ActorContext,
  audit,
  type Database,
  databaseError,
  isExclusionViolation,
  outbox,
  sql,
  type TenantContext,
  type Tx,
} from "@laganda/db";
import {
  addDays,
  BOOKING_LIMITS,
  BOOKING_REMINDER_DAYS,
  type BookingCheckInput,
  BookingCheckInputSchema,
  type BookingHours,
  type BookingPurpose,
  type BookingRenterKind,
  type BookingRequestStatus,
  bookingRuleProblem,
  type BookingSetup,
  type BookingSetupResult,
  type BookingSuggestion,
  type BookingTime,
  bookingTimes,
  type BookingWhen,
  BookingWhenError,
  type CreateBookingRequestInput,
  CreateBookingRequestSchema,
  type CreateGroupBookingRequestInput,
  CreateGroupBookingRequestSchema,
  type DecideBookingRequestInput,
  DecideBookingRequestSchema,
  freeCancellationUntil,
  isoWeekday,
  openingOn,
  suggestBookingTimes,
  type UpdateBookingSetupInput,
  UpdateBookingSetupSchema,
  uuidv7,
  zonedTime,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import type { ActivitiesService } from "../activities/index.ts";
import type { ClubsService } from "../clubs/index.ts";
import type { PeopleService } from "../people/index.ts";
import * as repo from "./bookings.repository.ts";

export type {
  BookableGroups,
  CalendarRow,
  CollisionRow,
  PlaceRow,
  RequestRow,
} from "./bookings.repository.ts";

const JOB = "bookings:due";
const MAX_PAGE = 50;
const DAY = 86_400_000;

/** What the caller may do with the club's bookings (from their permissions). */
export interface BookingAccess {
  /** Decides: books at once, past the rules, and blocks times. */
  decide: boolean;
}

const DEFAULTS: repo.PlaceSettings = {
  active: false,
  unitCount: 1,
  slotMinutes: 30,
  maxDaysAhead: 400,
  minHoursBefore: 0,
  bufferMinutes: 0,
  freeCancelDays: 7,
  directFor: "none",
  directWeekdays: [1, 2, 3, 4, 5, 6, 7],
  membersMayRent: false,
};
const NO_HOURS: BookingHours = { weekly: [], dates: [] };

export interface RequestDetail {
  place: repo.PlaceRow;
  request: repo.RequestRow;
  bookings: (repo.BookingRow & { collisions: repo.CollisionRow[]; freeUntil: Date })[];
}

export interface CheckResult {
  problem: string | null;
  direct: boolean;
  times: (BookingTime & { collisions: repo.CollisionRow[] })[];
  suggestions: BookingSuggestion[];
}

export interface NewBookingRequest {
  spaceId: string;
  renter:
    { kind: "group"; groupId: string } | { kind: "person"; personId: string } | { kind: "none" };
  purpose: BookingPurpose;
  note: string | null;
  times: readonly (BookingTime & { activityId?: string | null })[];
  seriesId?: string | null;
  programmeId?: string | null;
}

export class BookingsService {
  private readonly db: Database;
  private readonly deps: {
    activities: Pick<ActivitiesService, "activitiesAtLocationsInTx" | "findLocationsInTx">;
    clubs: Pick<ClubsService, "getClubInTx">;
    people: Pick<PeopleService, "birthDatesInTx">;
  };
  private readonly now: () => Date;

  constructor(db: Database, deps: BookingsService["deps"], options: { now?: () => Date } = {}) {
    this.db = db;
    this.deps = deps;
    this.now = options.now ?? (() => new Date());
  }

  // --- Setup ------------------------------------------------------------------------

  setup(context: TenantContext, locationId: string): Promise<BookingSetup> {
    return this.db.withTenant(context, (tx) => this.setupInTx(tx, context.clubId, locationId));
  }

  private async setupInTx(tx: Tx, clubId: string, locationId: string): Promise<BookingSetup> {
    const [location] = await this.deps.activities.findLocationsInTx(tx, [locationId]);
    if (location?.clubId !== clubId) throw new DomainError("not_found");
    const place = await repo.placeOfLocation(tx, clubId, locationId);
    const upcoming = place ? await repo.upcomingBySpace(tx, place.id, this.now()) : null;
    const timeZone = place?.timeZone ?? (await this.deps.clubs.getClubInTx(tx, clubId)).timeZone;
    const s = place ?? DEFAULTS;
    return {
      placeId: place?.id ?? null,
      location: { id: locationId, name: location.name, archived: location.archivedAt !== null },
      timeZone,
      active: s.active,
      unitCount: s.unitCount,
      slotMinutes: s.slotMinutes,
      maxDaysAhead: s.maxDaysAhead,
      minHoursBefore: s.minHoursBefore,
      bufferMinutes: s.bufferMinutes,
      freeCancelDays: s.freeCancelDays,
      directFor: s.directFor,
      directWeekdays: s.directWeekdays,
      membersMayRent: s.membersMayRent,
      spaces: (place?.spaces ?? []).map((space) => ({
        ...space,
        upcoming: upcoming?.get(space.id) ?? 0,
      })),
      hours: place?.hours ?? NO_HOURS,
    };
  }

  /**
   * Saves a place's setup as a whole. When it affects something that is
   * planned (activities at a place that becomes bookable, spaces with coming
   * times that go), nothing is saved until it is confirmed. `ids`: the demo
   * seed's fixed IDs, by space name.
   */
  updateSetup(
    context: TenantContext,
    locationId: string,
    input: UpdateBookingSetupInput,
    ids: { placeId?: string; spaces?: Readonly<Record<string, string>> } = {},
  ): Promise<BookingSetupResult> {
    const { confirm, hours, spaces, ...settings } = parseInput(UpdateBookingSetupSchema, input);
    const { clubId } = context;
    return this.db.withTenant(context, async (tx) => {
      const [location] = await this.deps.activities.findLocationsInTx(tx, [locationId]);
      if (location?.clubId !== clubId) throw new DomainError("not_found");
      if (location.archivedAt && settings.active) throw new DomainError("booking_place_off");
      const found = await repo.placeOfLocation(tx, clubId, locationId);
      if (found) await repo.lockPlace(tx, clubId, { id: found.id });
      const current = found ? await repo.placeOfLocation(tx, clubId, locationId) : null;
      const known = new Map((current?.spaces ?? []).map((s) => [s.id, s]));
      if (spaces.some((s) => s.id !== undefined && !known.has(s.id))) {
        throw new DomainError("not_found");
      }
      const upcoming = current
        ? await repo.upcomingBySpace(tx, current.id, this.now())
        : new Map<string, number>();
      const unitsOf = (units: readonly number[]) => [...new Set(units)].sort((a, b) => a - b);
      const kept = spaces.flatMap((s, i) =>
        s.id === undefined
          ? []
          : [{ id: s.id, name: s.name, units: unitsOf(s.units), sortOrder: i }],
      );
      for (const space of kept) {
        const before = unitsOf(known.get(space.id)!.units);
        if (before.join() !== space.units.join() && upcoming.get(space.id)) {
          throw new DomainError("booking_space_in_use");
        }
      }
      const keptIds = new Set(kept.map((s) => s.id));
      const gone = [...known.values()].filter((s) => !keptIds.has(s.id));
      const affected = (settings.active ? gone : current?.active ? [...known.values()] : gone)
        .map((s) => ({ id: s.id, name: s.name, upcoming: upcoming.get(s.id) ?? 0 }))
        .filter((s) => s.upcoming > 0);
      let activities = 0;
      if (settings.active && !current?.active) {
        const from = this.now();
        const to = new Date(from.getTime() + settings.maxDaysAhead * DAY);
        const at = await this.deps.activities.activitiesAtLocationsInTx(tx, clubId, [locationId], {
          from,
          to,
        });
        const booked = await repo.bookedActivities(
          tx,
          at.map((a) => a.id),
        );
        activities = at.filter((a) => !booked.has(a.id)).length;
      }
      const effects = { activities, spaces: affected };
      if (!confirm && (activities > 0 || affected.length > 0)) {
        return { saved: false, effects, setup: await this.setupInTx(tx, clubId, locationId) };
      }

      const placeId = current?.id ?? ids.placeId ?? uuidv7();
      const values: repo.PlaceSettings = {
        ...settings,
        directWeekdays: unitsOf(settings.directWeekdays),
      };
      if (current) await repo.updatePlace(tx, placeId, values);
      else await repo.insertPlace(tx, clubId, placeId, locationId, values);
      if (gone.length > 0) {
        await repo.archiveSpaces(
          tx,
          gone.map((s) => s.id),
        );
      }
      await repo.updateSpaces(tx, kept);
      await repo.insertSpaces(
        tx,
        clubId,
        placeId,
        spaces.flatMap((s, i) =>
          s.id === undefined
            ? [
                {
                  id: ids.spaces?.[s.name] ?? uuidv7(),
                  name: s.name,
                  units: unitsOf(s.units),
                  sortOrder: i,
                },
              ]
            : [],
        ),
      );
      await repo.replaceHours(tx, clubId, placeId, hours);
      await audit.record(tx, {
        action: current ? "booking_place.changed" : "booking_place.enabled",
        resourceType: "booking_place",
        resourceId: placeId,
      });
      return { saved: true, effects, setup: await this.setupInTx(tx, clubId, locationId) };
    });
  }

  // --- Places and the calendar --------------------------------------------------------

  places(
    context: TenantContext,
    options: { waiting: boolean; groups: repo.BookableGroups },
  ): Promise<{
    timeZone: string;
    items: repo.PlaceRow[];
    waiting: number | null;
    groups: { id: string; name: string }[];
  }> {
    return this.db.withTenant(context, async (tx) => {
      const items = await repo.openPlaces(tx, context.clubId);
      return {
        items,
        timeZone:
          items[0]?.timeZone ?? (await this.deps.clubs.getClubInTx(tx, context.clubId)).timeZone,
        waiting: options.waiting ? await repo.waitingCount(tx, context.clubId) : null,
        groups: await repo.bookableGroups(tx, context.clubId, options.groups),
      };
    });
  }

  calendar(
    context: TenantContext,
    placeId: string,
    range: { from: string; to: string },
  ): Promise<{
    place: repo.PlaceRow;
    days: { date: string; opens: string | null; closes: string | null }[];
    items: repo.CalendarRow[];
    unbooked: { id: string; startsAt: Date; endsAt: Date }[];
  }> {
    const { from, to } = range;
    if (to < from || to >= addDays(from, BOOKING_LIMITS.calendarDays)) {
      throw new DomainError("invalid_input");
    }
    return this.db.withTenant(context, async (tx) => {
      const place = await repo.placeById(tx, context.clubId, placeId);
      if (!place) throw new DomainError("not_found");
      if (!place.open) throw new DomainError("booking_place_off");
      const span = this.dayRange(from, to, place.timeZone);
      const items = await repo.calendar(tx, placeId, span);
      const booked = new Set(items.map((i) => i.activityId));
      const activities = await this.deps.activities.activitiesAtLocationsInTx(
        tx,
        context.clubId,
        [place.locationId],
        span,
      );
      const days = [];
      for (let date = from; date <= to; date = addDays(date, 1)) {
        const open = openingOn(place.hours, date);
        days.push({ date, opens: open?.opens ?? null, closes: open?.closes ?? null });
      }
      return { place, days, items, unbooked: activities.filter((a) => !booked.has(a.id)) };
    });
  }

  /** Local days, both included, as instants (midnight always exists in the club's zones, or the hour after). */
  private dayRange(from: string, to: string, timeZone: string): { from: Date; to: Date } {
    const midnight = (date: string) =>
      zonedTime(date, "00:00", timeZone) ?? zonedTime(date, "01:00", timeZone)!;
    return { from: midnight(from), to: midnight(addDays(to, 1)) };
  }

  // --- Checking and asking ----------------------------------------------------------------

  /** What a request would meet; writes nothing. */
  check(
    context: TenantContext,
    input: BookingCheckInput,
    access: BookingAccess,
  ): Promise<CheckResult> {
    const data = parseInput(BookingCheckInputSchema, input);
    return this.db.withTenant(context, async (tx) => {
      const place = await this.bookablePlace(tx, context.clubId, data.spaceId);
      const space = place.spaces.find((s) => s.id === data.spaceId)!;
      const times = this.expand(data, place.timeZone);
      const buffer = this.buffer(place, data.renter);
      const taken = await this.collide(tx, place.id, space.units, times, buffer);
      const problem =
        this.ruleProblem(place, times, access) ??
        (data.renter === "person" && !place.membersMayRent && !access.decide
          ? "booking_rent_off"
          : data.renter === "none" && !access.decide
            ? "booking_not_allowed"
            : null);
      const first = times.find((_, i) => taken.has(i));
      let suggestions: BookingSuggestion[] = [];
      if (first) {
        // The buffer reaches outside the day.
        const day = this.dayRange(addDays(first.date, -1), addDays(first.date, 1), place.timeZone);
        suggestions = suggestBookingTimes({
          wanted: { ...data, date: first.date },
          spaces: place.spaces,
          busy: await repo.busy(tx, place.id, place.unitCount, day),
          open: openingOn(place.hours, first.date),
          slotMinutes: place.slotMinutes,
          bufferMinutes: buffer,
          earliest: new Date(this.now().getTime() + place.minHoursBefore * 3_600_000),
          timeZone: place.timeZone,
        });
      }
      return {
        problem,
        direct:
          problem === null &&
          data.renter !== "person" &&
          (access.decide || (data.renter === "group" && this.isDirect(place, times))),
        times: times.map((t, i) => ({ ...t, collisions: taken.get(i) ?? [] })),
        suggestions,
      };
    });
  }

  requestForGroup(
    context: TenantContext,
    groupId: string,
    input: CreateGroupBookingRequestInput,
    access: BookingAccess,
    options: { id?: string } = {},
  ): Promise<RequestDetail> {
    const data = parseInput(CreateGroupBookingRequestSchema, input);
    return this.request(context, data, { kind: "group", groupId }, access, options);
  }

  requestForClub(
    context: TenantContext,
    input: CreateBookingRequestInput,
    access: BookingAccess,
    options: { id?: string } = {},
  ): Promise<RequestDetail> {
    const data = parseInput(CreateBookingRequestSchema, input);
    return this.request(
      context,
      data,
      data.renter === "me"
        ? { kind: "person", personId: actorPersonId(context) }
        : { kind: "none" },
      access,
      options,
    );
  }

  private request(
    context: TenantContext,
    data: BookingWhen & {
      spaceId: string;
      purpose: BookingPurpose;
      note?: string | null | undefined;
    },
    renter: NewBookingRequest["renter"],
    access: BookingAccess,
    options: { id?: string },
  ): Promise<RequestDetail> {
    return this.write(context, async (tx) => {
      await repo.lockPlace(tx, context.clubId, { spaceId: data.spaceId });
      const place = await this.bookablePlace(tx, context.clubId, data.spaceId);
      const { id } = await this.createInTx(
        tx,
        context,
        place,
        {
          spaceId: data.spaceId,
          renter,
          purpose: data.purpose,
          note: data.note ?? null,
          times: this.expand(data, place.timeZone),
        },
        access,
        options,
      );
      return this.detailInTx(tx, context.clubId, id);
    });
  }

  /**
   * A request with its times, in the caller's transaction, for a locked
   * place. Confirmed at once when the place lets groups book directly (or
   * the caller decides) and every time is free; otherwise it waits. A
   * blocked time never waits: it is free or refused.
   */
  private async createInTx(
    tx: Tx,
    context: TenantContext,
    place: repo.PlaceRow,
    input: NewBookingRequest,
    access: BookingAccess,
    options: { id?: string } = {},
  ): Promise<{ id: string; status: BookingRequestStatus }> {
    const { renter, times } = input;
    const { clubId } = context;
    const problem = this.ruleProblem(place, times, access);
    if (problem) throw new DomainError(problem);
    if (renter.kind === "none" && !access.decide) throw new DomainError("booking_not_allowed");
    if (renter.kind === "group" && !(await repo.groupInUse(tx, clubId, renter.groupId))) {
      throw new DomainError("group_archived");
    }
    if (renter.kind === "person") {
      if (!place.membersMayRent && !access.decide) throw new DomainError("booking_rent_off");
      await this.requireAdult(tx, renter.personId, place.country);
    }
    const id = options.id ?? uuidv7();
    const bookings = times.map((t) => ({
      id: uuidv7(),
      startsAt: t.startsAt,
      endsAt: t.endsAt,
      activityId: t.activityId ?? null,
    }));
    await repo.insertRequest(tx, {
      id,
      clubId,
      placeId: place.id,
      spaceId: input.spaceId,
      renterKind: renter.kind,
      groupId: renter.kind === "group" ? renter.groupId : null,
      renterPersonId: renter.kind === "person" ? renter.personId : null,
      seriesId: input.seriesId ?? null,
      programmeId: input.programmeId ?? null,
      purpose: input.purpose,
      note: input.note,
      requestedByPersonId: context.personId ?? null,
      bookings,
    });
    await audit.record(tx, {
      action: "booking_request.created",
      resourceType: "booking_request",
      resourceId: id,
    });
    // Someone who decides does not answer their own rental in passing.
    const direct =
      renter.kind !== "person" &&
      (access.decide || (renter.kind === "group" && this.isDirect(place, times)));
    if (direct) {
      const buffer = this.buffer(place, renter.kind);
      const units = place.spaces.find((s) => s.id === input.spaceId)!.units;
      const free = (await this.collide(tx, place.id, units, times, buffer)).size === 0;
      if (free) {
        await repo.confirm(
          tx,
          bookings.map((b) => b.id),
          buffer,
        );
        await repo.setStatus(tx, id, "approved", {
          by: access.decide ? (context.personId ?? null) : null,
          reason: null,
        });
        await audit.record(tx, {
          action: "booking_request.approved",
          resourceType: "booking_request",
          resourceId: id,
        });
        return { id, status: "approved" };
      }
      if (renter.kind === "none") throw new DomainError("space_taken");
    }
    await outbox.publish(tx, "booking_request.created", { clubId, requestId: id });
    return { id, status: "requested" };
  }

  // --- Requests ---------------------------------------------------------------------------

  requests(
    context: TenantContext,
    filter: { status?: BookingRequestStatus | undefined; groupId?: string },
    page: { cursor?: string | undefined; limit: number },
  ): Promise<{ items: repo.RequestRow[]; nextCursor: string | null }> {
    const { clubId } = context;
    const where = sql`r.club_id = ${clubId}
      AND ${filter.groupId ? sql`r.group_id = ${filter.groupId}` : sql`true`}
      AND ${filter.status ? sql`r.status = ${filter.status}` : sql`true`}`;
    return this.db.withTenant(context, (tx) => this.page(tx, where, page));
  }

  /** The caller's own rentals, in every club. */
  myRequests(
    context: ActorContext,
    page: { cursor?: string | undefined; limit: number },
  ): Promise<{ items: repo.RequestRow[]; nextCursor: string | null }> {
    const me = actorPersonId(context);
    return this.db.withActor(context, (tx) => this.page(tx, sql`r.renter_person_id = ${me}`, page));
  }

  private async page(
    tx: Tx,
    where: ReturnType<typeof sql>,
    page: { cursor?: string | undefined; limit: number },
  ): Promise<{ items: repo.RequestRow[]; nextCursor: string | null }> {
    const limit = Math.min(page.limit, MAX_PAGE);
    const rows = await repo.requests(tx, where, { cursor: page.cursor, limit: limit + 1 });
    const items = rows.slice(0, limit);
    return { items, nextCursor: rows.length > limit ? items.at(-1)!.id : null };
  }

  getRequest(context: TenantContext, id: string): Promise<RequestDetail> {
    return this.db.withTenant(context, (tx) => this.detailInTx(tx, context.clubId, id));
  }

  private async detailInTx(tx: Tx, clubId: string, id: string): Promise<RequestDetail> {
    const request = await repo.requestById(tx, clubId, id);
    if (!request) throw new DomainError("not_found");
    const place = (await repo.placeById(tx, clubId, request.placeId))!;
    const bookings = await repo.bookingsOf(tx, id);
    const waiting = bookings.filter((b) => b.status === "requested");
    const taken = await this.collide(
      tx,
      place.id,
      request.units,
      waiting,
      this.buffer(place, request.takenBy.kind as BookingRenterKind),
    );
    const collisions = new Map(waiting.map((b, i) => [b.id, taken.get(i) ?? []]));
    return {
      place,
      request,
      bookings: bookings.map((b) => ({
        ...b,
        collisions: collisions.get(b.id) ?? [],
        freeUntil: freeCancellationUntil(b.startsAt, place.freeCancelDays),
      })),
    };
  }

  /**
   * Approves every time, approves those that are free (the rest are
   * declined), or declines. A time that is taken is `space_taken`, also when
   * someone else's approval came first.
   */
  decide(
    context: TenantContext,
    id: string,
    input: DecideBookingRequestInput,
  ): Promise<RequestDetail> {
    const { decision, reason } = parseInput(DecideBookingRequestSchema, input);
    const { clubId } = context;
    return this.write(context, async (tx) => {
      const request = await repo.lockRequest(tx, clubId, id);
      if (!request) throw new DomainError("not_found");
      if (request.status !== "requested") throw new DomainError("booking_request_decided");
      let status: BookingRequestStatus = "declined";
      if (decision !== "decline") {
        // The first time has passed: the job expires the request.
        if (request.firstStartsAt <= this.now()) throw new DomainError("booking_past");
        await repo.lockPlace(tx, clubId, { id: request.placeId });
        const { place, bookings } = await this.detailInTx(tx, clubId, id);
        const waiting = bookings.filter((b) => b.status === "requested");
        const free = waiting.filter((b) => b.collisions.length === 0);
        if (free.length === 0 || (decision === "approve" && free.length < waiting.length)) {
          throw new DomainError("space_taken");
        }
        await repo.confirm(
          tx,
          free.map((b) => b.id),
          this.buffer(place, request.renterKind),
        );
        status = free.length === waiting.length ? "approved" : "partly_approved";
      }
      if (status !== "approved") await repo.declineRest(tx, id);
      await repo.setStatus(tx, id, status, { by: actorPersonId(context), reason: reason ?? null });
      await audit.record(tx, {
        action: `booking_request.${status}`,
        resourceType: "booking_request",
        resourceId: id,
      });
      await outbox.publish(tx, "booking_request.answered", { clubId, requestId: id });
      return this.detailInTx(tx, clubId, id);
    });
  }

  /**
   * Cancels a request's coming times, or one of them. The renter's side
   * cancels late when the free time has passed; those who decide never do.
   * Whoever asked is told when someone else cancels.
   */
  cancel(
    context: TenantContext,
    id: string,
    options: { bookingId?: string; decide: boolean },
  ): Promise<RequestDetail> {
    const { clubId } = context;
    const by = actorPersonId(context);
    return this.write(context, async (tx) => {
      const request = await repo.lockRequest(tx, clubId, id);
      if (!request) throw new DomainError("not_found");
      const now = this.now();
      const { bookings } = await this.detailInTx(tx, clubId, id);
      const live = bookings.filter(
        (b) =>
          (b.status === "requested" || b.status === "confirmed") &&
          b.startsAt > now &&
          (options.bookingId === undefined || b.id === options.bookingId),
      );
      if (live.length === 0) throw new DomainError("booking_ended");
      const cancelled = live.map((b) => ({
        id: b.id,
        late: b.status === "confirmed" && !options.decide && now > b.freeUntil,
      }));
      await repo.cancelBookings(tx, cancelled, by);
      const status = await repo.settle(tx, id);
      if (status === "cancelled") {
        await audit.record(tx, {
          action: "booking_request.cancelled",
          resourceType: "booking_request",
          resourceId: id,
        });
      }
      for (const booking of cancelled) {
        if (status === "cancelled" && !booking.late) continue;
        await audit.record(tx, {
          action: booking.late ? "booking.cancelled_late" : "booking.cancelled",
          resourceType: "booking",
          resourceId: booking.id,
        });
      }
      if (request.renterKind !== "none" && request.requestedByPersonId !== by) {
        await outbox.publish(tx, "booking.cancelled", {
          clubId,
          requestId: id,
          bookingIds: cancelled.map((b) => b.id),
        });
      }
      return this.detailInTx(tx, clubId, id);
    });
  }

  // --- The job -----------------------------------------------------------------------------

  /** Requests to expire or remind of (IDs), across clubs. */
  dueRequests(limit: number): Promise<{ id: string; clubId: string }[]> {
    return this.db.withSystem(JOB, {}, (tx) =>
      repo.dueRequests(tx, this.now(), BOOKING_REMINDER_DAYS, limit),
    );
  }

  /** Expires a request whose first time has come, or reminds those who decide. */
  handleDue(clubId: string, id: string): Promise<void> {
    return this.db.withSystem(JOB, { clubId }, async (tx) => {
      const request = await repo.lockRequest(tx, clubId, id);
      if (request?.status !== "requested") return;
      const kind = await repo.dueKind(tx, id, this.now(), BOOKING_REMINDER_DAYS);
      if (kind === null) return;
      if (kind !== "expire") {
        await repo.markReminded(tx, id, kind);
        await outbox.publish(tx, "booking_request.waiting", {
          clubId,
          requestId: id,
          reminder: kind,
        });
        return;
      }
      await repo.declineRest(tx, id);
      await repo.setStatus(tx, id, "expired");
      await audit.record(tx, {
        action: "booking_request.expired",
        resourceType: "booking_request",
        resourceId: id,
      });
      await outbox.publish(tx, "booking_request.answered", { clubId, requestId: id });
    });
  }

  // --- Internals -----------------------------------------------------------------------------

  /** A write that may lose a race: the constraint, or a deadlock, is `space_taken`. */
  private async write<T>(context: TenantContext, fn: (tx: Tx) => Promise<T>): Promise<T> {
    try {
      return await this.db.withTenant(context, fn);
    } catch (error) {
      if (
        isExclusionViolation(error, "booking_occupancies_free") ||
        databaseError(error)?.code === "40P01"
      ) {
        throw new DomainError("space_taken");
      }
      throw error;
    }
  }

  private async bookablePlace(tx: Tx, clubId: string, spaceId: string): Promise<repo.PlaceRow> {
    const place = await repo.placeOfSpace(tx, clubId, spaceId);
    if (!place) throw new DomainError("not_found");
    if (!place.open) throw new DomainError("booking_place_off");
    return place;
  }

  private expand(when: BookingWhen, timeZone: string): BookingTime[] {
    try {
      return bookingTimes(when, timeZone);
    } catch (error) {
      if (error instanceof BookingWhenError) throw new DomainError(error.code);
      throw error;
    }
  }

  /** The place's rules; whoever decides is only kept from the past. */
  private ruleProblem(
    place: repo.PlaceRow,
    times: readonly BookingTime[],
    access: BookingAccess,
  ): ReturnType<typeof bookingRuleProblem> {
    const now = this.now();
    if (access.decide) return times.some((t) => t.startsAt <= now) ? "booking_past" : null;
    return bookingRuleProblem(times, place, { now, timeZone: place.timeZone });
  }

  private isDirect(place: repo.PlaceRow, times: readonly BookingTime[]): boolean {
    return (
      place.directFor === "groups" &&
      times.every((t) => place.directWeekdays.includes(isoWeekday(t.date)))
    );
  }

  /** Free minutes around those who are not a group of the club (ADR 0079). */
  private buffer(place: repo.PlaceRow, renter: BookingRenterKind): number {
    return renter === "person" ? place.bufferMinutes : 0;
  }

  /** What is in the way, by the index of the time. */
  private async collide(
    tx: Tx,
    placeId: string,
    units: readonly number[],
    times: readonly { startsAt: Date; endsAt: Date }[],
    bufferMinutes: number,
  ): Promise<Map<number, repo.CollisionRow[]>> {
    const buffer = bufferMinutes * 60_000;
    const found = new Map<number, repo.CollisionRow[]>();
    for (const row of await repo.collisions(
      tx,
      placeId,
      units,
      times.map((t) => ({
        startsAt: new Date(t.startsAt.getTime() - buffer),
        endsAt: new Date(t.endsAt.getTime() + buffer),
      })),
    )) {
      const rows = found.get(row.index) ?? [];
      rows.push(row);
      found.set(row.index, rows);
    }
    return found;
  }

  /** Only adults rent for themselves; someone without a birth date is let through to the decision. */
  private async requireAdult(tx: Tx, personId: string, country: string): Promise<void> {
    const birth = (await this.deps.people.birthDatesInTx(tx, [personId])).get(personId) ?? null;
    const adultAge = isSupportedCountry(country) ? getCountryPack(country).ageRules.adultAge : 18;
    if (birth !== null && ageOn(birth, this.now()) < adultAge) {
      throw new DomainError("booking_adults_only");
    }
  }
}
