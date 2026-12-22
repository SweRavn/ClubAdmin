// SPDX-License-Identifier: AGPL-3.0-only
// Match documentation (P3.22, ADR 0072).
// - A match has one record with its own copy of the format and formation,
//   and an append-only log of events that every tool shares. What the
//   events mean (the clock, who keeps it, line-ups, minutes) is computed by
//   the pure functions of packages/shared, the same as in the app; this
//   module stores events, and rewrites what others need to query.
// - Events come in batches from devices that may have been offline. The
//   device's wrong clock is corrected from the time it says it is; an event
//   sent again changes nothing; one that cannot be used is refused by
//   itself, so the rest of the batch is kept.
// - A payload names people by their row in match_people, never by person:
//   merging and erasing people leaves the log untouched.
// IDs only in logs and audit events.

import { audit, type Database, type TenantContext, type Tx } from "@laganda/db";
import {
  type CreateMatchFormatInput,
  type CreateMatchFormationInput,
  CreateMatchFormationSchema,
  CreateMatchFormatSchema,
  deviceClockOffset,
  isMatchToolKey,
  localDate,
  MATCH_EVENTS_MAX,
  MATCH_FORMATIONS_MAX,
  MATCH_FORMATS_MAX,
  MATCH_TOOLS,
  matchClock,
  type MatchEvent,
  type MatchEventRefusal,
  type MatchFormatCopy,
  type MatchFormationCopy,
  type MatchFormatReference,
  type MatchToolKey,
  parseMatchEventBody,
  playingTime,
  type RecordMatchEventsInput,
  RecordMatchEventsSchema,
  type RolePermission,
  type SetMatchInput,
  SetMatchSchema,
  SHIPPED_MATCH_FORMATS,
  shippedMatchFormat,
  type UpdateMatchFormatInput,
  type UpdateMatchFormationInput,
  UpdateMatchFormationSchema,
  UpdateMatchFormatSchema,
  uuidv7Time,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { actorPersonId, parseInput } from "../../platform/domain/run.ts";
import type { ActivitiesService, AttendanceService } from "../activities/index.ts";
import type { ClubsService } from "../clubs/index.ts";
import type { MembershipsService } from "../memberships/index.ts";
import type { RealtimePublisher } from "../realtime/index.ts";
import type { ClubRolesService } from "../roles/index.ts";
import * as repo from "./matches.repository.ts";

const DAY_MS = 86_400_000;
/** How long before and after the activity something can have happened in it. */
const EVENT_MARGIN_MS = DAY_MS;
/** A team's numbers, read in one statement. */
const SQUAD_MAX = 500;

export interface MatchesDeps {
  activities: ActivitiesService;
  attendance: AttendanceService;
  clubs: ClubsService;
  memberships: MembershipsService;
  roles: ClubRolesService;
  realtime: RealtimePublisher;
  now?: () => Date;
}

/** The caller's tools per group of the activity, from the policies. */
export type ToolsByGroup = ReadonlyMap<string, readonly MatchToolKey[]>;

export interface FormatView {
  format: MatchFormatCopy;
  archived: boolean;
  formations: (MatchFormationCopy & { groupId: string | null; archived: boolean })[];
}

export interface EventView {
  id: string;
  tool: string;
  type: string;
  payload: Record<string, unknown>;
  occurredAt: Date;
  madeAt: Date;
  deviceId: string;
  replacesEventId: string | null;
}

export interface MatchView {
  activityId: string;
  groupId: string;
  tools: MatchToolKey[];
  record: repo.RecordRow | null;
  events: EventView[];
  players: { personId: string; jerseyNumber: number | null; expected: boolean }[];
  previous: { format: MatchFormatReference; formation: MatchFormatReference } | null;
  serverTime: Date;
}

export interface EventResult {
  id: string;
  status: "stored" | "known" | "refused";
  reason?: MatchEventRefusal;
}

/** Applies `change` to every person ID of a payload (MATCH_TOOLS: personId, personIds). */
function mapPeople(value: unknown, change: (id: string) => string): unknown {
  if (Array.isArray(value)) return (value as unknown[]).map((v) => mapPeople(v, change));
  if (value === null || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => {
      if (key === "personId" && typeof v === "string") return [key, change(v)];
      if (key === "personIds" && Array.isArray(v)) {
        return [key, (v as unknown[]).map((id) => (typeof id === "string" ? change(id) : id))];
      }
      return [key, mapPeople(v, change)];
    }),
  );
}
function peopleIn(payload: unknown): string[] {
  const ids: string[] = [];
  mapPeople(payload, (id) => {
    ids.push(id);
    return id;
  });
  return ids;
}

