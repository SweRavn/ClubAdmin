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
  formSuits,
  type GroupMatchFormats,
  happensInMatch,
  inWay,
  isMatchToolKey,
  localDate,
  MATCH_EVENTS_MAX,
  MATCH_FORMATIONS_MAX,
  MATCH_FORMATS_MAX,
  MATCH_TOOLS,
  type MatchClock,
  matchClock,
  type MatchEvent,
  type MatchEventRefusal,
  type MatchFormatContent,
  type MatchFormatCopy,
  type MatchFormationCopy,
  type MatchFormatReference,
  matchScore,
  type MatchToolKey,
  onlyFormOf,
  parseMatchEventBody,
  playingTime,
  type PlayingTimeQuery,
  type PutMatchRuleNoteInput,
  PutMatchRuleNoteSchema,
  type RecordMatchEventsInput,
  RecordMatchEventsSchema,
  type RolePermission,
  type SetGroupMatchFormatsInput,
  SetGroupMatchFormatsSchema,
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
import type { ActivityProfilesService, AppliedProfile } from "../activity-profiles/index.ts";
import type { ClubsService } from "../clubs/index.ts";
import type { GroupsService } from "../groups/index.ts";
import type { MembershipsService } from "../memberships/index.ts";
import type { RealtimePublisher } from "../realtime/index.ts";
import type { ClubRolesService } from "../roles/index.ts";
import * as repo from "./matches.repository.ts";

const DAY_MS = 86_400_000;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
/** What a rule note is kept by: a shipped form's key, or the ID of the club's own. */
const formOf = (format: { id: string | null; key: string | null }): string =>
  format.id ?? format.key ?? "";
/** How long before and after the activity something can have happened in it. */
const EVENT_MARGIN_MS = DAY_MS;
/** A team's numbers, read in one statement. */
const SQUAD_MAX = 500;

export interface MatchesDeps {
  activities: ActivitiesService;
  attendance: AttendanceService;
  clubs: ClubsService;
  groups: GroupsService;
  profiles: ActivityProfilesService;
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
  previous: { format: MatchFormatReference; formation: MatchFormatReference; way?: string } | null;
  teamFormats: MatchFormatReference[];
  serverTime: Date;
}

