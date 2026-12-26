// SPDX-License-Identifier: AGPL-3.0-only
// Activities (P1.4, ADR 0034): the club's locations, single activities,
// weekly series materialised as sessions, the group and club calendars and
// "My schedule". Every change rewrites the read model (schedule_entries) of
// the activities it touched in the same transaction, so calendars and
// schedules never lag; joining or leaving a group takes effect at once
// because schedules read the open group memberships.

import { getCountryPack } from "@laganda/country-packs";
import {
  type ActorContext,
  audit,
  type Database,
  isForeignKeyViolation,
  isUniqueViolation,
  outbox,
  type TenantContext,
  type Tx,
} from "@laganda/db";
import {
  type ActivityDefaults,
  type ActivityKind,
  CALENDAR_MAX_DAYS,
  type CancelActivityInput,
  CancelActivitySchema,
  type CreateActivityInput,
  CreateActivitySchema,
  type CreateSeriesInput,
  CreateSeriesSchema,
  defaultResponseMode,
  type HomeAway,
  type LocationInput,
  LocationInputSchema,
  type ProfileField,
  requestAt,
  type ResponseMode,
  SERIES_HORIZON_DAYS,
  type SeriesPreviewInput,
  SeriesPreviewSchema,
  type SeriesRule,
  type SeriesSlot,
  type SkipDatesInput,
  SkipDatesSchema,
  type SplitSeriesInput,
  SplitSeriesSchema,
  type TransportMode,
  type UpdateActivityInput,
  UpdateActivitySchema,
  type UpdateLocationInput,
  UpdateLocationSchema,
  type UpdateSeriesInput,
  UpdateSeriesSchema,
  uuidv7,
  WEEKLY_RULE,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, definedOnly, parseInput } from "../../platform/domain/run.ts";
import type { ActivityProfilesService } from "../activity-profiles/index.ts";
import type { ClubsService } from "../clubs/index.ts";
import * as repo from "./activities.repository.ts";
import { ActivityHooks } from "./activity-hooks.ts";
import * as records from "./attendance.repository.ts";
import { applyCallUpInTx, callUpCandidatesInTx } from "./call-ups.ts";
import { expandSeries, type Expansion, localDate, RecurrenceError } from "./recurrence.ts";

export type Location = repo.LocationRow;
export type ScheduleRow = repo.ScheduleRow;

export interface ActivityView {
  activity: repo.ActivityRow;
  groups: { id: string; name: string }[];
  location: Location | null;
  timeZone: string;
  /** A series session (detail only): how the series repeats (P1.14). */
  recurrence?: {
    rule: SeriesRule;
    slots: SeriesSlot[];
    startsOn: string;
    endsOn: string | null;
  } | null;
  /** Detail only: the call-ups of these people taken back (P2.10). */
  revocations?: records.RevocationRow[];
  /** Detail only: the details its groups' profiles have about an activity (P3.23). */
  fields?: ProfileField[];
  /** Detail only: the tools in use for one of its groups. */
  tools?: string[];
}

export interface SeriesView {
  series: repo.SeriesRow;
  groups: { id: string; name: string }[];
  location: Location | null;
  timeZone: string;
  sessions: number;
}

export interface SeriesChange {
  series: SeriesView;
  created: number;
  updated: number;
  removed: number;
}

const DAY_MS = 86_400_000;
/** Skipped dates a series keeps (removed ranges add theirs). */
const SKIP_DATES_MAX = 1000;

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

function recurrenceError(error: unknown): never {
  if (error instanceof RecurrenceError) throw new DomainError(error.code);
  throw error;
}

function locationWriteError(error: unknown): never {
  if (isUniqueViolation(error, "locations_name_unique")) {
    throw new DomainError("location_name_taken");
  }
  throw error;
}

/** Fields of a session that a calendar shows: changing one bumps sequence and changed_at. */
const SHOWN_FIELDS = [
  "kind",
  "kindLabel",
  "profileKind",
  "title",
  "notes",
  "startsAt",
  "endsAt",
  "allDay",
  "meetAt",
  "meetPlace",
  "locationId",
  "locationText",
  "opponent",
  "homeAway",
  "competition",
] as const;

const sameValue = (a: unknown, b: unknown) =>
  a instanceof Date && b instanceof Date
    ? a.getTime() === b.getTime()
    : a !== null && b !== null && typeof a === "object" && typeof b === "object"
      ? JSON.stringify(a) === JSON.stringify(b)
      : a === b;

/** An activity of a programme being laid out (P2.9), with its own groups. */
export interface ProgrammeActivityValues {
  id: string;
  groupIds: readonly string[];
  kind: ActivityKind;
  kindLabel: string | null;
  title: string;
  notes: string | null;
  locationId: string | null;
  locationText: string | null;
  startsAt: Date;
  endsAt: Date;
  meetAt: Date | null;
  meetPlace: string | null;
  transportMode: TransportMode | null;
  homeAway: HomeAway | null;
  opponent: string | null;
  responseMode: ResponseMode | null;
  inviteesOnly: boolean;
}

export class ActivitiesService {
  private readonly db: Database;
  private readonly clubs: ClubsService;
  private readonly profiles: ActivityProfilesService;
  private readonly now: () => Date;
  /** Where other modules keep what they have on a series up to date. */
  readonly hooks = new ActivityHooks();

  constructor(
    db: Database,
    clubs: ClubsService,
    profiles: ActivityProfilesService,
    now: () => Date = () => new Date(),
  ) {
    this.db = db;
    this.clubs = clubs;
    this.profiles = profiles;
    this.now = now;
  }

  // --- Locations -----------------------------------------------------------------

  listLocations(
    context: TenantContext,
    page: { cursor?: string | undefined; limit: number; archived: boolean; usage?: boolean },
  ): Promise<{
    items: Location[];
    usage: ReadonlyMap<string, number>;
    nextCursor: string | null;
  }> {
    return this.db.withTenant(context, async (tx) => {
      const rows = await repo.listLocations(tx, context.clubId, {
        cursor: page.cursor ?? null,
        limit: page.limit + 1,
        archived: page.archived,
      });
      const items = rows.slice(0, page.limit);
      // Without counts (P2.7g, a form's list): one statement, whatever the club's history.
      const usage =
        page.usage === false
          ? new Map<string, number>()
          : await repo.locationUsage(
              tx,
              context.clubId,
              items.map((l) => l.id),
            );
      return { items, usage, nextCursor: rows.length > page.limit ? items.at(-1)!.id : null };
    });
  }

