// SPDX-License-Identifier: AGPL-3.0-only
// Facility booking (P3.15 part A, ADR 0079): a place's setup, its calendar,
// checks, requests and decisions. The `facility_booking` feature; answering
// what one has already asked for (reading and cancelling) works without it.
// A person who rents, or who asked, goes through the PersonPresenter and
// only to those who may see it (ADR 0079 decision 11); the calendar never
// names a person.

import {
  type BookingCalendar,
  type BookingCalendarQuery,
  BookingCalendarQuerySchema,
  BookingCalendarSchema,
  type BookingCheck,
  type BookingCheckInput,
  BookingCheckInputSchema,
  BookingCheckSchema,
  type BookingCollision,
  BookingParamsSchema,
  type BookingPlace,
  type BookingPlaceList,
  BookingPlaceListSchema,
  BookingPlaceParamsSchema,
  type BookingRequest,
  type BookingRequestPage,
  BookingRequestPageSchema,
  BookingRequestParamsSchema,
  type BookingRequestQuery,
  BookingRequestQuerySchema,
  BookingRequestSchema,
  type BookingRequestSummary,
  type BookingSetup,
  type BookingSetupResult,
  BookingSetupResultSchema,
  BookingSetupSchema,
  CancelBookingSchema,
  ClubParamsSchema,
  type CreateBookingRequestInput,
  CreateBookingRequestSchema,
  type CreateGroupBookingRequestInput,
  CreateGroupBookingRequestSchema,
  type DecideBookingRequestInput,
  DecideBookingRequestSchema,
  GroupParamsSchema,
  type MyBookingRequestQuery,
  MyBookingRequestQuerySchema,
  type PersonSummary,
  type UpdateBookingSetupInput,
  UpdateBookingSetupSchema,
  z,
} from "@laganda/shared";
import { Body, Controller, Param, Query } from "@nestjs/common";

import { Endpoint } from "../../platform/http/endpoint.ts";
import {
  canManageGroupActivities,
  canReadBookings,
  CurrentAuthorization,
  isBookingRenter,
  PersonPresenter,
  type RequestAuthorization,
  resourceOf,
  seesPrivateRenters,
  tenantContext,
} from "../authorization/index.ts";
import { RequiresEntitlement } from "../entitlements/index.ts";
import { PeopleService } from "../people/index.ts";
import {
  type BookableGroups,
  type BookingAccess,
  BookingsService,
  type CollisionRow,
  type PlaceRow,
  type RequestDetail,
  type RequestRow,
} from "./bookings.service.ts";

const TAGS = ["facility booking"];
/** Asking, and checking while typing (docs/security.md, "Rate limits"). */
const REQUEST_LIMIT = { max: 30, timeWindowMs: 60_000 };
const CHECK_LIMIT = { max: 120, timeWindowMs: 60_000 };

const LocationParamsSchema = z.object({ clubId: z.uuid(), locationId: z.uuid() });

const toPlace = (p: PlaceRow): BookingPlace => ({
  id: p.id,
  locationId: p.locationId,
  name: p.name,
  unitCount: p.unitCount,
  slotMinutes: p.slotMinutes,
  membersMayRent: p.membersMayRent,
  freeCancelDays: p.freeCancelDays,
  spaces: p.spaces,
});

const toCollision = (c: CollisionRow): BookingCollision => ({
  startsAt: c.startsAt.toISOString(),
  endsAt: c.endsAt.toISOString(),
  spaceName: c.spaceName,
  takenBy: c.takenBy,
});

@Controller()
export class BookingsController {
  private readonly bookings: BookingsService;
  private readonly people: PeopleService;
  private readonly presenter: PersonPresenter;

  constructor(bookings: BookingsService, people: PeopleService, presenter: PersonPresenter) {
    this.bookings = bookings;
    this.people = people;
    this.presenter = presenter;
  }

  private access(authz: RequestAuthorization, clubId: string): BookingAccess {
    return {
      decide: !authz.actor.onBehalfOf && authz.actor.holds("club.bookings.decide", clubId),
    };
  }