export interface SeasonView {
  period: { from: string; to: string };
  unit: "time" | "set";
  matches: number;
  items: (repo.SeasonRow & { jerseyNumber: number | null })[];
  nextCursor: string | null;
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

const BASE_FIELDS: ReadonlySet<string> = new Set([
  "name",
  "sport",
  "periodKind",
  "periodCount",
  "periodSeconds",
  "clockStops",
  "playersOnPitch",
  "pitch",
]);

/**
 * A changed format. A client from before P3.24 sends only the format's own
 * fields: what the form says stays, except the ways when the periods no
 * longer are theirs.
 */
function keepForm(before: MatchFormatContent, after: MatchFormatContent): MatchFormatContent {
  if (Object.keys(after).some((k) => !BASE_FIELDS.has(k))) return after;
  const { ways, ...kept } = before;
  const same =
    ways?.[0]?.periodKind === after.periodKind &&
    ways[0].periodCount === after.periodCount &&
    ways[0].periodSeconds === after.periodSeconds;
  return { ...kept, ...(same ? { ways } : {}), ...after };
}

/** How a match that is over ended, or null (going on, or nobody kept the score). */
function resultOf(
  log: readonly MatchEvent[],
  clock: MatchClock,
  format: MatchFormatCopy,
): repo.MatchResult | null {
  if (clock.status !== "finished" || !log.some((e) => e.tool === "score")) return null;
  const { total, sets } = matchScore(log, clock);
  return { ...total, sets: format.periodKind === "set" ? sets : null };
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
        content: patch.format ? keepForm(row.content, patch.format) : row.content,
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

  // --- The forms a team plays, and the club's notes on the rules (P3.24) ---------------

  /** The team's forms in its order, with the club's notes; one that is gone is left out. */
  groupFormats(
    context: TenantContext,
    groupId: string,
  ): Promise<Omit<GroupMatchFormats, "canManage">> {
    return this.db.withTenant(context, (tx) => this.groupFormatsInTx(tx, context.clubId, groupId));
  }

  private async groupFormatsInTx(tx: Tx, clubId: string, groupId: string) {
    const profile = await this.deps.profiles.forGroupInTx(tx, groupId);
    const { formats, source, from } = await this.formsOf(tx, clubId, groupId, profile);
    const notes = await repo.ruleNotes(tx, clubId, formats.map(formOf));
    return {
      items: formats.map((format) => ({ format, note: notes.get(formOf(format)) ?? null })),
      source,
      from,
    };
  }

  /**
   * The forms the team plays: its own choice, that of the nearest group above
   * it, or the only one its sport has. A form of another sport than the
   * profile's does not count, so a change of sport, also in a section above
   * or in the club, never leaves the old sport's forms on a team.
   */
  private async formsOf(
    tx: Tx,
    clubId: string,
    groupId: string,
    { content }: Pick<AppliedProfile, "content">,
  ): Promise<{
    formats: MatchFormatCopy[];
    source: NonNullable<GroupMatchFormats["source"]>;
    from: { id: string; name: string } | null;
  }> {
    const chosen =
      (await this.firstThatSuits(tx, clubId, content, await repo.groupFormats(tx, groupId))) ??
      (await this.firstThatSuits(tx, clubId, content, await repo.formatsAbove(tx, groupId)));
    if (chosen) {
      return {
        formats: chosen.formats,
        source: chosen.group ? "above" : "group",
        from: chosen.group,
      };
    }
    const only = onlyFormOf(content, SHIPPED_MATCH_FORMATS);
    return only
      ? { formats: [{ id: null, key: only.key, ...only.format }], source: "profile", from: null }
      : { formats: [], source: "none", from: null };
  }

  /** The first of the choices that has forms of the profile's sport, with those forms. */
  private async firstThatSuits(
    tx: Tx,
    clubId: string,
    content: AppliedProfile["content"],
    choices: readonly repo.ChosenFormats[],
  ): Promise<{ formats: MatchFormatCopy[]; group: { id: string; name: string } | null } | null> {
    // The club's own are read together, and only when somebody chose one.
    const own = choices.some((c) => c.formats.some((r) => "id" in r))
      ? await repo.formats(tx, clubId, { archived: false })
      : [];
    for (const { group, formats: references } of choices) {
      const formats = references
        .flatMap((r): MatchFormatCopy[] => {
          if ("key" in r) {
            const shipped = shippedMatchFormat(r.key);
            return shipped ? [{ id: null, key: shipped.key, ...shipped.format }] : [];
          }
          const row = own.find((f) => f.id === r.id);
          return row ? [{ id: row.id, key: null, ...row.content }] : [];
        })
        .filter((f) => formSuits(content, f));
      if (formats.length > 0) return { formats, group };
    }
    return null;
  }

  setGroupFormats(
    context: TenantContext,
    groupId: string,
    input: SetGroupMatchFormatsInput,
  ): Promise<Omit<GroupMatchFormats, "canManage">> {
    const { formats } = parseInput(SetGroupMatchFormatsSchema, input);
    const wanted = formats.map((r) => JSON.stringify(r));
    if (new Set(wanted).size !== wanted.length) throw new DomainError("match_format_unknown");
    return this.db.withTenant(context, async (tx) => {
      const own = formats.some((r) => "id" in r)
        ? await repo.formats(tx, context.clubId, { archived: false })
        : [];
      const found = formats.map((r) =>
        "key" in r ? shippedMatchFormat(r.key)?.format : own.find((f) => f.id === r.id)?.content,
      );
      if (!found.every((f) => f !== undefined)) throw new DomainError("match_format_unknown");
      const { content } = await this.deps.profiles.forGroupInTx(tx, groupId);
      if (!found.every((f) => formSuits(content, f))) {
        throw new DomainError("match_format_other_sport");
      }
      await repo.setGroupFormats(tx, context.clubId, groupId, formats);
      await audit.record(tx, {
        action: "group.match_formats.changed",
        resourceType: "group",
        resourceId: groupId,
        changedFields: ["formats"],
      });
      return this.groupFormatsInTx(tx, context.clubId, groupId);
    });
  }

  ruleNote(context: TenantContext, form: string): Promise<string | null> {
    return this.db.withTenant(context, async (tx) => {
      const notes = await repo.ruleNotes(tx, context.clubId, [form]);
      return notes.get(form) ?? null;
    });
  }

  setRuleNote(
    context: TenantContext,
    form: string,
    input: PutMatchRuleNoteInput,
  ): Promise<string | null> {
    const { note } = parseInput(PutMatchRuleNoteSchema, input);
    return this.db.withTenant(context, async (tx) => {
      const known =
        shippedMatchFormat(form) !== undefined ||
        (UUID.test(form) &&
          (await repo.formats(tx, context.clubId, { id: form, archived: true })).length > 0);
      if (!known) throw new DomainError("not_found");
      await repo.setRuleNote(tx, context.clubId, form, note);
      await audit.record(tx, {
        action: "match_rule_note.changed",
        resourceType: "club",
        resourceId: context.clubId,
        changedFields: ["text"],
      });
      return note;
    });
  }

  // --- The match --------------------------------------------------------------------

  /** The caller's tools that are in use for the team. */
  private async enabledTools(
    tx: Tx,
    groupId: string,
    tools: readonly MatchToolKey[],
  ): Promise<{ tools: MatchToolKey[]; profile: AppliedProfile }> {
    // What the team's profile offers and the club uses (P3.23).
    const profile = await this.deps.profiles.forGroupInTx(tx, groupId);
    const inUse: readonly string[] = profile.tools;
    const own = tools.filter((t) => inUse.includes(t));
    // The clock is for the tools that write to the log; notes do without it.
    const logs = own.some((t) => MATCH_TOOLS[t].keeper);
    return {
      tools: tools.filter((t) =>
        MATCH_TOOLS[t].permission === "any_tool" ? logs : own.includes(t),
      ),
      profile,
    };
  }

  /** The match, whose it is and what the caller may do in it. */
  async openInTx(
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
    const { tools, profile } = await this.enabledTools(tx, groupId, byGroup.get(groupId) ?? []);
    return { activity, record, groupId, tools, profile };
  }

  match(context: TenantContext, activityId: string, byGroup: ToolsByGroup): Promise<MatchView> {
    return this.db.withTenant(context, async (tx) => {
      const { record, groupId, tools, profile } = await this.openInTx(
        tx,
        context,
        activityId,
        byGroup,
      );
      const seesPeople = tools.includes("playing_time");
      const events = record && tools.includes("clock") ? await repo.events(tx, record.id) : [];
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
        record: tools.includes("clock") ? record : null,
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
          record || !tools.includes("clock")
            ? null
            : await this.previous(tx, context.clubId, groupId, activityId),
        // Only to choose from: once the match has its form, nobody asks.
        teamFormats:
          record || !tools.includes("clock")
            ? []
            : (await this.formsOf(tx, context.clubId, groupId, profile)).formats.map((f) =>
                f.id ? { id: f.id } : { key: f.key ?? "" },
              ),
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
    if (!formation) return null;
    return {
      format: refer(last.format),
      formation: refer(last.formation),
      ...(last.format.way ? { way: last.format.way.key } : {}),
    };
  }

  /**
   * A team's playing time over a period, least played first (part B): the
   * team's players, who may not have played at all, and everyone who has
   * played for it. Read from the derived rows, never from the events.
   */
  playingTimeOf(
    context: TenantContext,
    groupId: string,
    query: PlayingTimeQuery,
  ): Promise<SeasonView> {
    return this.db.withTenant(context, async (tx) => {
      const club = await this.deps.clubs.getClubInTx(tx, context.clubId);
      const { tools } = await this.deps.profiles.forGroupInTx(tx, groupId);
      if (!tools.includes("playing_time")) throw new DomainError("not_allowed");
      const today = localDate(this.now(), club.timeZone);
      const year = today.slice(0, 4);
      const season = (query.from && query.to
        ? null
        : await this.deps.groups.seasonOnInTx(tx, groupId, today)) ?? {
        from: `${year}-01-01`,
        to: `${year}-12-31`,
      };
      const period = { from: query.from ?? season.from, to: query.to ?? season.to };
      const latest = await repo.previousRecord(tx, groupId, null);
      const unit = latest?.format.periodKind ?? "time";
      const roster = await this.deps.memberships.kitRosterInTx(
        tx,
        context.clubId,
        { groupId, members: "group" },
        { cursor: null, limit: SQUAD_MAX },
      );
      const { matches, rows } = await repo.season(tx, {
        groupId,
        ...period,
        unit,
        personIds: roster.map((r) => r.personId),
        cursor: query.cursor ?? null,
        limit: query.limit + 1,
      });
      const numbers = new Map(roster.map((r) => [r.personId, r.jerseyNumber]));
      const items = rows
        .slice(0, query.limit)
        .map((r) => ({ ...r, jerseyNumber: numbers.get(r.personId) ?? null }));
      return {
        period,
        unit,
        matches,
        items,
        nextCursor: rows.length > query.limit ? items.at(-1)!.personId : null,
      };
    });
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
      const { record, groupId, tools } = await this.openInTx(tx, context, activityId, byGroup, {
        lock: true,
        ...(data.groupId ? { groupId: data.groupId } : {}),
      });
      if (!tools.includes("clock")) throw new DomainError("not_allowed");
      const same = (
        copy: { id: string | null; key: string | null },
        reference: MatchFormatReference,
      ) => ("id" in reference ? copy.id === reference.id : copy.key === reference.key);
      if (
        record?.groupId === groupId &&
        same(record.format, data.format) &&
        same(record.formation, data.formation) &&
        (data.way === undefined || record.format.way?.key === data.way)
      ) {
        return;
      }
      if (record && record.status !== "not_started") throw new DomainError("match_started");
      const found = await this.formatOf(tx, context.clubId, data.format);
      const format = found && inWay(found, data.way ?? null);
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
      const { activity, record, groupId, tools } = await this.openInTx(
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
        const latest = happensInMatch(body.type) ? to : Math.max(to, now.getTime() + 60_000);
        if (at < from || at > latest) return "out_of_range";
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
        result: resultOf(log, clock, record.format),
      });
      // Also when only the clock changed: the minutes follow it.
      if (log.some((e) => e.tool === "playing_time")) {
        const club = await this.deps.clubs.getClubInTx(tx, context.clubId);
        const state = playingTime(
          log,
          { format: record.format, formation: record.formation, squad: [] },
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
    await this.tell(context, activityId, notify);
    return { results, clockOffsetMs };
  }

  /** After the transaction: the devices of these people read the match again. IDs only. */
  async tell(context: TenantContext, activityId: string, personIds: readonly string[]) {
    if (personIds.length === 0) return;
    await this.deps.realtime.toPeople(personIds, {
      type: "match.changed",
      clubId: context.clubId,
      activityId,
    });
  }
}