  /**
   * Deletes a place nobody uses (P2.7c); one in use is archived instead
   * (`location_in_use`). Managers delete any unused place, those who add
   * places their own (`canDeleteAny` false: only `createdByPersonId`).
   */
  deleteLocation(
    context: TenantContext,
    locationId: string,
    options: { canDeleteAny: boolean },
  ): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const [current] = await repo.findLocations(tx, [locationId]);
      if (current?.clubId !== context.clubId) throw new DomainError("not_found");
      if (!options.canDeleteAny && current.createdByPersonId !== context.personId) {
        throw new DomainError("not_allowed");
      }
      const usage = await repo.locationUsage(tx, context.clubId, [locationId]);
      if ((usage.get(locationId) ?? 0) > 0) throw new DomainError("location_in_use");
      try {
        await repo.deleteLocation(tx, locationId);
      } catch (error) {
        // Other modules point at places too (facility booking, P3.15).
        if (isForeignKeyViolation(error)) throw new DomainError("location_in_use");
        throw error;
      }
      await audit.record(tx, {
        action: "location.deleted",
        resourceType: "location",
        resourceId: locationId,
      });
    });
  }

  /** `id`: a fixed ID (the demo seed). */
  createLocation(
    context: TenantContext,
    input: LocationInput,
    options: { id?: string } = {},
  ): Promise<Location> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(LocationInputSchema, input);
      const location = await repo
        .insertLocation(tx, {
          id: options.id ?? uuidv7(),
          clubId: context.clubId,
          name: data.name,
          street: data.street ?? null,
          postalCode: data.postalCode ?? null,
          city: data.city ?? null,
          latitude: data.latitude ?? null,
          longitude: data.longitude ?? null,
          directions: data.directions ?? null,
          distanceKm: data.distanceKm ?? null,
          createdByPersonId: context.personId ?? null,
        })
        .catch(locationWriteError);
      await audit.record(tx, {
        action: "location.created",
        resourceType: "location",
        resourceId: location.id,
        changedFields: Object.keys(definedOnly(data)),
      });
      return location;
    });
  }

  /**
   * Archiving keeps the activities there; a new name shows in calendars at
   * once. Everyone who adds places changes every place, its distance
   * included (P2.5); archiving needs `canArchive` (club.locations.manage).
   */
  updateLocation(
    context: TenantContext,
    locationId: string,
    input: UpdateLocationInput,
    options: { canArchive?: boolean } = { canArchive: true },
  ): Promise<Location> {
    return this.db.withTenant(context, async (tx) => {
      const data = definedOnly(parseInput(UpdateLocationSchema, input));
      const [current] = await repo.findLocations(tx, [locationId]);
      if (current?.clubId !== context.clubId) throw new DomainError("not_found");
      if (data.archived !== undefined && !options.canArchive) {
        throw new DomainError("not_allowed");
      }
      const { archived, ...fields } = data;
      const values = {
        ...fields,
        ...(archived === undefined
          ? {}
          : { archivedAt: archived ? (current.archivedAt ?? this.now()) : null }),
      };
      const location = (await repo
        .updateLocation(tx, locationId, values)
        .catch(locationWriteError))!;
      if (location.name !== current.name) {
        await repo.syncScheduleEntries(tx, { locationId });
      }
      await audit.record(tx, {
        action: "location.updated",
        resourceType: "location",
        resourceId: locationId,
        changedFields: Object.keys(data),
      });
      return location;
    });
  }

  // --- Single activities -------------------------------------------------------------

  /**
   * An activity of the group, and of `groupIds` for a joint one (the caller
   * has checked that the actor manages each of them).
   */
  createActivity(
    context: TenantContext,
    groupId: string,
    input: CreateActivityInput,
    options: { id?: string } = {},
  ): Promise<ActivityView> {
    return this.db.withTenant(context, (tx) =>
      this.createActivityInTx(tx, context, groupId, input, options),
    );
  }

  /** What a new activity starts with (P3.33): the kind the group added last, else practice. */
  activityDefaults(context: TenantContext, groupId: string): Promise<ActivityDefaults> {
    return this.db.withTenant(context, async (tx) => {
      const last = await repo.lastKind(tx, context.clubId, groupId);
      if (!last?.profileKind) return { kind: last?.kind ?? "training", profileKind: null };
      try {
        await this.profiles.kindInTx(tx, context.clubId, [groupId], last.profileKind);
        return last;
      } catch (error) {
        // The club has taken the kind away since.
        if (error instanceof DomainError) return { kind: "training", profileKind: null };
        throw error;
      }
    });
  }

  /** As createActivity, in the caller's transaction (events, P1.6). */
  async createActivityInTx(
    tx: Tx,
    context: TenantContext,
    groupId: string,
    input: CreateActivityInput,
    options: { id?: string } = {},
  ): Promise<ActivityView> {
    const data = parseInput(CreateActivitySchema, input);
    const groupIds = [...new Set([groupId, ...data.groupIds])];
    await this.requireGroups(tx, context.clubId, groupIds);
    const locationId = data.locationId ?? null;
    if (locationId) await this.requireLocation(tx, context.clubId, locationId);
    // One of the profile's own kinds (P3.23): its base kind and its name apply.
    const kind = data.profileKind
      ? await this.profiles.kindInTx(tx, context.clubId, groupIds, data.profileKind)
      : {
          kind: data.kind,
          kindLabel: data.kind === "other" ? (data.kindLabel ?? null) : null,
          profileKind: null,
        };
    const [activity] = await repo.insertActivities(tx, [
      {
        id: options.id ?? uuidv7(),
        clubId: context.clubId,
        ...kind,
        profileFields: data.fields
          ? await this.profiles.mergeFieldsInTx(tx, groupIds, "activity", {}, data.fields)
          : {},
        title: data.title,
        notes: data.notes ?? null,
        leaderNotes: data.leaderNotes ?? null,
        meetPlace: data.meetPlace ?? null,
        opponent: data.opponent ?? null,
        homeAway: data.homeAway ?? null,
        competition: data.competition ?? null,
        locationId,
        locationText: locationId ? null : (data.locationText ?? null),
        startsAt: new Date(data.startsAt),
        endsAt: new Date(data.endsAt),
        allDay: data.allDay,
        meetAt: data.meetAt ? new Date(data.meetAt) : null,
        responseMode: data.responseMode ?? defaultResponseMode(kind.kind),
        respondBy: data.respondBy ? new Date(data.respondBy) : null,
        requestLead: data.requestLead ?? null,
        requestAt: data.requestLead
          ? requestAt(
              data.requestLead,
              new Date(data.startsAt),
              (await this.clubs.getClubInTx(tx, context.clubId)).timeZone,
            )
          : null,
        transportMode: data.transportMode ?? null,
        carpoolReturnMinutes: data.carpoolReturnMinutes ?? null,
        createdByPersonId: actorPersonId(context),
      },
    ]);
    await repo.insertActivityGroups(tx, context.clubId, [activity!.id], groupIds);
    await repo.syncScheduleEntries(tx, { activityIds: [activity!.id] });
    await audit.record(tx, {
      action: "activity.created",
      resourceType: "activity",
      resourceId: activity!.id,
    });
    // Created with a call-up (P2.7e): the groups' participants but those
    // left out. Everyone stays called up when no one is left out.
    let created = activity!;
    const leftOut = new Set(data.notCalledUp ?? []);
    if (leftOut.size > 0) {
      const candidates = await callUpCandidatesInTx(tx, created.id);
      if ([...leftOut].some((id) => !candidates.includes(id))) {
        throw new DomainError("not_on_roster");
      }
      created = await applyCallUpInTx(
        tx,
        context,
        created,
        true,
        new Set(candidates.filter((id) => !leftOut.has(id))),
        actorPersonId(context),
      );
    }
    await this.publish(tx, context.clubId, created.id, "created");
    return (await this.views(tx, context.clubId, [created]))[0]!;
  }

  // --- Programmes (P2.9, ADR 0054) ---------------------------------------------------

  /**
   * A programme's activities in one go: the groups and places are checked
   * once, and each step is one statement whatever the number of activities
   * (inserts, groups, the read model, audit, outbox). Answers default as for
   * a single activity; `inviteesOnly` for an event's sessions (nobody is
   * confirmed yet).
   */
  async createProgrammeActivitiesInTx(
    tx: Tx,
    context: TenantContext,
    programmeId: string,
    items: readonly ProgrammeActivityValues[],
  ): Promise<string[]> {
    if (items.length === 0) return [];
    await this.requireGroups(tx, context.clubId, [...new Set(items.flatMap((i) => i.groupIds))]);
    const locationIds = [...new Set(items.flatMap((i) => (i.locationId ? [i.locationId] : [])))];
    const places = await repo.findLocations(tx, locationIds);
    if (places.length !== locationIds.length || places.some((l) => l.clubId !== context.clubId)) {
      throw new DomainError("not_found");
    }
    if (places.some((l) => l.archivedAt)) throw new DomainError("location_archived");
    const by = actorPersonId(context);
    const rows = await repo.insertActivities(
      tx,
      items.map((i) => ({
        id: i.id,
        clubId: context.clubId,
        programmeId,
        kind: i.kind,
        kindLabel: i.kind === "other" ? i.kindLabel : null,
        title: i.title,
        notes: i.notes,
        meetPlace: i.meetPlace,
        opponent: i.opponent,
        homeAway: i.homeAway,
        locationId: i.locationId,
        locationText: i.locationId ? null : i.locationText,
        startsAt: i.startsAt,
        endsAt: i.endsAt,
        meetAt: i.meetAt,
        responseMode: i.responseMode ?? defaultResponseMode(i.kind),
        transportMode: i.transportMode,
        inviteesOnly: i.inviteesOnly,
        createdByPersonId: by,
      })),
    );
    const ids = rows.map((r) => r.id);
    await repo.insertActivityGroupPairs(
      tx,
      context.clubId,
      items.flatMap((i) =>
        [...new Set(i.groupIds)].map((groupId) => ({ activityId: i.id, groupId })),
      ),
    );
    await repo.syncScheduleEntries(tx, { activityIds: ids });
    await audit.recordMany(
      tx,
      ids.map((id) => ({ action: "activity.created", resourceType: "activity", resourceId: id })),
    );
    await outbox.publishMany(
      tx,
      "activity.changed",
      ids.map((activityId) => ({ clubId: context.clubId, activityId, change: "created" as const })),
    );
    return ids;
  }

  /** Deletes a programme's activities nobody answered (the caller checked); one statement each. */
  async deleteProgrammeActivitiesInTx(
    tx: Tx,
    context: TenantContext,
    ids: readonly string[],
  ): Promise<void> {
    if (ids.length === 0) return;
    await repo.deleteActivities(tx, ids);
    await audit.recordMany(
      tx,
      ids.map((id) => ({ action: "activity.deleted", resourceType: "activity", resourceId: id })),
    );
    await outbox.publishMany(
      tx,
      "activity.changed",
      ids.map((activityId) => ({ clubId: context.clubId, activityId, change: "deleted" as const })),
    );
  }

  /** Puts existing activities in a programme (an event's, P2.9); one statement. */
  async assignProgrammeInTx(tx: Tx, programmeId: string, ids: readonly string[]): Promise<void> {
    await repo.setProgramme(tx, programmeId, ids);
  }

  /** Scheduled activities at these places overlapping the range (conflict warnings). */
  activitiesAtLocationsInTx(
    tx: Tx,
    clubId: string,
    locationIds: readonly string[],
    range: { from: Date; to: Date },
  ): ReturnType<typeof repo.activitiesAtLocations> {
    return repo.activitiesAtLocations(tx, clubId, locationIds, range);
  }

  programmeActivitiesInTx(
    tx: Tx,
    programmeId: string,
    range: { from: Date; to: Date } | null = null,
  ): Promise<repo.ActivityRow[]> {
    return repo.programmeActivities(tx, programmeId, range);
  }

  groupActivitiesInRangeInTx(
    tx: Tx,
    groupId: string,
    range: { from: Date; to: Date },
  ): Promise<repo.ActivityRow[]> {
    return repo.groupActivitiesInRange(tx, groupId, range);
  }

  groupsOfActivitiesInTx(
    tx: Tx,
    activityIds: readonly string[],
  ): Promise<Map<string, { id: string; name: string }[]>> {
    return repo.groupsOfActivities(tx, activityIds);
  }

  /** Whether any of these activities has answers or attendance. */
  async anyRecordsInTx(tx: Tx, activityIds: readonly string[]): Promise<boolean> {
    return (await records.withRecords(tx, activityIds)).size > 0;
  }

  /** The club's places (any, archived too) by ID. */
  findLocationsInTx(tx: Tx, ids: readonly string[]): Promise<Location[]> {
    return repo.findLocations(tx, ids);
  }

  getActivity(
    context: TenantContext,
    activityId: string,
    /** Whose revoked call-ups to include (the caller and their wards). */
    revocationsOf: readonly string[] = [],
  ): Promise<ActivityView> {
    return this.db.withTenant(context, async (tx) => {
      const activity = await repo.findActivity(tx, activityId);
      if (!activity) throw new DomainError("not_found");
      const view = (await this.views(tx, context.clubId, [activity]))[0]!;
      const series = activity.seriesId ? await repo.findSeries(tx, activity.seriesId) : null;
      return {
        ...view,
        ...(await this.profiles.togetherInTx(
          tx,
          view.groups.map((g) => g.id),
        )),
        revocations:
          revocationsOf.length > 0
            ? await records.revocations(tx, [activity.id], [...revocationsOf])
            : [],
        recurrence: series
          ? {
              rule: series.rule,
              slots: series.slots,
              startsOn: series.startsOn,
              endsOn: series.endsOn,
            }
          : null,
      };
    });
  }

  /** A session of a series edited on its own becomes detached: series changes leave it alone. */
  updateActivity(
    context: TenantContext,
    activityId: string,
    input: UpdateActivityInput,
  ): Promise<ActivityView> {
    return this.db.withTenant(context, async (tx) => {
      const data = definedOnly(parseInput(UpdateActivitySchema, input));
      const current = await repo.lockActivity(tx, activityId);
      if (!current) throw new DomainError("not_found");
      const next: Partial<repo.NewActivityRow> = {
        ...(await this.changedKind(tx, current, data)),
        ...(data.fields
          ? {
              profileFields: await this.profiles.mergeFieldsInTx(
                tx,
                await repo.groupIdsOf(tx, activityId),
                "activity",
                current.profileFields,
                data.fields,
              ),
            }
          : {}),
        ...(data.title === undefined ? {} : { title: data.title }),
        ...("notes" in data ? { notes: data.notes ?? null } : {}),
        ...("leaderNotes" in data ? { leaderNotes: data.leaderNotes ?? null } : {}),
        ...("meetPlace" in data ? { meetPlace: data.meetPlace ?? null } : {}),
        ...("opponent" in data ? { opponent: data.opponent ?? null } : {}),
        ...("homeAway" in data ? { homeAway: data.homeAway ?? null } : {}),
        ...("competition" in data ? { competition: data.competition ?? null } : {}),
        ...(data.startsAt === undefined ? {} : { startsAt: new Date(data.startsAt) }),
        ...(data.endsAt === undefined ? {} : { endsAt: new Date(data.endsAt) }),
        ...("meetAt" in data ? { meetAt: data.meetAt ? new Date(data.meetAt) : null } : {}),
        ...(data.responseMode === undefined ? {} : { responseMode: data.responseMode }),
        ...("respondBy" in data
          ? { respondBy: data.respondBy ? new Date(data.respondBy) : null }
          : {}),
        ...("requestLead" in data ? { requestLead: data.requestLead ?? null } : {}),
        ...("transportMode" in data ? { transportMode: data.transportMode ?? null } : {}),
        ...("carpoolReturnMinutes" in data
          ? { carpoolReturnMinutes: data.carpoolReturnMinutes ?? null }
          : {}),
      };
      if ("locationId" in data || "locationText" in data) {
        const locationId = data.locationId ?? null;
        if (locationId && locationId !== current.locationId) {
          await this.requireLocation(tx, context.clubId, locationId);
        }
        next.locationId = locationId;
        next.locationText = locationId ? null : (data.locationText ?? null);
      }
      const startsAt = next.startsAt ?? current.startsAt;
      const endsAt = next.endsAt ?? current.endsAt;
      if (endsAt.getTime() <= startsAt.getTime()) throw new DomainError("invalid_input");
      // The request's moment follows its lead and the start; one already sent is not sent again.
      if ("requestLead" in next || next.startsAt !== undefined) {
        const lead = "requestLead" in next ? (next.requestLead ?? null) : current.requestLead;
        const club = await this.clubs.getClubInTx(tx, context.clubId);
        next.requestAt = requestAt(lead, startsAt, club.timeZone);
      }

      const changed = Object.keys(next).filter(
        (key) => !sameValue(next[key as keyof typeof next], current[key as keyof repo.ActivityRow]),
      );
      if (changed.length === 0) return (await this.views(tx, context.clubId, [current]))[0]!;
      const shown = changed.some((key) => (SHOWN_FIELDS as readonly string[]).includes(key));
      const activity = await repo.updateActivity(tx, activityId, {
        ...next,
        detached: current.seriesId !== null || current.detached,
        ...(shown ? { sequence: current.sequence + 1, changedAt: this.now() } : {}),
      });
      // Detached: the series' call-up no longer applies, nor its exceptions (P2.10).
      if (current.seriesId !== null && !current.detached) {
        await records.deleteOverrides(tx, [activityId]);
      }
      await repo.syncScheduleEntries(tx, { activityIds: [activityId] });
      await audit.record(tx, {
        action: "activity.updated",
        resourceType: "activity",
        resourceId: activityId,
        changedFields: changed,
      });
      await this.publish(tx, context.clubId, activityId, "updated");
      return (await this.views(tx, context.clubId, [activity]))[0]!;
    });
  }

  cancelActivity(
    context: TenantContext,
    activityId: string,
    input: CancelActivityInput,
  ): Promise<ActivityView> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(CancelActivitySchema, input);
      const current = await repo.lockActivity(tx, activityId);
      if (!current) throw new DomainError("not_found");
      if (current.status === "cancelled") throw new DomainError("activity_cancelled");
      const activity = await this.cancelLocked(tx, context, current, data.reason ?? null);
      return (await this.views(tx, context.clubId, [activity]))[0]!;
    });
  }

  /** Cancels these activities if still scheduled (a cancelled event, P1.6). */
  async cancelActivitiesInTx(
    tx: Tx,
    context: TenantContext,
    activityIds: readonly string[],
    reason: string | null,
  ): Promise<void> {
    for (const id of activityIds) {
      const current = await repo.lockActivity(tx, id);
      if (current?.status === "scheduled") await this.cancelLocked(tx, context, current, reason);
    }
  }

  /** These activities' rows (events, P1.6; the club's only, by row-level security). */
  activitiesInTx(tx: Tx, ids: readonly string[]): Promise<repo.ActivityRow[]> {
    return repo.findActivities(tx, ids);
  }

  /** The club's locations among these IDs (archived ones included). */
  locationsInTx(tx: Tx, ids: readonly string[]): Promise<Location[]> {
    return ids.length === 0 ? Promise.resolve([]) : repo.findLocations(tx, ids);
  }

  /** Groups of the club that are not archived (else not_found / group_archived). */
  requireGroupsInTx(tx: Tx, clubId: string, groupIds: readonly string[]): Promise<void> {
    return this.requireGroups(tx, clubId, groupIds);
  }

  /** Who takes part in these groups now (an event's invitations, P2.7e). */
  groupParticipantsInTx(tx: Tx, groupIds: readonly string[]): Promise<string[]> {
    return records.groupParticipants(tx, groupIds);
  }

  /** The club's groups among these IDs, by ID, with their names. */
  /** Groups of the club by ID with their names and whether archived (P2.9). */
  clubGroupsInTx(
    tx: Tx,
    clubId: string,
    groupIds: readonly string[],
  ): Promise<{ id: string; name: string; archived: boolean }[]> {
    return repo.clubGroups(tx, clubId, groupIds);
  }

  async groupNamesInTx(
    tx: Tx,
    clubId: string,
    groupIds: readonly string[],
  ): Promise<Map<string, string>> {
    if (groupIds.length === 0) return new Map();
    return new Map((await repo.clubGroups(tx, clubId, groupIds)).map((g) => [g.id, g.name]));
  }

  private async cancelLocked(
    tx: Tx,
    context: TenantContext,
    current: repo.ActivityRow,
    reason: string | null,
  ): Promise<repo.ActivityRow> {
    const activityId = current.id;
    const activity = await repo.updateActivity(tx, activityId, {
      status: "cancelled",
      cancelledReason: reason,
      sequence: current.sequence + 1,
      changedAt: this.now(),
    });
    await repo.syncScheduleEntries(tx, { activityIds: [activityId] });
    await audit.record(tx, {
      action: "activity.cancelled",
      resourceType: "activity",
      resourceId: activityId,
    });
    await this.publish(tx, context.clubId, activityId, "cancelled");
    return activity;
  }

  restoreActivity(context: TenantContext, activityId: string): Promise<ActivityView> {
    return this.db.withTenant(context, async (tx) => {
      const current = await repo.lockActivity(tx, activityId);
      if (!current) throw new DomainError("not_found");
      if (current.status !== "cancelled") throw new DomainError("activity_not_cancelled");
      const activity = await repo.updateActivity(tx, activityId, {
        status: "scheduled",
        cancelledReason: null,
        sequence: current.sequence + 1,
        changedAt: this.now(),
      });
      await repo.syncScheduleEntries(tx, { activityIds: [activityId] });
      await audit.record(tx, {
        action: "activity.restored",
        resourceType: "activity",
        resourceId: activityId,
      });
      await this.publish(tx, context.clubId, activityId, "restored");
      return (await this.views(tx, context.clubId, [activity]))[0]!;
    });
  }

  /**
   * Deleting a session of a series skips its date, so series changes do not
   * bring it back. An activity with answers or attendance is cancelled
   * instead (activity_has_responses).
   */
  deleteActivity(context: TenantContext, activityId: string): Promise<void> {
    return this.db.withTenant(context, async (tx) => {
      const current = await repo.lockActivity(tx, activityId);
      if (!current) throw new DomainError("not_found");
      if ((await records.withRecords(tx, [activityId])).size > 0) {
        throw new DomainError("activity_has_responses");
      }
      if (current.seriesId && current.occurrenceOn) {
        const series = await repo.lockSeries(tx, current.seriesId);
        if (series && !series.skipDates.includes(current.occurrenceOn)) {
          await repo.updateSeries(tx, series.id, {
            skipDates: [...series.skipDates, current.occurrenceOn].sort(),
          });
        }
      }
      await repo.deleteActivities(tx, [activityId]);
      await audit.record(tx, {
        action: "activity.deleted",
        resourceType: "activity",
        resourceId: activityId,
      });
      await this.publish(tx, context.clubId, activityId, "deleted");
    });
  }

  // --- Series ---------------------------------------------------------------------

  /** The sessions a series would have (for the form's preview; nothing is stored). */
  previewSeries(
    context: TenantContext,
    input: SeriesPreviewInput,
  ): Promise<Expansion & { timeZone: string }> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(SeriesPreviewSchema, input);
      const club = await this.clubs.getClubInTx(tx, context.clubId);
      const to = this.horizon(club, data.endsOn, null);
      return {
        timeZone: club.timeZone,
        ...this.expand(club, { ...data, rule: this.ruleOf(data) }, data.startsOn, to),
      };
    });
  }

  createSeries(
    context: TenantContext,
    groupId: string,
    input: CreateSeriesInput,
    options: { id?: string; sessionId?: (date: string) => string } = {},
  ): Promise<SeriesChange> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(CreateSeriesSchema, input);
      const groupIds = [...new Set([groupId, ...data.groupIds])];
      await this.requireGroups(tx, context.clubId, groupIds);
      const locationId = data.locationId ?? null;
      if (locationId) await this.requireLocation(tx, context.clubId, locationId);
      await this.requireSlotLocations(tx, context.clubId, data.slots);
      const club = await this.clubs.getClubInTx(tx, context.clubId);
      const kind = data.profileKind
        ? await this.profiles.kindInTx(tx, context.clubId, groupIds, data.profileKind)
        : { kind: data.kind, kindLabel: null, profileKind: null };
      const rule = this.ruleOf(data);
      const until = this.horizon(club, data.endsOn, null);
      const { sessions } = this.expand(club, { ...data, rule }, data.startsOn, until);
      const series = await repo.insertSeries(
        tx,
        {
          id: options.id ?? uuidv7(),
          clubId: context.clubId,
          ...kind,
          title: data.title,
          notes: data.notes ?? null,
          leaderNotes: data.leaderNotes ?? null,
          locationId,
          locationText: locationId ? null : (data.locationText ?? null),
          slots: rule.freq === "weekly" ? data.slots : [],
          rule,
          startsOn: data.startsOn,
          endsOn: data.endsOn,
          materializedUntil: until,
          skipDates: [...new Set(data.skipDates)].sort(),
          skipPublicHolidays: data.skipPublicHolidays,
          responseMode: data.responseMode ?? defaultResponseMode(kind.kind),
          respondByMinutes: data.respondByMinutes ?? null,
          requestLead: data.requestLead ?? null,
          transportMode: data.transportMode ?? null,
          createdByPersonId: actorPersonId(context),
        },
        groupIds,
      );
      const created = await this.insertSessions(
        tx,
        club,
        series,
        groupIds,
        sessions,
        options.sessionId,
      );
      await audit.record(tx, {
        action: "activity.series.created",
        resourceType: "activity_series",
        resourceId: series.id,
      });
      await outbox.publish(tx, "activity_series.changed", {
        clubId: context.clubId,
        seriesId: series.id,
        change: "created",
      });
      return {
        series: await this.seriesView(tx, series),
        created: created.length,
        updated: 0,
        removed: 0,
      };
    });
  }

  getSeries(context: TenantContext, seriesId: string): Promise<SeriesView> {
    return this.db.withTenant(context, async (tx) => {
      const series = await repo.findSeries(tx, seriesId);
      if (!series) throw new DomainError("not_found");
      return this.seriesView(tx, series);
    });
  }

  /**
   * Changes a series from a date (default: today in the club's time zone;
   * never in the past). Its sessions from then on follow the new rules:
   * matching dates are updated, dates no longer in the pattern removed, new
   * ones added. Detached sessions are left alone.
   */
  updateSeries(
    context: TenantContext,
    seriesId: string,
    input: UpdateSeriesInput,
  ): Promise<SeriesChange> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(UpdateSeriesSchema, input);
      const current = await repo.lockSeries(tx, seriesId);
      if (!current) throw new DomainError("not_found");
      const club = await this.clubs.getClubInTx(tx, context.clubId);
      const today = localDate(this.now(), club.timeZone);
      const from = data.from ?? today;
      if (from < today) throw new DomainError("series_change_in_past");
      const values = await this.seriesValues(tx, context.clubId, current, data);
      if (
        values.endsOn !== undefined &&
        values.endsOn !== null &&
        values.endsOn < current.startsOn
      ) {
        throw new DomainError("invalid_recurrence");
      }
      const series = await repo.updateSeries(tx, seriesId, values);
      const groupIds = await repo.seriesGroupIds(tx, seriesId);
      const counts = await this.applyRules(tx, club, series, groupIds, from);
      await audit.record(tx, {
        action: "activity.series.updated",
        resourceType: "activity_series",
        resourceId: seriesId,
        changedFields: Object.keys(definedOnly(data)).filter((k) => k !== "from"),
      });
      await outbox.publish(tx, "activity_series.changed", {
        clubId: context.clubId,
        seriesId,
        change: "updated",
      });
      return { series: await this.seriesView(tx, series), ...counts };
    });
  }

  /**
   * A session's place in its series, for another module's rows on activities
   * and series; `lock` holds the activity until the transaction ends.
   */
  async sessionInTx(
    tx: Tx,
    activityId: string,
    options: { lock?: boolean } = {},
  ): Promise<{ seriesId: string; occurrenceOn: string } | null> {
    const activity = await (options.lock ? repo.lockActivity : repo.findActivity)(tx, activityId);
    if (!activity) throw new DomainError("not_found");
    const { seriesId, occurrenceOn } = activity;
    return seriesId && occurrenceOn ? { seriesId, occurrenceOn } : null;
  }

  /** Today where the series' club is; `lock` holds the series until the transaction ends. */
  async seriesTodayInTx(
    tx: Tx,
    seriesId: string,
    options: { lock?: boolean } = {},
  ): Promise<string> {
    const series = await (options.lock ? repo.lockSeries : repo.findSeries)(tx, seriesId);
    if (!series) throw new DomainError("not_found");
    const club = await this.clubs.getClubInTx(tx, series.clubId);
    return localDate(this.now(), club.timeZone);
  }

  /**
   * "This and following": the series ends the day before the session; a new
   * series with the changes takes over the session and the ones after it
   * (detached sessions keep their changes). Returns the new series.
   */
  splitSeries(
    context: TenantContext,
    seriesId: string,
    input: SplitSeriesInput,
    options: { id?: string } = {},
  ): Promise<SeriesChange> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(SplitSeriesSchema, input);
      const current = await repo.lockSeries(tx, seriesId);
      if (!current) throw new DomainError("not_found");
      const session = await repo.findActivity(tx, data.activityId);
      if (session?.seriesId !== seriesId || !session.occurrenceOn) {
        throw new DomainError("not_a_series_session");
      }
      const club = await this.clubs.getClubInTx(tx, context.clubId);
      const day = session.occurrenceOn;
      if (day < localDate(this.now(), club.timeZone)) {
        throw new DomainError("series_change_in_past");
      }
      const { activityId: _activityId, ...changes } = data;
      const values = await this.seriesValues(tx, context.clubId, current, changes);
      const groupIds = await repo.seriesGroupIds(tx, seriesId);

      // At the first session there is nothing before it to keep: change the whole series.
      if (day === current.startsOn) {
        const series = await repo.updateSeries(tx, seriesId, values);
        const counts = await this.applyRules(tx, club, series, groupIds, day);
        await this.recordSplit(tx, context.clubId, seriesId, seriesId);
        return { series: await this.seriesView(tx, series), ...counts };
      }

      const later = await repo.seriesSessions(tx, seriesId, day);
      await repo.updateSeries(tx, seriesId, {
        endsOn: addDays(day, -1),
        materializedUntil: addDays(day, -1),
      });
      const successor = await repo.insertSeries(
        tx,
        {
          ...current,
          ...values,
          id: options.id ?? uuidv7(),
          startsOn: day,
          skipDates: (values.skipDates ?? current.skipDates).filter((d) => d >= day),
          createdByPersonId: actorPersonId(context),
          createdAt: undefined,
          updatedAt: undefined,
        },
        groupIds,
      );
      // The call-up goes on with the series (P2.10).
      await repo.copySeriesCallUp(tx, seriesId, successor.id);
      // And what other modules have on it (training plans).
      await this.hooks.seriesSplitInTx(tx, {
        fromSeriesId: seriesId,
        toSeriesId: successor.id,
        onDate: day,
      });
      await repo.moveSessionsToSeries(
        tx,
        later.map((s) => s.id),
        successor.id,
      );
      const counts = await this.applyRules(tx, club, successor, groupIds, day);
      await this.recordSplit(tx, context.clubId, seriesId, successor.id);
      return { series: await this.seriesView(tx, successor), ...counts };
    });
  }

  /**
   * Removes a date or a range of dates from a series (P1.14): every date of
   * its pattern in the range becomes a skipped date, and its sessions go as a
   * deleted session does (cancelled when someone answered). Not in the past.
   */
  skipDates(
    context: TenantContext,
    seriesId: string,
    input: SkipDatesInput,
  ): Promise<SeriesChange> {
    return this.db.withTenant(context, async (tx) => {
      const data = parseInput(SkipDatesSchema, input);
      const current = await repo.lockSeries(tx, seriesId);
      if (!current) throw new DomainError("not_found");
      const club = await this.clubs.getClubInTx(tx, context.clubId);
      if (data.from < localDate(this.now(), club.timeZone)) {
        throw new DomainError("series_change_in_past");
      }
      const to = data.to ?? data.from;
      const { sessions, skipped } = this.expand(club, current, data.from, to);
      const added = [...sessions.map((x) => x.date), ...skipped.map((x) => x.date)];
      const skipDates = [...new Set([...current.skipDates, ...added])].sort();
      if (skipDates.length > SKIP_DATES_MAX) throw new DomainError("invalid_input");
      const series = await repo.updateSeries(tx, seriesId, { skipDates });
      const groupIds = await repo.seriesGroupIds(tx, seriesId);
      const counts = await this.applyRules(tx, club, series, groupIds, data.from);
      await audit.record(tx, {
        action: "activity.series.dates_skipped",
        resourceType: "activity_series",
        resourceId: seriesId,
        changedFields: ["skip_dates"],
      });
      await outbox.publish(tx, "activity_series.changed", {
        clubId: context.clubId,
        seriesId,
        change: "updated",
      });
      return { series: await this.seriesView(tx, series), ...counts };
    });
  }

  /**
   * Brings a removed date back (P1.14): a session cancelled when the date was
   * removed is restored, otherwise the session is made again from the rule.
   */
  restoreDate(context: TenantContext, seriesId: string, date: string): Promise<SeriesChange> {
    return this.db.withTenant(context, async (tx) => {
      const current = await repo.lockSeries(tx, seriesId);
      if (!current?.skipDates.includes(date)) throw new DomainError("not_found");
      const club = await this.clubs.getClubInTx(tx, context.clubId);
      if (date < localDate(this.now(), club.timeZone)) {
        throw new DomainError("series_change_in_past");
      }
      const series = await repo.updateSeries(tx, seriesId, {
        skipDates: current.skipDates.filter((d) => d !== date),
      });
      const [kept] = (await repo.seriesSessions(tx, seriesId, date)).filter(
        (a) => a.occurrenceOn === date && a.status === "cancelled" && !a.detached,
      );
      if (kept) {
        await repo.updateActivity(tx, kept.id, {
          status: "scheduled",
          cancelledReason: null,
          sequence: kept.sequence + 1,
          changedAt: this.now(),
        });
      }
      const groupIds = await repo.seriesGroupIds(tx, seriesId);
      const counts = await this.applyRules(tx, club, series, groupIds, date);
      if (kept) {
        await repo.syncScheduleEntries(tx, { activityIds: [kept.id] });
        await this.publish(tx, context.clubId, kept.id, "restored");
      }
      await audit.record(tx, {
        action: "activity.series.date_restored",
        resourceType: "activity_series",
        resourceId: seriesId,
        changedFields: ["skip_dates"],
      });
      await outbox.publish(tx, "activity_series.changed", {
        clubId: context.clubId,
        seriesId,
        change: "updated",
      });
      return {
        series: await this.seriesView(tx, series),
        ...counts,
        created: counts.created + (kept ? 1 : 0),
      };
    });
  }

  /** Series whose sessions should reach further ahead (P1.14; the daily job, all clubs). */
  seriesToExtend(limit: number): Promise<{ id: string; clubId: string }[]> {
    const until = addDays(this.now().toISOString().slice(0, 10), SERIES_HORIZON_DAYS - 1);
    return this.db.withSystem("activities:extend_series", {}, (tx) =>
      repo.seriesToExtend(tx, until, limit),
    );
  }

  /**
   * Extends one series to the horizon (P1.14, ADR 0034): the sessions after
   * its last materialised date, as the system, in its club. Idempotent: the
   * sessions are keyed by their date.
   */
  extendSeries(clubId: string, seriesId: string): Promise<number> {
    return this.db.withSystem("activities:extend_series", { clubId }, async (tx) => {
      const series = await repo.lockSeries(tx, seriesId);
      if (!series) return 0;
      const club = await this.clubs.getClubInTx(tx, clubId);
      const today = localDate(this.now(), club.timeZone);
      const next = addDays(series.materializedUntil, 1);
      const groupIds = await repo.seriesGroupIds(tx, seriesId);
      const counts = await this.applyRules(tx, club, series, groupIds, next > today ? next : today);
      return counts.created;
    });
  }

  // --- Calendars ----------------------------------------------------------------------

  groupCalendar(
    context: TenantContext,
    groupId: string,
    query: { from: string; to: string; cursor?: string | undefined; limit: number },
  ): Promise<{ items: ActivityView[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      const range = checkedRange(query);
      const rows = await repo.groupCalendar(tx, groupId, {
        ...range,
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
      });
      return this.page(tx, context.clubId, rows, query.limit);
    });
  }

  clubCalendar(
    context: TenantContext,
    query: {
      from: string;
      to: string;
      groupId?: string | undefined;
      locationId?: string | undefined;
      cursor?: string | undefined;
      limit: number;
    },
  ): Promise<{ items: ActivityView[]; nextCursor: string | null }> {
    return this.db.withTenant(context, async (tx) => {
      const range = checkedRange(query);
      const rows = await repo.clubCalendar(tx, context.clubId, {
        ...range,
        groupId: query.groupId ?? null,
        locationId: query.locationId ?? null,
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
      });
      return this.page(tx, context.clubId, rows, query.limit);
    });
  }

  /** Scheduled activities at the same location whose times overlap (at most 200 pairs). */
  locationConflicts(
    context: TenantContext,
    locationId: string,
    query: { from: string; to: string },
  ): Promise<[ActivityView, ActivityView][]> {
    return this.db.withTenant(context, async (tx) => {
      const [location] = await repo.findLocations(tx, [locationId]);
      if (location?.clubId !== context.clubId) throw new DomainError("not_found");
      const pairs = await repo.locationConflicts(
        tx,
        context.clubId,
        locationId,
        checkedRange(query),
      );
      const ids = [...new Set(pairs.flat())];
      const rows = await repo.findActivities(tx, ids);
      const views = new Map(
        (await this.views(tx, context.clubId, rows)).map((v) => [v.activity.id, v]),
      );
      return pairs.flatMap(([a, b]) => {
        const first = views.get(a);
        const second = views.get(b);
        return first && second ? [[first, second] as [ActivityView, ActivityView]] : [];
      });
    });
  }

  // --- My schedule --------------------------------------------------------------------

  /**
   * The activities of these people's groups, across clubs (the caller decides
   * whose schedule the actor may see; row-level security limits it to the
   * actor and their wards). Group and club names come along.
   */
  schedule(
    context: ActorContext,
    input: {
      personIds: readonly string[];
      from: string;
      to: string;
      clubId?: string | undefined;
      cursor?: string | undefined;
      limit: number;
    },
  ): Promise<{
    items: ScheduleRow[];
    nextCursor: string | null;
    groups: Map<string, string>;
    clubs: Map<string, { name: string; timeZone: string }>;
    /** The people's call-ups taken back (P2.10), by activity. */
    revocations: Map<string, records.RevocationRow[]>;
  }> {
    return this.db.withActor(context, async (tx) => {
      const range = checkedRange(input);
      const rows = await repo.schedule(tx, {
        personIds: input.personIds,
        ...range,
        clubId: input.clubId ?? null,
        cursor: input.cursor ?? null,
        limit: input.limit + 1,
      });
      const items = rows.slice(0, input.limit);
      const groups = await repo.groupNames(tx, [...new Set(items.flatMap((r) => r.groupIds))]);
      const clubs = await this.clubs.findClubsInTx(tx, [...new Set(items.map((r) => r.clubId))]);
      const revoked = new Map<string, records.RevocationRow[]>();
      for (const r of await records.revocations(
        tx,
        items.map((i) => i.activityId),
        input.personIds,
      )) {
        revoked.set(r.activityId, [...(revoked.get(r.activityId) ?? []), r]);
      }
      return {
        items,
        nextCursor: rows.length > input.limit ? items.at(-1)!.activityId : null,
        groups,
        clubs: new Map(clubs.map((c) => [c.id, { name: c.name, timeZone: c.timeZone }])),
        revocations: revoked,
      };
    });
  }

  // --- Calendar feeds (P1.11) --------------------------------------------------------

  /**
   * "My schedule" for a feed: the same statement as the schedule, without
   * names or pages (at most `limit` rows), as the feed's owner.
   */
  scheduleForFeed(
    context: ActorContext,
    input: { personIds: readonly string[]; from: Date; to: Date; limit: number },
  ): Promise<{
    items: ScheduleRow[];
    groups: Map<string, string>;
    clubs: Map<string, { name: string; timeZone: string }>;
  }> {
    return this.db.withActor(context, async (tx) => {
      const items = await repo.schedule(tx, { ...input, clubId: null, cursor: null });
      const groups = await repo.groupNames(tx, [...new Set(items.flatMap((r) => r.groupIds))]);
      const clubs = await this.clubs.findClubsInTx(tx, [...new Set(items.map((r) => r.clubId))]);
      return {
        items,
        groups,
        clubs: new Map(clubs.map((c) => [c.id, { name: c.name, timeZone: c.timeZone }])),
      };
    });
  }

  /** One activity of these people's schedule (an answer link), or null if it is not theirs. */
  scheduleEntryFor(
    context: ActorContext,
    personIds: readonly string[],
    activityId: string,
  ): Promise<{ row: ScheduleRow; club: { name: string; timeZone: string } } | null> {
    return this.db.withActor(context, async (tx) => {
      const [row] = await repo.schedule(tx, {
        personIds,
        from: new Date(0),
        to: new Date("9999-01-01T00:00:00Z"),
        clubId: null,
        cursor: null,
        limit: 1,
        activityId,
      });
      if (!row) return null;
      const [club] = await this.clubs.findClubsInTx(tx, [row.clubId]);
      return { row, club: { name: club?.name ?? "", timeZone: club?.timeZone ?? "UTC" } };
    });
  }

  /** A group's or a club's activities for a feed, with the group names (one transaction). */
  feedEntries(
    context: TenantContext,
    target: { groupId: string } | { clubId: string },
    range: { from: Date; to: Date; limit: number },
  ): Promise<{ items: ScheduleRow[]; groups: Map<string, string> }> {
    return this.db.withTenant(context, async (tx) => {
      const items = await repo.feedEntries(tx, target, range);
      const groups = await repo.groupNames(tx, [...new Set(items.flatMap((r) => r.groupIds))]);
      return { items, groups };
    });
  }

  // --- Internals ----------------------------------------------------------------------

  /** The rule of a request: weekly by its slots when it names none (as before P1.14). */
  private ruleOf(data: { rule?: SeriesRule | undefined }): SeriesRule {
    return data.rule ?? WEEKLY_RULE;
  }

  /**
   * The last date a series' sessions should exist: its end, but never more
   * than the horizon ahead of today (P1.14), and never less than already made.
   */
  private horizon(
    club: { timeZone: string },
    endsOn: string | null,
    materializedUntil: string | null,
  ): string {
    let limit = addDays(localDate(this.now(), club.timeZone), SERIES_HORIZON_DAYS);
    if (materializedUntil && materializedUntil > limit) limit = materializedUntil;
    return endsOn !== null && endsOn < limit ? endsOn : limit;
  }

  private expand(
    club: { country: string; timeZone: string },
    rules: {
      rule: SeriesRule;
      slots: readonly SeriesSlot[];
      startsOn: string;
      endsOn: string | null;
      skipDates: readonly string[];
      skipPublicHolidays: boolean;
    },
    from: string,
    to: string,
  ): Expansion {
    const holidays = new Set<string>();
    if (rules.skipPublicHolidays) {
      const pack = getCountryPack(club.country);
      const first = Number((from < rules.startsOn ? rules.startsOn : from).slice(0, 4));
      const last = Number(to.slice(0, 4));
      for (let year = first; year <= last; year++) {
        for (const day of pack.publicHolidays(year)) holidays.add(day);
      }
    }
    try {
      return expandSeries({ ...rules, from, to, holidays, timeZone: club.timeZone });
    } catch (error) {
      return recurrenceError(error);
    }
  }

  /**
   * An activity's kind after an update. A client that does not know the
   * profile's kinds (P3.23) sends the base kind back as it got it: that
   * changes nothing. The name of a kind stays when the profile has changed.
   */
  private async changedKind(
    tx: Tx,
    current: repo.ActivityRow,
    data: Pick<UpdateActivityInput, "kind" | "kindLabel" | "profileKind">,
  ): Promise<Partial<repo.NewActivityRow>> {
    if (data.profileKind) {
      if (data.profileKind === current.profileKind) return {};
      const groupIds = await repo.groupIdsOf(tx, current.id);
      return this.profiles.kindInTx(tx, current.clubId, groupIds, data.profileKind);
    }
    if (
      current.profileKind !== null &&
      data.profileKind === undefined &&
      (data.kind ?? current.kind) === current.kind &&
      (!data.kindLabel || data.kindLabel === current.kindLabel)
    ) {
      return {};
    }
    const kind = data.kind ?? current.kind;
    // The label belongs to `other` activities only (P1.6b).
    const kept = current.profileKind === null ? current.kindLabel : null;
    return {
      kind,
      profileKind: null,
      kindLabel: kind !== "other" ? null : "kindLabel" in data ? (data.kindLabel ?? null) : kept,
    };
  }

  private async changedSeriesKind(
    tx: Tx,
    current: repo.SeriesRow,
    data: Pick<UpdateSeriesInput, "kind" | "profileKind">,
  ): Promise<Partial<repo.SeriesRow>> {
    if (data.profileKind) {
      if (data.profileKind === current.profileKind) return {};
      const groupIds = await repo.seriesGroupIds(tx, current.id);
      return this.profiles.kindInTx(tx, current.clubId, groupIds, data.profileKind);
    }
    if (data.profileKind === undefined && (data.kind ?? current.kind) === current.kind) return {};
    return { kind: data.kind ?? current.kind, profileKind: null, kindLabel: null };
  }

  /** The new column values of a series from an update (validated). */
  private async seriesValues(
    tx: Tx,
    clubId: string,
    current: repo.SeriesRow,
    data: Omit<UpdateSeriesInput, "from">,
  ): Promise<Partial<repo.SeriesRow>> {
    const values: Partial<repo.SeriesRow> = {
      ...(await this.changedSeriesKind(tx, current, data)),
      ...(data.title === undefined ? {} : { title: data.title }),
      ...(data.notes === undefined ? {} : { notes: data.notes ?? null }),
      ...(data.leaderNotes === undefined ? {} : { leaderNotes: data.leaderNotes ?? null }),
      ...(data.slots === undefined ? {} : { slots: data.slots }),
      ...(data.rule === undefined
        ? {}
        : {
            rule: { ...data.rule, interval: data.rule.interval ?? 1 },
            ...(data.rule.freq === "weekly" ? {} : { slots: [] }),
          }),
      ...(data.endsOn === undefined ? {} : { endsOn: data.endsOn }),
      ...(data.requestLead === undefined ? {} : { requestLead: data.requestLead ?? null }),
      ...(data.transportMode === undefined ? {} : { transportMode: data.transportMode ?? null }),
      ...(data.skipDates === undefined ? {} : { skipDates: [...new Set(data.skipDates)].sort() }),
      ...(data.skipPublicHolidays === undefined
        ? {}
        : { skipPublicHolidays: data.skipPublicHolidays }),
      ...(data.responseMode === undefined ? {} : { responseMode: data.responseMode }),
      ...(data.respondByMinutes === undefined
        ? {}
        : { respondByMinutes: data.respondByMinutes ?? null }),
    };
    if (data.locationId !== undefined || data.locationText !== undefined) {
      const locationId = data.locationId ?? null;
      if (locationId && locationId !== current.locationId) {
        await this.requireLocation(tx, clubId, locationId);
      }
      values.locationId = locationId;
      values.locationText = locationId ? null : (data.locationText ?? null);
    }
    if (data.slots !== undefined) await this.requireSlotLocations(tx, clubId, data.slots);
    return values;
  }

  /**
   * Makes the series' sessions on or after `from` follow its rules (the
   * diff described on updateSeries), and rewrites their calendar entries.
   */
  private async applyRules(
    tx: Tx,
    club: { country: string; timeZone: string },
    series: repo.SeriesRow,
    groupIds: readonly string[],
    from: string,
  ): Promise<{ created: number; updated: number; removed: number }> {
    // Sessions exist to the horizon (P1.14); later ones are made by the daily extension.
    const until = this.horizon(
      club,
      series.endsOn,
      series.endsOn === null ? series.materializedUntil : null,
    );
    const { sessions } = this.expand(club, series, from, until);
    const wanted = sessions.filter((s) => s.date >= from);
    const existing = await repo.seriesSessions(tx, series.id, from);
    const detachedDates = new Set(existing.filter((a) => a.detached).map((a) => a.occurrenceOn));
    const byDate = new Map(existing.filter((a) => !a.detached).map((a) => [a.occurrenceOn!, a]));
    const updates: Parameters<typeof repo.updateSessions>[1][number][] = [];
    const inserts: typeof wanted = [];
    for (const session of wanted) {
      if (detachedDates.has(session.date)) continue;
      const row = byDate.get(session.date);
      byDate.delete(session.date);
      if (!row) {
        inserts.push(session);
        continue;
      }
      const next = {
        id: row.id,
        startsAt: session.startsAt,
        endsAt: session.endsAt,
        kind: series.kind,
        kindLabel: series.kindLabel,
        profileKind: series.profileKind,
        title: series.title,
        notes: series.notes,
        leaderNotes: series.leaderNotes,
        ...placeOf(series, session.date),
        responseMode: series.responseMode,
        respondBy: respondByOf(series, session.startsAt),
        requestLead: series.requestLead,
        requestAt: requestAt(series.requestLead, session.startsAt, club.timeZone),
        transportMode: series.transportMode,
      };
      const shown =
        row.startsAt.getTime() !== next.startsAt.getTime() ||
        row.endsAt.getTime() !== next.endsAt.getTime() ||
        row.kind !== next.kind ||
        row.kindLabel !== next.kindLabel ||
        row.profileKind !== next.profileKind ||
        row.title !== next.title ||
        row.notes !== next.notes ||
        row.locationId !== next.locationId ||
        row.locationText !== next.locationText;
      const answers =
        row.responseMode !== next.responseMode ||
        row.respondBy?.getTime() !== next.respondBy?.getTime() ||
        row.requestAt?.getTime() !== next.requestAt?.getTime() ||
        JSON.stringify(row.requestLead) !== JSON.stringify(next.requestLead);
      if (
        shown ||
        answers ||
        row.leaderNotes !== next.leaderNotes ||
        row.transportMode !== next.transportMode
      ) {
        updates.push({ ...next, bump: shown });
      }
    }
    // Sessions no longer in the pattern: deleted, unless someone answered (or
    // attendance was taken); those are cancelled so the answers stay (ADR 0035).
    const dropped = [...byDate.values()];
    const kept = await records.withRecords(
      tx,
      dropped.map((a) => a.id),
    );
    const removed = dropped.filter((a) => !kept.has(a.id)).map((a) => a.id);
    const cancelled = dropped.filter((a) => kept.has(a.id) && a.status !== "cancelled");
    await repo.deleteActivities(tx, removed);
    await repo.updateSessions(tx, updates);
    for (const a of cancelled) {
      await repo.updateActivity(tx, a.id, {
        status: "cancelled",
        sequence: a.sequence + 1,
        changedAt: this.now(),
      });
    }
    const created = await this.insertSessions(tx, club, series, groupIds, inserts);
    if (until !== series.materializedUntil) {
      await repo.updateSeries(tx, series.id, { materializedUntil: until });
    }
    await repo.syncScheduleEntries(tx, {
      activityIds: [...updates.map((u) => u.id), ...cancelled.map((a) => a.id), ...created],
    });
    for (const a of cancelled) await this.publish(tx, series.clubId, a.id, "cancelled");
    return {
      created: created.length,
      updated: updates.length,
      removed: removed.length + cancelled.length,
    };
  }

  /** Inserts sessions of a series with its groups and calendar entries; returns their IDs. */
  private async insertSessions(
    tx: Tx,
    club: { timeZone: string },
    series: repo.SeriesRow,
    groupIds: readonly string[],
    sessions: readonly { date: string; startsAt: Date; endsAt: Date }[],
    sessionId?: (date: string) => string,
  ): Promise<string[]> {
    const rows = await repo.insertActivities(
      tx,
      sessions.map((s) => ({
        id: sessionId?.(s.date) ?? uuidv7(),
        clubId: series.clubId,
        seriesId: series.id,
        occurrenceOn: s.date,
        kind: series.kind,
        kindLabel: series.kindLabel,
        profileKind: series.profileKind,
        title: series.title,
        notes: series.notes,
        leaderNotes: series.leaderNotes,
        ...placeOf(series, s.date),
        startsAt: s.startsAt,
        endsAt: s.endsAt,
        responseMode: series.responseMode,
        respondBy: respondByOf(series, s.startsAt),
        requestLead: series.requestLead,
        requestAt: requestAt(series.requestLead, s.startsAt, club.timeZone),
        transportMode: series.transportMode,
        inviteesOnly: series.inviteesOnly,
        createdByPersonId: series.createdByPersonId,
      })),
    );
    const ids = rows.map((r) => r.id);
    await repo.insertActivityGroups(tx, series.clubId, ids, groupIds);
    // The series' call-up (P2.10): new sessions get its list, silently.
    if (series.inviteesOnly) await repo.callUpNewSessions(tx, series.clubId, series.id, ids);
    await repo.syncScheduleEntries(tx, { activityIds: ids });
    return ids;
  }

  private async recordSplit(
    tx: Tx,
    clubId: string,
    seriesId: string,
    successorId: string,
  ): Promise<void> {
    await audit.record(tx, {
      action: "activity.series.split",
      resourceType: "activity_series",
      resourceId: seriesId,
    });
    await outbox.publish(tx, "activity_series.changed", { clubId, seriesId, change: "split" });
    if (successorId !== seriesId) {
      await outbox.publish(tx, "activity_series.changed", {
        clubId,
        seriesId: successorId,
        change: "created",
      });
    }
  }

  private async publish(
    tx: Tx,
    clubId: string,
    activityId: string,
    change: "created" | "updated" | "cancelled" | "restored" | "deleted",
  ): Promise<void> {
    await outbox.publish(tx, "activity.changed", { clubId, activityId, change });
  }

  /** Groups of the club that are not archived (else not_found / group_archived). */
  private async requireGroups(tx: Tx, clubId: string, groupIds: readonly string[]): Promise<void> {
    const found = await repo.clubGroups(tx, clubId, groupIds);
    if (found.length !== groupIds.length) throw new DomainError("not_found");
    if (found.some((g) => g.archived)) throw new DomainError("group_archived");
  }

  /** The weekdays' own places (P2.7d) are the club's live places. */
  private async requireSlotLocations(
    tx: Tx,
    clubId: string,
    slots: readonly SeriesSlot[] | undefined,
  ): Promise<void> {
    const ids = new Set((slots ?? []).flatMap((s) => (s.locationId ? [s.locationId] : [])));
    for (const id of ids) await this.requireLocation(tx, clubId, id);
  }

  private async requireLocation(tx: Tx, clubId: string, locationId: string): Promise<void> {
    const [location] = await repo.findLocations(tx, [locationId]);
    if (location?.clubId !== clubId) throw new DomainError("not_found");
    if (location.archivedAt) throw new DomainError("location_archived");
  }

  private async page(
    tx: Tx,
    clubId: string,
    rows: repo.ActivityRow[],
    limit: number,
  ): Promise<{ items: ActivityView[]; nextCursor: string | null }> {
    const items = await this.views(tx, clubId, rows.slice(0, limit));
    return { items, nextCursor: rows.length > limit ? items.at(-1)!.activity.id : null };
  }

  private async views(
    tx: Tx,
    clubId: string,
    rows: readonly repo.ActivityRow[],
  ): Promise<ActivityView[]> {
    if (rows.length === 0) return [];
    const club = await this.clubs.getClubInTx(tx, clubId);
    const groups = await repo.groupsOfActivities(
      tx,
      rows.map((r) => r.id),
    );
    const locations = new Map(
      (
        await repo.findLocations(tx, [
          ...new Set(rows.flatMap((r) => (r.locationId ? [r.locationId] : []))),
        ])
      ).map((l) => [l.id, l]),
    );
    return rows.map((activity) => ({
      activity,
      groups: groups.get(activity.id) ?? [],
      location: activity.locationId ? (locations.get(activity.locationId) ?? null) : null,
      timeZone: club.timeZone,
    }));
  }

  private async seriesView(tx: Tx, series: repo.SeriesRow): Promise<SeriesView> {
    const club = await this.clubs.getClubInTx(tx, series.clubId);
    const groupIds = await repo.seriesGroupIds(tx, series.id);
    const groups = await repo.clubGroups(tx, series.clubId, groupIds);
    const [location] = series.locationId ? await repo.findLocations(tx, [series.locationId]) : [];
    return {
      series,
      groups: groups
        .map((g) => ({ id: g.id, name: g.name }))
        .sort((a, b) => a.name.localeCompare(b.name)),
      location: location ?? null,
      timeZone: club.timeZone,
      sessions: await repo.countSeriesSessions(tx, series.id),
    };
  }
}