  /** The groups whose activities the caller plans (group.activities.manage, by role or as owner). */
  private plannedGroups(authz: RequestAuthorization, clubId: string): BookableGroups {
    const { actor } = authz;
    if (actor.onBehalfOf) return { groupIds: [], ownedIds: [] };
    // A role in the club holds for any of its groups.
    if (canManageGroupActivities(actor, { clubId, groupId: clubId, ancestorIds: [] })) return "all";
    return {
      groupIds: actor.groupsHolding("group.activities.manage", clubId),
      ownedIds: actor.relationships.ownedGroups
        .filter((o) => o.clubId === clubId)
        .map((o) => o.groupId),
    };
  }

  /** The people of requests the caller may see: who rents, and who asked. */
  private async persons(
    authz: RequestAuthorization,
    clubId: string,
    rows: readonly RequestRow[],
    /** The caller is the renter's side of these. */
    renterSide: boolean,
  ): Promise<(row: RequestRow) => Pick<BookingRequestSummary, "renter" | "requestedBy">> {
    const { actor } = authz;
    const asked = renterSide || this.access(authz, clubId).decide;
    const rents = renterSide || seesPrivateRenters(actor, clubId);
    const shown = (row: RequestRow) => ({
      renter: rents || (row.renterPersonId !== null && actor.isSelf(row.renterPersonId)),
      requestedBy: asked,
    });
    const ids = new Set(
      rows.flatMap((row) => {
        const show = shown(row);
        return [
          show.renter ? row.renterPersonId : null,
          show.requestedBy ? row.requestedByPersonId : null,
        ].filter((id): id is string => id !== null);
      }),
    );
    const persons = new Map<string, PersonSummary>();
    if (ids.size > 0) {
      const summaries = await this.people.summaries(tenantContext(authz, clubId), [...ids]);
      for (const p of await this.presenter.present(authz, clubId, summaries)) persons.set(p.id, p);
    }
    return (row) => {
      const show = shown(row);
      return {
        renter: (show.renter && persons.get(row.renterPersonId ?? "")) || null,
        requestedBy: (show.requestedBy && persons.get(row.requestedByPersonId ?? "")) || null,
      };
    };
  }

  private toSummary(
    r: RequestRow,
    persons: Pick<BookingRequestSummary, "renter" | "requestedBy">,
  ): BookingRequestSummary {
    return {
      id: r.id,
      clubId: r.clubId,
      timeZone: r.timeZone,
      place: { id: r.placeId, name: r.placeName },
      space: { id: r.spaceId, name: r.spaceName },
      takenBy: r.takenBy,
      ...persons,
      purpose: r.purpose,
      status: r.status,
      firstStartsAt: r.firstStartsAt.toISOString(),
      lastEndsAt: r.lastEndsAt.toISOString(),
      times: r.times,
      confirmed: r.confirmed,
      createdAt: r.createdAt.toISOString(),
      decidedAt: r.decidedAt?.toISOString() ?? null,
    };
  }

  private async toRequest(
    authz: RequestAuthorization,
    { request, bookings }: RequestDetail,
    renterSide: boolean,
  ): Promise<BookingRequest> {
    const { decide } = this.access(authz, request.clubId);
    const persons = await this.persons(authz, request.clubId, [request], renterSide);
    const now = new Date();
    const mayCancel = decide || renterSide;
    const rows = bookings.map((b) => ({
      id: b.id,
      startsAt: b.startsAt.toISOString(),
      endsAt: b.endsAt.toISOString(),
      status: b.status,
      collisions: b.collisions.map(toCollision),
      canCancel:
        mayCancel && b.startsAt > now && (b.status === "requested" || b.status === "confirmed"),
      freeUntil: b.freeUntil.toISOString(),
    }));
    return {
      ...this.toSummary(request, persons(request)),
      note: mayCancel ? request.note : null,
      reason: mayCancel ? request.reason : null,
      bookings: rows,
      canDecide: decide && request.status === "requested" && request.firstStartsAt > now,
      canCancel: rows.some((b) => b.canCancel),
    };
  }