/** When an event was recorded, by the server's clock: its ID says it in the device's. */
function madeAt(row: repo.EventRow): Date {
  if (row.replacesEventId === null) return row.occurredAt;
  const offset = row.occurredAt.getTime() - row.deviceOccurredAt.getTime();
  return new Date(uuidv7Time(row.id) + offset);
}

function toMatchEvents(rows: readonly repo.EventRow[], who: Map<string, string>): MatchEvent[] {
  return rows.flatMap((row): MatchEvent[] => {
    const payload = mapPeople(row.payload, (id) => who.get(id) ?? id);
    const body = parseMatchEventBody(row.tool, row.type, payload);
    if (!body) return [];
    return [
      {
        ...body,
        id: row.id,
        at: row.occurredAt.getTime(),
        madeAt: madeAt(row).getTime(),
        deviceId: row.deviceId,
        replacesEventId: row.replacesEventId,
      },
    ];
  });
}

export class MatchesService {
  private readonly db: Database;
  private readonly deps: MatchesDeps;
  private readonly now: () => Date;

  constructor(db: Database, deps: MatchesDeps) {
    this.db = db;
    this.deps = deps;
    this.now = deps.now ?? (() => new Date());
  }

  // --- Formats and formations -----------------------------------------------------

  /** Shipped formats and the club's own; formations of these teams (of all with null). */
  formats(
    context: TenantContext,
    options: { groupIds: readonly string[] | null; archived: boolean },
  ): Promise<FormatView[]> {
    return this.db.withTenant(context, (tx) => this.formatsInTx(tx, context.clubId, options));
  }

  private async formatsInTx(
    tx: Tx,
    clubId: string,
    options: { groupIds: readonly string[] | null; archived: boolean },
  ): Promise<FormatView[]> {
    const own = await repo.formats(tx, clubId, options);
    const formations = await repo.formations(tx, clubId, options);
    const toCopy = (f: repo.FormationRow) => ({
      id: f.id,
      key: null,
      name: f.name,
      positions: f.positions,
      groupId: f.groupId,
      archived: f.archived,
    });
    return [
      ...SHIPPED_MATCH_FORMATS.map((s) => ({
        format: { id: null, key: s.key, ...s.format },
        archived: false,
        formations: [
          ...s.formations.map((f) => ({ id: null, ...f, groupId: null, archived: false })),
          ...formations.filter((f) => f.formatKey === s.key).map(toCopy),
        ],
      })),
      ...own.map((o) => ({
        format: { id: o.id, key: null, ...o.content },
        archived: o.archived,
        formations: formations.filter((f) => f.formatId === o.id).map(toCopy),
      })),
    ];
  }

  createFormat(context: TenantContext, input: CreateMatchFormatInput): Promise<FormatView> {
    const content = parseInput(CreateMatchFormatSchema, input);
    return this.db.withTenant(context, async (tx) => {
      await repo.lockFormats(tx, context.clubId);
      const all = await repo.formats(tx, context.clubId, { archived: false });
      if (all.length >= MATCH_FORMATS_MAX) throw new DomainError("match_formats_full");
      const id = await repo.saveFormat(tx, context.clubId, null, { content, archived: false });
      await audit.record(tx, {
        action: "match_format.created",
        resourceType: "match_format",
        resourceId: id,
      });
      return { format: { id, key: null, ...content }, archived: false, formations: [] };
    });
  }