/** A session's deadline from its series' minutes before the start. */
function respondByOf(series: { respondByMinutes: number | null }, startsAt: Date): Date | null {
  return series.respondByMinutes === null
    ? null
    : new Date(startsAt.getTime() - series.respondByMinutes * 60_000);
}

/** A query range as dates: `to` after `from`, at most CALENDAR_MAX_DAYS. */
function checkedRange(query: { from: string; to: string }): { from: Date; to: Date } {
  const from = new Date(query.from);
  const to = new Date(query.to);
  if (to.getTime() <= from.getTime()) throw new DomainError("invalid_input");
  if (to.getTime() - from.getTime() > CALENDAR_MAX_DAYS * DAY_MS) {
    throw new DomainError("range_too_long");
  }
  return { from, to };
}

/**
 * A session's place (P2.7d): its weekday's own place when the slot has one,
 * else the series'.
 */
function placeOf(
  series: { locationId: string | null; locationText: string | null; slots: readonly SeriesSlot[] },
  date: string,
): { locationId: string | null; locationText: string | null } {
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay() || 7;
  const slot = series.slots.find((s) => s.weekday === weekday && (s.locationId || s.locationText));
  if (slot)
    return {
      locationId: slot.locationId ?? null,
      locationText: slot.locationId ? null : (slot.locationText ?? null),
    };
  return { locationId: series.locationId, locationText: series.locationText };
}