  // --- Setup ------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/locations/:locationId/booking-setup",
    summary: "How a place is booked: units, spaces, opening hours and rules",
    tags: TAGS,
    access: { permission: "club.facilities.manage", resource: "club" },
    request: { params: LocationParamsSchema },
    response: BookingSetupSchema,
  })
  @RequiresEntitlement("facility_booking")
  setup(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; locationId: string },
  ): Promise<BookingSetup> {
    return this.bookings.setup(tenantContext(authz, params.clubId), params.locationId);
  }

  @Endpoint({
    method: "PUT",
    path: "clubs/:clubId/locations/:locationId/booking-setup",
    summary: "Save a place's setup; without `confirm`, what it affects is only told",
    tags: TAGS,
    access: { permission: "club.facilities.manage", resource: "club" },
    request: { params: LocationParamsSchema, body: UpdateBookingSetupSchema },
    response: BookingSetupResultSchema,
  })
  @RequiresEntitlement("facility_booking")
  updateSetup(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; locationId: string },
    @Body() body: UpdateBookingSetupInput,
  ): Promise<BookingSetupResult> {
    return this.bookings.updateSetup(tenantContext(authz, params.clubId), params.locationId, body);
  }

  // --- Places and the calendar --------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/booking-places",
    summary: "Places that can be booked, with their spaces",
    tags: TAGS,
    access: { permission: "club.read", resource: "club" },
    request: { params: ClubParamsSchema },
    response: BookingPlaceListSchema,
  })
  @RequiresEntitlement("facility_booking")
  async places(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
  ): Promise<BookingPlaceList> {
    const { clubId } = params;
    const { actor } = authz;
    const canRead = canReadBookings(actor, clubId);
    const result = await this.bookings.places(tenantContext(authz, clubId), {
      waiting: canRead,
      groups: this.plannedGroups(authz, clubId),
    });
    return {
      timeZone: result.timeZone,
      items: result.items.map(toPlace),
      canManage: !actor.onBehalfOf && actor.holds("club.facilities.manage", clubId),
      canDecide: this.access(authz, clubId).decide,
      canRead,
      waiting: result.waiting,
      groups: result.groups,
    };
  }

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/booking-places/:placeId/calendar",
    summary: "A place's bookings, at most 31 days; groups by name, others only as let",
    tags: TAGS,
    access: { permission: "club.read", resource: "club" },
    request: { params: BookingPlaceParamsSchema, query: BookingCalendarQuerySchema },
    response: BookingCalendarSchema,
  })
  @RequiresEntitlement("facility_booking")
  async calendar(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string; placeId: string },
    @Query() query: BookingCalendarQuery,
  ): Promise<BookingCalendar> {
    const { clubId } = params;
    const { actor } = authz;
    const result = await this.bookings.calendar(
      tenantContext(authz, clubId),
      params.placeId,
      query,
    );
    const readsAll = canReadBookings(actor, clubId);
    const plans = this.plannedGroups(authz, clubId);
    const plansAll = plans === "all";
    const groups = new Set(plans === "all" ? [] : [...plans.groupIds, ...plans.ownedIds]);
    const own = (id: string | null) => id !== null && !actor.onBehalfOf && actor.isSelf(id);
    return {
      place: toPlace(result.place),
      timeZone: result.place.timeZone,
      days: result.days,
      items: result.items.flatMap((i) => {
        const readable =
          readsAll ||
          own(i.renterPersonId) ||
          (i.takenBy.groupId !== null && (plansAll || groups.has(i.takenBy.groupId)));
        // What is only asked for is shown to the two sides of the question.
        if (i.status !== "confirmed" && !readable) return [];
        return [
          {
            bookingId: i.id,
            requestId: readable ? i.requestId : null,
            space: i.space,
            startsAt: i.startsAt.toISOString(),
            endsAt: i.endsAt.toISOString(),
            status: i.status,
            // What a person rents for is theirs: others see only that the time is let.
            purpose: i.takenBy.kind === "person" && !readable ? "private" : i.purpose,
            takenBy: i.takenBy,
          },
        ];
      }),
      unbooked: result.unbooked.map((a) => ({
        activityId: !actor.onBehalfOf && actor.holds("club.activities.read", clubId) ? a.id : null,
        startsAt: a.startsAt.toISOString(),
        endsAt: a.endsAt.toISOString(),
      })),
    };
  }

  // --- Checking and asking ----------------------------------------------------------------

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/booking-checks",
    summary: "Whether a space is free at some times, what is in the way, and what is free nearby",
    tags: TAGS,
    access: { permission: "club.read", resource: "club" },
    request: { params: ClubParamsSchema, body: BookingCheckInputSchema },
    response: BookingCheckSchema,
    status: 200,
    rateLimit: CHECK_LIMIT,
  })
  @RequiresEntitlement("facility_booking")
  async check(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Body() body: BookingCheckInput,
  ): Promise<BookingCheck> {
    const result = await this.bookings.check(
      tenantContext(authz, params.clubId),
      body,
      this.access(authz, params.clubId),
    );
    return {
      problem: result.problem,
      direct: result.direct,
      times: result.times.map((t) => ({
        date: t.date,
        startsAt: t.startsAt.toISOString(),
        endsAt: t.endsAt.toISOString(),
        free: t.collisions.length === 0,
        collisions: t.collisions.map(toCollision),
      })),
      suggestions: result.suggestions,
    };
  }

  @Endpoint({
    method: "POST",
    path: "groups/:groupId/booking-requests",
    summary: "Ask for a space for a group, once or weekly; confirmed at once where allowed",
    tags: TAGS,
    access: { permission: "group.activities.manage", resource: "group" },
    request: { params: GroupParamsSchema, body: CreateGroupBookingRequestSchema },
    response: BookingRequestSchema,
    status: 201,
    rateLimit: REQUEST_LIMIT,
  })
  @RequiresEntitlement("facility_booking")
  async requestForGroup(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: CreateGroupBookingRequestInput,
  ): Promise<BookingRequest> {
    const { clubId, groupId } = resourceOf(authz, "group");
    const detail = await this.bookings.requestForGroup(
      tenantContext(authz, clubId),
      groupId,
      body,
      this.access(authz, clubId),
    );
    return this.toRequest(authz, detail, true);
  }

  @Endpoint({
    method: "GET",
    path: "groups/:groupId/booking-requests",
    summary: "A group's booking requests, newest first",
    tags: TAGS,
    access: { permission: "group.activities.manage", resource: "group" },
    request: { params: GroupParamsSchema, query: BookingRequestQuerySchema },
    response: BookingRequestPageSchema,
  })
  @RequiresEntitlement("facility_booking")
  async groupRequests(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: BookingRequestQuery,
  ): Promise<BookingRequestPage> {
    const { clubId, groupId } = resourceOf(authz, "group");
    const page = await this.bookings.requests(
      tenantContext(authz, clubId),
      { groupId, status: query.status },
      query,
    );
    const persons = await this.persons(authz, clubId, page.items, true);
    return {
      items: page.items.map((r) => this.toSummary(r, persons(r))),
      nextCursor: page.nextCursor,
    };
  }

  @Endpoint({
    method: "POST",
    path: "clubs/:clubId/booking-requests",
    summary: "Ask to rent a space oneself (adults), or block a time (those who decide)",
    tags: TAGS,
    access: { permission: "club.bookings.rent", resource: "club" },
    request: { params: ClubParamsSchema, body: CreateBookingRequestSchema },
    response: BookingRequestSchema,
    status: 201,
    rateLimit: REQUEST_LIMIT,
  })
  @RequiresEntitlement("facility_booking")
  async requestForClub(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Body() body: CreateBookingRequestInput,
  ): Promise<BookingRequest> {
    const detail = await this.bookings.requestForClub(
      tenantContext(authz, params.clubId),
      body,
      this.access(authz, params.clubId),
    );
    return this.toRequest(authz, detail, true);
  }

  // --- Requests ---------------------------------------------------------------------------

  @Endpoint({
    method: "GET",
    path: "clubs/:clubId/booking-requests",
    summary: "The club's booking requests, newest first",
    tags: TAGS,
    access: { permission: "club.bookings.read", resource: "club" },
    request: { params: ClubParamsSchema, query: BookingRequestQuerySchema },
    response: BookingRequestPageSchema,
  })
  @RequiresEntitlement("facility_booking")
  async clubRequests(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { clubId: string },
    @Query() query: BookingRequestQuery,
  ): Promise<BookingRequestPage> {
    const page = await this.bookings.requests(
      tenantContext(authz, params.clubId),
      { status: query.status },
      query,
    );
    const persons = await this.persons(authz, params.clubId, page.items, false);
    return {
      items: page.items.map((r) => this.toSummary(r, persons(r))),
      nextCursor: page.nextCursor,
    };
  }

  @Endpoint({
    method: "GET",
    path: "me/booking-requests",
    summary: "What I have asked to rent for myself, in every club, newest first",
    tags: TAGS,
    access: { authenticated: true },
    request: { query: MyBookingRequestQuerySchema },
    response: BookingRequestPageSchema,
  })
  async mine(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Query() query: MyBookingRequestQuery,
  ): Promise<BookingRequestPage> {
    // Never a ward's: the caller's own (a guardian acting for a child has none).
    if (authz.actor.onBehalfOf) return { items: [], nextCursor: null };
    const page = await this.bookings.myRequests(authz.context, query);
    // Always the caller: the app knows its own name.
    return {
      items: page.items.map((r) => this.toSummary(r, { renter: null, requestedBy: null })),
      nextCursor: page.nextCursor,
    };
  }

  @Endpoint({
    method: "GET",
    path: "booking-requests/:bookingRequestId",
    summary: "A booking request with its times and, while it waits, what is in the way",
    tags: TAGS,
    access: { permission: "booking_request.read", resource: "booking_request" },
    request: { params: BookingRequestParamsSchema },
    response: BookingRequestSchema,
  })
  async request(@CurrentAuthorization() authz: RequestAuthorization): Promise<BookingRequest> {
    const resource = resourceOf(authz, "booking_request");
    const detail = await this.bookings.getRequest(
      tenantContext(authz, resource.clubId),
      resource.requestId,
    );
    return this.toRequest(authz, detail, isBookingRenter(authz.actor, resource));
  }

  @Endpoint({
    method: "POST",
    path: "booking-requests/:bookingRequestId/decision",
    summary: "Approve every time, approve the free ones, or decline with a reason",
    tags: TAGS,
    access: { permission: "booking_request.decide", resource: "booking_request" },
    request: { params: BookingRequestParamsSchema, body: DecideBookingRequestSchema },
    response: BookingRequestSchema,
    status: 200,
  })
  @RequiresEntitlement("facility_booking")
  async decide(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Body() body: DecideBookingRequestInput,
  ): Promise<BookingRequest> {
    const resource = resourceOf(authz, "booking_request");
    const detail = await this.bookings.decide(
      tenantContext(authz, resource.clubId),
      resource.requestId,
      body,
    );
    return this.toRequest(authz, detail, isBookingRenter(authz.actor, resource));
  }

  @Endpoint({
    method: "POST",
    path: "booking-requests/:bookingRequestId/cancellation",
    summary: "Withdraw a request, or cancel all its coming times",
    tags: TAGS,
    access: { permission: "booking_request.cancel", resource: "booking_request" },
    request: { params: BookingRequestParamsSchema, body: CancelBookingSchema },
    response: BookingRequestSchema,
    status: 200,
  })
  cancelRequest(@CurrentAuthorization() authz: RequestAuthorization): Promise<BookingRequest> {
    return this.cancel(authz);
  }

  @Endpoint({
    method: "POST",
    path: "bookings/:bookingId/cancellation",
    summary: "Cancel one coming time",
    tags: TAGS,
    access: { permission: "booking_request.cancel", resource: "booking_request" },
    request: { params: BookingParamsSchema, body: CancelBookingSchema },
    response: BookingRequestSchema,
    status: 200,
  })
  cancelBooking(
    @CurrentAuthorization() authz: RequestAuthorization,
    @Param() params: { bookingId: string },
  ): Promise<BookingRequest> {
    return this.cancel(authz, params.bookingId);
  }

  private async cancel(authz: RequestAuthorization, bookingId?: string): Promise<BookingRequest> {
    const resource = resourceOf(authz, "booking_request");
    const { actor } = authz;
    const renterSide = isBookingRenter(actor, resource);
    const detail = await this.bookings.cancel(
      tenantContext(authz, resource.clubId),
      resource.requestId,
      {
        ...(bookingId === undefined ? {} : { bookingId }),
        decide: this.access(authz, resource.clubId).decide,
      },
    );
    return this.toRequest(authz, detail, renterSide);
  }
}