  updateFormat(
    context: TenantContext,
    formatId: string,
    input: UpdateMatchFormatInput,
  ): Promise<FormatView> {
    const patch = parseInput(UpdateMatchFormatSchema, input);
    return this.db.withTenant(context, async (tx) => {
      await repo.lockFormats(tx, context.clubId);
      const [row] = await repo.formats(tx, context.clubId, { id: formatId, archived: true });
      if (!row) throw new DomainError("not_found");
      const formations = (
        await repo.formations(tx, context.clubId, { groupIds: null, archived: false })
      ).filter((f) => f.formatId === formatId);
      const next = {
        content: patch.format ?? row.content,
        archived: patch.archived ?? row.archived,
      };
      if (
        next.content.playersOnPitch !== row.content.playersOnPitch &&
        formations.some((f) => f.positions.length !== next.content.playersOnPitch)
      ) {
        throw new DomainError("match_format_in_use");
      }
      const changed = [
        ...(patch.format ? ["format"] : []),
        ...(next.archived === row.archived ? [] : ["archived_at"]),
      ];
      if (changed.length > 0) {
        await repo.saveFormat(tx, context.clubId, formatId, next);
        await audit.record(tx, {
          action: "match_format.changed",
          resourceType: "match_format",
          resourceId: formatId,
          changedFields: changed,
        });
      }
      return {
        format: { id: formatId, key: null, ...next.content },
        archived: next.archived,
        formations: formations.map((f) => ({
          id: f.id,
          key: null,
          name: f.name,
          positions: f.positions,
          groupId: f.groupId,
          archived: f.archived,
        })),
      };
    });
  }

  /** A formation of the club (groupId null) or of one team. */
  createFormation(
    context: TenantContext,
    groupId: string | null,
    input: CreateMatchFormationInput,
  ): Promise<FormatView["formations"][number]> {
    const data = parseInput(CreateMatchFormationSchema, input);
    return this.db.withTenant(context, async (tx) => {
      await repo.lockFormats(tx, context.clubId);
      const format = await this.formatOf(tx, context.clubId, data.format);
      if (!format) throw new DomainError("match_format_unknown");
      if (data.positions.length !== format.playersOnPitch) {
        throw new DomainError("match_formation_size");
      }
      const all = await repo.formations(tx, context.clubId, { groupIds: null, archived: false });
      if (all.length >= MATCH_FORMATIONS_MAX) throw new DomainError("match_formats_full");
      const value = {
        groupId,
        formatId: format.id,
        formatKey: format.key,
        name: data.name,
        positions: data.positions,
        archived: false,
      };
      const id = await repo.saveFormation(tx, context.clubId, null, value);
      await audit.record(tx, {
        action: "match_formation.created",
        resourceType: "match_formation",
        resourceId: id,
      });
      return {
        id,
        key: null,
        name: value.name,
        positions: value.positions,
        groupId,
        archived: false,
      };
    });
  }

  updateFormation(
    context: TenantContext,
    groupId: string | null,
    formationId: string,
    input: UpdateMatchFormationInput,
  ): Promise<FormatView["formations"][number]> {
    const patch = parseInput(UpdateMatchFormationSchema, input);
    return this.db.withTenant(context, async (tx) => {
      await repo.lockFormats(tx, context.clubId);
      const [row] = await repo.formations(tx, context.clubId, {
        id: formationId,
        groupIds: null,
        archived: true,
      });
      // The club's formations are not the team's to change, nor the reverse.
      if (!row || row.groupId !== groupId) throw new DomainError("not_found");
      if (patch.positions && patch.positions.length !== row.positions.length) {
        throw new DomainError("match_formation_size");
      }
      const next = {
        ...row,
        name: patch.name ?? row.name,
        positions: patch.positions ?? row.positions,
        archived: patch.archived ?? row.archived,
      };
      const changed = [
        ...(next.name === row.name ? [] : ["name"]),
        ...(patch.positions ? ["positions"] : []),
        ...(next.archived === row.archived ? [] : ["archived_at"]),
      ];
      if (changed.length > 0) {
        await repo.saveFormation(tx, context.clubId, formationId, next);
        await audit.record(tx, {
          action: "match_formation.changed",
          resourceType: "match_formation",
          resourceId: formationId,
          changedFields: changed,
        });
      }
      return {
        id: formationId,
        key: null,
        name: next.name,
        positions: next.positions,
        groupId,
        archived: next.archived,
      };
    });
  }

  private async formatOf(
    tx: Tx,
    clubId: string,
    reference: MatchFormatReference,
  ): Promise<MatchFormatCopy | null> {
    if ("key" in reference) {
      const shipped = shippedMatchFormat(reference.key);
      return shipped ? { id: null, key: shipped.key, ...shipped.format } : null;
    }
    const [row] = await repo.formats(tx, clubId, { id: reference.id, archived: false });
    return row ? { id: row.id, key: null, ...row.content } : null;
  }

  /** The formation if it can be chosen for the format in this team, else null. */
  private async formationOf(
    tx: Tx,
    clubId: string,
    groupId: string,
    format: MatchFormatCopy,
    reference: MatchFormatReference,
  ): Promise<MatchFormationCopy | null> {
    if ("key" in reference) {
      const shipped = format.key
        ? shippedMatchFormat(format.key)?.formations.find((f) => f.key === reference.key)
        : undefined;
      return shipped ? { id: null, ...shipped } : null;
    }
    const [row] = await repo.formations(tx, clubId, {
      id: reference.id,
      groupIds: [groupId],
      archived: false,
    });
    if (!row || row.formatId !== format.id || row.formatKey !== format.key) return null;
    return { id: row.id, key: null, name: row.name, positions: row.positions };
  }

  // --- The match --------------------------------------------------------------------

  /** The caller's tools that the club uses. */
  private async enabledTools(
    tx: Tx,
    clubId: string,
    tools: readonly MatchToolKey[],
  ): Promise<MatchToolKey[]> {
    const club = await this.deps.clubs.getClubInTx(tx, clubId);
    const off = new Set<MatchToolKey>(club.matchPlayingTime ? [] : ["playing_time"]);
    const own = tools.filter((t) => MATCH_TOOLS[t].permission !== "any_tool" && !off.has(t));
    return own.length === 0
      ? []
      : tools.filter((t) => MATCH_TOOLS[t].permission === "any_tool" || own.includes(t));
  }

  /** The match, whose it is and what the caller may do in it. */
  private async open(
    tx: Tx,
    context: TenantContext,
    activityId: string,
    byGroup: ToolsByGroup,
    options: { lock?: boolean; groupId?: string } = {},
  ) {
    const [activity] = await this.deps.activities.activitiesInTx(tx, [activityId]);
    if (!activity) throw new DomainError("not_found");
    if (activity.kind !== "match") throw new DomainError("match_not_a_match");
    const record = await repo.findRecord(tx, activityId, options);
    const usable = [...byGroup].filter(([, tools]) => tools.length > 0).map(([id]) => id);
    // The record's team decides; before there is one, the caller's own.
    const groupId = options.groupId ?? record?.groupId ?? usable[0];
    if (!groupId || !usable.includes(groupId)) throw new DomainError("not_allowed");
    const tools = await this.enabledTools(tx, context.clubId, byGroup.get(groupId) ?? []);
    return { activity, record, groupId, tools };
  }

  match(context: TenantContext, activityId: string, byGroup: ToolsByGroup): Promise<MatchView> {
    return this.db.withTenant(context, async (tx) => {
      const { record, groupId, tools } = await this.open(tx, context, activityId, byGroup);
      const seesPeople = tools.includes("playing_time");
      const events = record && tools.length > 0 ? await repo.events(tx, record.id) : [];
      const people = record && seesPeople ? await repo.people(tx, record.id) : [];
      const who = new Map(people.flatMap((p) => (p.personId ? [[p.id, p.personId]] : [])));

      const players: MatchView["players"] = [];
      if (seesPeople) {
        const squad = await this.deps.attendance.matchSquadInTx(tx, activityId);
        const numbers = new Map(
          (
            await this.deps.memberships.kitRosterInTx(
              tx,
              context.clubId,
              { groupId, members: "group" },
              { cursor: null, limit: SQUAD_MAX },
            )
          ).map((k) => [k.personId, k.jerseyNumber]),
        );
        const listed = new Set(squad.map((p) => p.personId));
        // Added by a coach during the match, from elsewhere in the club.
        const played = [...new Set(who.values())].filter((id) => !listed.has(id));
        const inEvents = new Set(
          events.flatMap((e) => peopleIn(e.payload).map((id) => who.get(id) ?? id)),
        );
        for (const p of [
          ...squad,
          ...played
            .filter((id) => inEvents.has(id))
            .map((personId) => ({ personId, expected: false })),
        ]) {
          players.push({ ...p, jerseyNumber: numbers.get(p.personId) ?? null });
        }
      }

      return {
        activityId,
        groupId,
        tools,
        record: tools.length > 0 ? record : null,
        events: events
          .filter((e) => isMatchToolKey(e.tool) && tools.includes(e.tool))
          .map((e) => ({
            id: e.id,
            tool: e.tool,
            type: e.type,
            payload: mapPeople(e.payload, (id) => who.get(id) ?? id) as Record<string, unknown>,
            occurredAt: e.occurredAt,
            madeAt: madeAt(e),
            deviceId: e.deviceId,
            replacesEventId: e.replacesEventId,
          })),
        players,
        previous:
          record || tools.length === 0
            ? null
            : await this.previous(tx, context.clubId, groupId, activityId),
        serverTime: this.now(),
      };
    });
  }

  private async previous(
    tx: Tx,
    clubId: string,
    groupId: string,
    activityId: string,
  ): Promise<MatchView["previous"]> {
    const last = await repo.previousRecord(tx, groupId, activityId);
    if (!last) return null;
    const refer = (copy: { id: string | null; key: string | null }): MatchFormatReference =>
      copy.id ? { id: copy.id } : { key: copy.key ?? "" };
    const format = await this.formatOf(tx, clubId, refer(last.format));
    const formation =
      format && (await this.formationOf(tx, clubId, groupId, format, refer(last.formation)));
    return formation ? { format: refer(last.format), formation: refer(last.formation) } : null;
  }

  /** Chooses format and formation; again until the match starts. Choosing the same changes nothing. */
  setMatch(
    context: TenantContext,
    activityId: string,
    byGroup: ToolsByGroup,
    input: SetMatchInput,
  ): Promise<void> {
    const data = parseInput(SetMatchSchema, input);
    return this.db.withTenant(context, async (tx) => {
      const { record, groupId, tools } = await this.open(tx, context, activityId, byGroup, {
        lock: true,
        ...(data.groupId ? { groupId: data.groupId } : {}),
      });
      if (tools.length === 0) throw new DomainError("not_allowed");
      const same = (
        copy: { id: string | null; key: string | null },
        reference: MatchFormatReference,
      ) => ("id" in reference ? copy.id === reference.id : copy.key === reference.key);
      if (
        record?.groupId === groupId &&
        same(record.format, data.format) &&
        same(record.formation, data.formation)
      ) {
        return;
      }
      if (record && record.status !== "not_started") throw new DomainError("match_started");
      const format = await this.formatOf(tx, context.clubId, data.format);
      const formation =
        format && (await this.formationOf(tx, context.clubId, groupId, format, data.formation));
      if (!format || !formation) throw new DomainError("match_format_unknown");
      const value = { clubId: context.clubId, activityId, groupId, format, formation };
      const created = record ? null : await repo.insertRecord(tx, value);
      const id = record?.id ?? created;
      // Another device created it in between: the app reads it and chooses again.
      if (!id) throw new DomainError("match_started");
      if (record) await repo.setFormat(tx, id, value);
      await audit.record(tx, {
        action: record ? "match.setup_changed" : "match.documented",
        resourceType: "match",
        resourceId: activityId,
        ...(record ? { changedFields: ["format", "formation"] } : {}),
      });
    });
  }

  /** Stores a device's events and recomputes what follows from them. */
  async recordEvents(
    context: TenantContext,
    activityId: string,
    byGroup: ToolsByGroup,
    input: RecordMatchEventsInput,
  ): Promise<{ results: EventResult[]; clockOffsetMs: number }> {
    const data = parseInput(RecordMatchEventsSchema, input);
    const { results, clockOffsetMs, notify } = await this.db.withTenant(context, async (tx) => {
      const { activity, record, groupId, tools } = await this.open(
        tx,
        context,
        activityId,
        byGroup,
        { lock: true },
      );
      if (!record) throw new DomainError("not_found");
      const now = this.now();
      const stored = await repo.events(tx, record.id);
      const known = new Set(stored.map((e) => e.id));
      const people = await repo.people(tx, record.id);
      const slot = new Map(people.flatMap((p) => (p.personId ? [[p.personId, p.id]] : [])));

      const earlier = stored
        .filter((e) => e.deviceId === data.deviceId)
        .reduce<repo.EventRow | null>((last, e) => (last && last.id > e.id ? last : e), null);
      const offset = deviceClockOffset(
        now.getTime(),
        Date.parse(data.sentAt),
        earlier && earlier.occurredAt.getTime() - earlier.deviceOccurredAt.getTime(),
      );

      // Who the new events name, checked together.
      const named = [
        ...new Set(data.events.flatMap((e) => peopleIn(e.payload)).filter((id) => !slot.has(id))),
      ];
      const allowed = new Set<string>();
      if (named.length > 0 && tools.includes("playing_time")) {
        const members = await this.deps.memberships.activeMembersInTx(tx, context.clubId, named);
        const missing = named.some((id) => !members.has(id));
        const squad = missing ? await this.deps.attendance.matchSquadInTx(tx, activityId) : [];
        for (const id of [...members, ...squad.map((p) => p.personId)]) allowed.add(id);
      }

      const from = activity.startsAt.getTime() - EVENT_MARGIN_MS;
      const to = activity.endsAt.getTime() + EVENT_MARGIN_MS;
      const refusal = (
        e: (typeof data.events)[number],
        count: number,
      ): MatchEventRefusal | null => {
        const body = parseMatchEventBody(e.tool, e.type, e.payload);
        if (!body) return "invalid";
        if (!tools.includes(body.tool)) return "not_allowed";
        if (count >= MATCH_EVENTS_MAX) return "full";
        const at = Date.parse(e.occurredAt) + offset;
        if (at < from || at > to) return "out_of_range";
        return peopleIn(e.payload).some((id) => !slot.has(id) && !allowed.has(id))
          ? "person_unknown"
          : null;
      };

      const results: EventResult[] = [];
      const fresh: (typeof data.events)[number][] = [];
      for (const e of data.events) {
        if (known.has(e.id)) {
          results.push({ id: e.id, status: "known" });
          continue;
        }
        const reason = refusal(e, stored.length + fresh.length);
        if (reason) {
          results.push({ id: e.id, status: "refused", reason });
          continue;
        }
        known.add(e.id);
        fresh.push(e);
        results.push({ id: e.id, status: "stored" });
      }
      if (fresh.length === 0) return { results, clockOffsetMs: offset, notify: [] };

      const actor = actorPersonId(context);
      const wanted = [actor, ...fresh.flatMap((e) => peopleIn(e.payload))];
      const added = await repo.addPeople(tx, { clubId: context.clubId, id: record.id }, [
        ...new Set(wanted.filter((id) => !slot.has(id))),
      ]);
      for (const p of added) slot.set(p.personId, p.id);
      const rows = fresh.map((e): repo.EventRow => {
        const device = new Date(e.occurredAt);
        return {
          id: e.id,
          tool: e.tool,
          type: e.type,
          payload: mapPeople(e.payload, (id) => slot.get(id) ?? id) as Record<string, unknown>,
          occurredAt: new Date(device.getTime() + offset),
          deviceOccurredAt: device,
          deviceId: data.deviceId,
          replacesEventId: e.replacesEventId,
        };
      });
      const inserted = await repo.insertEvents(
        tx,
        { clubId: context.clubId, id: record.id, recordedBy: slot.get(actor)! },
        rows,
      );
      // An ID used in another match (never by our apps) is not stored here.
      for (const result of results) {
        if (result.status === "stored" && !inserted.has(result.id)) {
          result.status = "refused";
          result.reason = "invalid";
        }
      }

      const who = new Map(people.flatMap((p) => (p.personId ? [[p.id, p.personId]] : [])));
      for (const p of added) who.set(p.id, p.personId);
      const log = toMatchEvents([...stored, ...rows.filter((r) => inserted.has(r.id))], who);
      const clock = matchClock(log);
      await repo.setState(tx, record.id, {
        status: clock.status,
        clockKeeper: clock.keeper,
        startedAt: clock.startedAt === null ? null : new Date(clock.startedAt),
        finishedAt: clock.finishedAt === null ? null : new Date(clock.finishedAt),
      });
      // Also when only the clock changed: the minutes follow it.
      if (log.some((e) => e.tool === "playing_time")) {
        const club = await this.deps.clubs.getClubInTx(tx, context.clubId);
        const state = playingTime(
          log,
          { formation: record.formation, squad: [] },
          Math.max(now.getTime(), clock.finishedAt ?? 0),
        );
        const persons = new Set(who.values());
        await repo.setPlayingTimes(
          tx,
          {
            clubId: context.clubId,
            id: record.id,
            groupId: record.groupId,
            playedOn: localDate(activity.startsAt, club.timeZone),
          },
          // Without those who are erased: their row in the match names nobody.
          [...state.players]
            .filter(([personId]) => persons.has(personId))
            .map(([personId, t]) => ({
              personId,
              seconds: Math.round(t.ms / 1000),
              periods: t.periods,
              started: t.started,
            })),
        );
      }

      // Substitutions are not audited (the log keeps them); these are.
      const stands = fresh.filter((e) => inserted.has(e.id));
      if (stands.some((e) => e.type === "keeper_claimed" && e.payload.takeover === true)) {
        await audit.record(tx, {
          action: "match.taken_over",
          resourceType: "match",
          resourceId: activityId,
        });
      }
      if (record.status === "finished" && stands.some((e) => e.replacesEventId !== null)) {
        await audit.record(tx, {
          action: "match.corrected",
          resourceType: "match",
          resourceId: activityId,
        });
      }
      const permissions = Object.values(MATCH_TOOLS).flatMap((t): RolePermission[] =>
        t.permission === "any_tool" ? [] : [t.permission],
      );
      return {
        results,
        clockOffsetMs: offset,
        notify: [actor, ...(await this.deps.roles.groupHoldersInTx(tx, groupId, permissions))],
      };
    });
    if (notify.length > 0) {
      await this.deps.realtime.toPeople(notify, {
        type: "match.changed",
        clubId: context.clubId,
        activityId,
      });
    }
    return { results, clockOffsetMs };
  }
}
