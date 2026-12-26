// SPDX-License-Identifier: AGPL-3.0-only
import { sql, type Tx } from "@laganda/db";
import {
  type MatchClockStatus,
  type MatchFormatContent,
  type MatchFormatCopy,
  type MatchFormationCopy,
  type MatchFormatReference,
  type MatchPosition,
  type SideScore,
} from "@laganda/shared";

const uuidArray = (ids: readonly string[]) => `{${[...new Set(ids)].join(",")}}`;

// --- Formats and formations -------------------------------------------------------

export interface FormatRow {
  id: string;
  content: MatchFormatContent;
  archived: boolean;
}
export interface FormationRow {
  id: string;
  groupId: string | null;
  formatId: string | null;
  formatKey: string | null;
  name: string;
  positions: MatchPosition[];
  archived: boolean;
}

export async function formats(
  tx: Tx,
  clubId: string,
  options: { id?: string; archived: boolean },
): Promise<FormatRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    name: string;
    sport: string;
    period_kind: "time" | "set";
    period_count: number;
    period_seconds: number | null;
    clock_stops: boolean;
    players_on_pitch: number;
    pitch: MatchFormatContent["pitch"];
    form: Partial<MatchFormatContent>;
    archived: boolean;
  }>(sql`
    SELECT id, name, sport, period_kind, period_count, period_seconds, clock_stops,
      players_on_pitch, pitch, form, archived_at IS NOT NULL AS archived
    FROM public.match_formats
    WHERE club_id = ${clubId} ${options.id ? sql`AND id = ${options.id}` : sql``}
      ${options.archived ? sql`` : sql`AND archived_at IS NULL`}
    ORDER BY id`);
  return rows.map((r) => ({
    id: r.id,
    archived: r.archived,
    content: {
      ...r.form,
      name: r.name,
      sport: r.sport,
      periodKind: r.period_kind,
      periodCount: r.period_count,
      periodSeconds: r.period_seconds,
      clockStops: r.clock_stops,
      playersOnPitch: r.players_on_pitch,
      pitch: r.pitch,
    },
  }));
}

/** The club's formations and those of these groups (of every group with null). */
export async function formations(
  tx: Tx,
  clubId: string,
  options: { id?: string; groupIds: readonly string[] | null; archived: boolean },
): Promise<FormationRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    group_id: string | null;
    format_id: string | null;
    format_key: string | null;
    name: string;
    positions: MatchPosition[];
    archived: boolean;
  }>(sql`
    SELECT id, group_id, format_id, format_key, name, positions, archived_at IS NOT NULL AS archived
    FROM public.match_formations
    WHERE club_id = ${clubId} ${options.id ? sql`AND id = ${options.id}` : sql``}
      ${
        options.groupIds
          ? sql`AND (group_id IS NULL OR group_id = ANY (${uuidArray(options.groupIds)}::uuid[]))`
          : sql``
      }
      ${options.archived ? sql`` : sql`AND archived_at IS NULL`}
    ORDER BY id`);
  return rows.map((r) => ({
    id: r.id,
    groupId: r.group_id,
    formatId: r.format_id,
    formatKey: r.format_key,
    name: r.name,
    positions: r.positions,
    archived: r.archived,
  }));
}

/** One change to a club's formats at a time, so that its limits hold. */
export async function lockFormats(tx: Tx, clubId: string): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended('match_formats:' || ${clubId}, 0))`,
  );
}

export async function saveFormat(
  tx: Tx,
  clubId: string,
  id: string | null,
  value: { content: MatchFormatContent; archived: boolean },
): Promise<string> {
  const c = value.content;
  // What has no column of its own: what a form says beyond a format.
  const {
    name: _name,
    sport: _sport,
    periodKind: _kind,
    periodCount: _count,
    periodSeconds: _seconds,
    clockStops: _stops,
    playersOnPitch: _players,
    pitch: _pitch,
    ...rest
  } = c;
  const form = JSON.stringify(rest);
  const { rows } = await tx.execute<{ id: string }>(
    id === null
      ? sql`
        INSERT INTO public.match_formats (club_id, name, sport, period_kind, period_count,
          period_seconds, clock_stops, players_on_pitch, pitch, form)
        VALUES (${clubId}, ${c.name}, ${c.sport}, ${c.periodKind}, ${c.periodCount},
          ${c.periodSeconds}, ${c.clockStops}, ${c.playersOnPitch}, ${c.pitch}, ${form}::jsonb)
        RETURNING id`
      : sql`
        UPDATE public.match_formats SET name = ${c.name}, sport = ${c.sport},
          period_kind = ${c.periodKind}, period_count = ${c.periodCount},
          period_seconds = ${c.periodSeconds}, clock_stops = ${c.clockStops},
          players_on_pitch = ${c.playersOnPitch}, pitch = ${c.pitch}, form = ${form}::jsonb,
          archived_at = CASE WHEN ${value.archived} THEN coalesce(archived_at, now()) END
        WHERE id = ${id} RETURNING id`,
  );
  return rows[0]!.id;
}

export async function saveFormation(
  tx: Tx,
  clubId: string,
  id: string | null,
  value: Omit<FormationRow, "id">,
): Promise<string> {
  const positions = JSON.stringify(value.positions);
  const { rows } = await tx.execute<{ id: string }>(
    id === null
      ? sql`
        INSERT INTO public.match_formations (club_id, group_id, format_id, format_key, name, positions)
        VALUES (${clubId}, ${value.groupId}, ${value.formatId}, ${value.formatKey}, ${value.name},
          ${positions}::jsonb)
        RETURNING id`
      : sql`
        UPDATE public.match_formations SET name = ${value.name}, positions = ${positions}::jsonb,
          archived_at = CASE WHEN ${value.archived} THEN coalesce(archived_at, now()) END
        WHERE id = ${id} RETURNING id`,
  );
  return rows[0]!.id;
}

// --- A team's forms and the club's notes on the rules (P3.24) ------------------------

/** The forms a group and those above it have chosen, the nearest first. */
export interface ChosenFormats {
  group: { id: string; name: string } | null;
  formats: MatchFormatReference[];
}

/** The group's own choice; `group` is null, for itself. */
export async function groupFormats(tx: Tx, groupId: string): Promise<ChosenFormats[]> {
  const { rows } = await tx.execute<{ formats: MatchFormatReference[] }>(sql`
    SELECT formats FROM public.group_match_formats
    WHERE club_id = app.current_club_id() AND group_id = ${groupId}`);
  return rows.map(({ formats }) => ({ group: null, formats }));
}

/** The choices of the groups above it. */
export async function formatsAbove(tx: Tx, groupId: string): Promise<ChosenFormats[]> {
  const { rows } = await tx.execute<{
    id: string;
    name: string;
    formats: MatchFormatReference[];
  }>(sql`
    SELECT g.id, g.name, f.formats
    FROM public.group_ancestors a
    JOIN public.group_match_formats f ON f.club_id = a.club_id AND f.group_id = a.ancestor_id
    JOIN public.groups g ON g.id = a.ancestor_id
    WHERE a.club_id = app.current_club_id() AND a.group_id = ${groupId} AND a.depth > 0
    ORDER BY a.depth`);
  return rows.map(({ id, name, formats }) => ({ group: { id, name }, formats }));
}

export async function setGroupFormats(
  tx: Tx,
  clubId: string,
  groupId: string,
  formats: readonly MatchFormatReference[],
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.group_match_formats (club_id, group_id, formats)
    VALUES (${clubId}, ${groupId}, ${JSON.stringify(formats)}::jsonb)
    ON CONFLICT (club_id, group_id) DO UPDATE SET formats = excluded.formats`);
}

/** The club's notes on these forms (shipped by key, its own by ID). */
export async function ruleNotes(
  tx: Tx,
  clubId: string,
  forms: readonly string[],
): Promise<Map<string, string>> {
  if (forms.length === 0) return new Map();
  const { rows } = await tx.execute<{ format: string; text: string }>(sql`
    SELECT format, text FROM public.match_rule_notes
    WHERE club_id = ${clubId}
      AND format IN (SELECT jsonb_array_elements_text(${JSON.stringify(forms)}::jsonb))`);
  return new Map(rows.map((r) => [r.format, r.text]));
}

export async function setRuleNote(
  tx: Tx,
  clubId: string,
  form: string,
  text: string | null,
): Promise<void> {
  await tx.execute(
    text === null
      ? sql`DELETE FROM public.match_rule_notes WHERE club_id = ${clubId} AND format = ${form}`
      : sql`
        INSERT INTO public.match_rule_notes (club_id, format, text)
        VALUES (${clubId}, ${form}, ${text})
        ON CONFLICT (club_id, format) DO UPDATE SET text = excluded.text`,
  );
}

// --- The match ----------------------------------------------------------------------

export interface RecordRow {
  id: string;
  groupId: string;
  format: MatchFormatCopy;
  formation: MatchFormationCopy;
  status: MatchClockStatus;
  clockKeeper: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
}
interface RecordDbRow extends Record<string, unknown> {
  id: string;
  group_id: string;
  format: MatchFormatCopy;
  formation: MatchFormationCopy;
  status: MatchClockStatus;
  clock_keeper: string | null;
  started_at: string | Date | null;
  finished_at: string | Date | null;
}
const RECORD = sql`id, group_id, format, formation, status, clock_keeper, started_at, finished_at`;
const toRecord = (r: RecordDbRow): RecordRow => ({
  id: r.id,
  groupId: r.group_id,
  format: r.format,
  formation: r.formation,
  status: r.status,
  clockKeeper: r.clock_keeper,
  startedAt: r.started_at === null ? null : new Date(r.started_at),
  finishedAt: r.finished_at === null ? null : new Date(r.finished_at),
});

export async function findRecord(
  tx: Tx,
  activityId: string,
  options: { lock?: boolean } = {},
): Promise<RecordRow | null> {
  const { rows } = await tx.execute<RecordDbRow>(sql`
    SELECT ${RECORD} FROM public.match_records WHERE activity_id = ${activityId}
    ${options.lock ? sql`FOR UPDATE` : sql``}`);
  return rows[0] ? toRecord(rows[0]) : null;
}

/** The team's latest match other than this one (match_records_group_idx). */
export async function previousRecord(
  tx: Tx,
  groupId: string,
  activityId: string | null,
): Promise<RecordRow | null> {
  const { rows } = await tx.execute<RecordDbRow>(sql`
    SELECT ${RECORD} FROM public.match_records
    WHERE group_id = ${groupId} ${activityId ? sql`AND activity_id <> ${activityId}` : sql``}
    ORDER BY id DESC LIMIT 1`);
  return rows[0] ? toRecord(rows[0]) : null;
}

/** Null when another request created the match's record first. */
export async function insertRecord(
  tx: Tx,
  value: {
    clubId: string;
    activityId: string;
    groupId: string;
    format: MatchFormatCopy;
    formation: MatchFormationCopy;
  },
): Promise<string | null> {
  const { rows } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.match_records (club_id, activity_id, group_id, format, formation)
    VALUES (${value.clubId}, ${value.activityId}, ${value.groupId},
      ${JSON.stringify(value.format)}::jsonb, ${JSON.stringify(value.formation)}::jsonb)
    ON CONFLICT (activity_id) DO NOTHING RETURNING id`);
  return rows[0]?.id ?? null;
}

export async function setFormat(
  tx: Tx,
  id: string,
  value: { groupId: string; format: MatchFormatCopy; formation: MatchFormationCopy },
): Promise<void> {
  await tx.execute(sql`
    UPDATE public.match_records SET group_id = ${value.groupId},
      format = ${JSON.stringify(value.format)}::jsonb,
      formation = ${JSON.stringify(value.formation)}::jsonb
    WHERE id = ${id}`);
}

/** What follows from the events; written only when it changed. */
export interface MatchResult extends SideScore {
  /** Sets won, where the match is played in sets. */
  sets: SideScore | null;
}

export async function setState(
  tx: Tx,
  id: string,
  value: Pick<RecordRow, "status" | "clockKeeper" | "startedAt" | "finishedAt"> & {
    /** How it ended (P3.11: the public page); null while it goes on or without a score. */
    result: MatchResult | null;
  },
): Promise<void> {
  const result = value.result && JSON.stringify(value.result);
  await tx.execute(sql`
    UPDATE public.match_records SET status = ${value.status}, clock_keeper = ${value.clockKeeper},
      started_at = ${value.startedAt}, finished_at = ${value.finishedAt}, result = ${result}::jsonb
    WHERE id = ${id} AND (status, clock_keeper, started_at, finished_at, result) IS DISTINCT FROM
      (${value.status}::text, ${value.clockKeeper}::uuid, ${value.startedAt}::timestamptz,
        ${value.finishedAt}::timestamptz, ${result}::jsonb)`);
}

export interface EventRow {
  id: string;
  tool: string;
  type: string;
  payload: Record<string, unknown>;
  occurredAt: Date;
  deviceOccurredAt: Date;
  deviceId: string;
  replacesEventId: string | null;
}

export async function events(tx: Tx, recordId: string): Promise<EventRow[]> {
  const { rows } = await tx.execute<{
    id: string;
    tool: string;
    type: string;
    payload: Record<string, unknown>;
    occurred_at: string | Date;
    device_occurred_at: string | Date;
    device_id: string;
    replaces_event_id: string | null;
  }>(sql`
    SELECT id, tool, type, payload, occurred_at, device_occurred_at, device_id, replaces_event_id
    FROM public.match_events WHERE match_record_id = ${recordId} ORDER BY occurred_at, id`);
  return rows.map((r) => ({
    id: r.id,
    tool: r.tool,
    type: r.type,
    payload: r.payload,
    occurredAt: new Date(r.occurred_at),
    deviceOccurredAt: new Date(r.device_occurred_at),
    deviceId: r.device_id,
    replacesEventId: r.replaces_event_id,
  }));
}

/** Stores events; answers with the IDs of those that were new. */
export async function insertEvents(
  tx: Tx,
  record: { clubId: string; id: string; recordedBy: string },
  rows: readonly EventRow[],
): Promise<Set<string>> {
  if (rows.length === 0) return new Set();
  const data = JSON.stringify(
    rows.map((e) => ({
      id: e.id,
      tool: e.tool,
      type: e.type,
      payload: e.payload,
      occurred_at: e.occurredAt.toISOString(),
      device_occurred_at: e.deviceOccurredAt.toISOString(),
      device_id: e.deviceId,
      replaces_event_id: e.replacesEventId,
    })),
  );
  const { rows: stored } = await tx.execute<{ id: string }>(sql`
    INSERT INTO public.match_events (id, club_id, match_record_id, tool, type, payload, occurred_at,
      device_occurred_at, device_id, replaces_event_id, recorded_by)
    SELECT e.id, ${record.clubId}, ${record.id}, e.tool, e.type, e.payload, e.occurred_at,
      e.device_occurred_at, e.device_id, e.replaces_event_id, ${record.recordedBy}
    FROM jsonb_to_recordset(${data}::jsonb) AS e(id uuid, tool text, type text, payload jsonb,
      occurred_at timestamptz, device_occurred_at timestamptz, device_id uuid, replaces_event_id uuid)
    ON CONFLICT (id) DO NOTHING RETURNING id`);
  return new Set(stored.map((r) => r.id));
}

/** The match's people: the row's ID the events use, and who it is (null: erased). */
export async function people(
  tx: Tx,
  recordId: string,
): Promise<{ id: string; personId: string | null }[]> {
  const { rows } = await tx.execute<{ id: string; person_id: string | null }>(sql`
    SELECT id, person_id FROM public.match_people WHERE match_record_id = ${recordId} ORDER BY id`);
  return rows.map((r) => ({ id: r.id, personId: r.person_id }));
}

/** Only under the record's row lock: a person gets one row per match. */
export async function addPeople(
  tx: Tx,
  record: { clubId: string; id: string },
  personIds: readonly string[],
): Promise<{ id: string; personId: string }[]> {
  if (personIds.length === 0) return [];
  const { rows } = await tx.execute<{ id: string; person_id: string }>(sql`
    INSERT INTO public.match_people (club_id, match_record_id, person_id)
    SELECT ${record.clubId}, ${record.id}, p FROM unnest(${uuidArray(personIds)}::uuid[]) AS p
    RETURNING id, person_id`);
  return rows.map((r) => ({ id: r.id, personId: r.person_id }));
}

/** Rewrites the match's playing times; rows that are the same stay untouched. */
export async function setPlayingTimes(
  tx: Tx,
  record: { clubId: string; id: string; groupId: string; playedOn: string },
  times: readonly { personId: string; seconds: number; periods: number; started: boolean }[],
): Promise<void> {
  const data = JSON.stringify(
    times.map((t) => ({
      person_id: t.personId,
      seconds: t.seconds,
      periods: t.periods,
      started: t.started,
    })),
  );
  await tx.execute(sql`
    WITH now_are AS (
      SELECT * FROM jsonb_to_recordset(${data}::jsonb)
        AS t(person_id uuid, seconds integer, periods smallint, started boolean)
    ), gone AS (
      DELETE FROM public.match_playing_times t
      WHERE t.match_record_id = ${record.id} AND t.person_id NOT IN (SELECT person_id FROM now_are)
    )
    INSERT INTO public.match_playing_times AS t (club_id, match_record_id, person_id, group_id,
      played_on, seconds, periods, started)
    SELECT ${record.clubId}, ${record.id}, n.person_id, ${record.groupId}, ${record.playedOn}::date,
      n.seconds, n.periods, n.started FROM now_are n
    ON CONFLICT (match_record_id, person_id) DO UPDATE SET group_id = EXCLUDED.group_id,
      played_on = EXCLUDED.played_on, seconds = EXCLUDED.seconds, periods = EXCLUDED.periods,
      started = EXCLUDED.started
    WHERE (t.group_id, t.played_on, t.seconds, t.periods, t.started) IS DISTINCT FROM
      (EXCLUDED.group_id, EXCLUDED.played_on, EXCLUDED.seconds, EXCLUDED.periods, EXCLUDED.started)`);
}

export interface SeasonRow {
  personId: string;
  matches: number;
  started: number;
  seconds: number;
  periods: number;
}

/**
 * A team's sums within the dates (match_playing_times_group_idx) for these
 * people and whoever else has played, least first; after the cursor's person.
 */
export async function season(
  tx: Tx,
  query: {
    groupId: string;
    from: string;
    to: string;
    unit: "time" | "set";
    personIds: readonly string[];
    cursor: string | null;
    limit: number;
  },
): Promise<{ matches: number; rows: SeasonRow[] }> {
  const amount = query.unit === "set" ? sql`periods` : sql`seconds`;
  const { rows } = await tx.execute<{
    all_matches: number;
    person_id: string | null;
    matches: number;
    started: number;
    seconds: number;
    periods: number;
  }>(sql`
    WITH played AS MATERIALIZED (
      SELECT match_record_id, person_id, seconds, periods, started FROM public.match_playing_times
      WHERE group_id = ${query.groupId} AND played_on BETWEEN ${query.from}::date AND ${query.to}::date
    ), sums AS (
      SELECT person_id, count(*) FILTER (WHERE seconds > 0)::int AS matches,
        count(*) FILTER (WHERE started)::int AS started,
        sum(seconds)::int AS seconds, sum(periods)::int AS periods
      FROM played GROUP BY person_id
    ), everyone AS (
      SELECT person_id, coalesce(s.matches, 0) AS matches, coalesce(s.started, 0) AS started,
        coalesce(s.seconds, 0) AS seconds, coalesce(s.periods, 0) AS periods
      FROM unnest(${uuidArray(query.personIds)}::uuid[]) AS m(person_id)
      FULL JOIN sums s USING (person_id)
      WHERE s.matches > 0 OR m.person_id IS NOT NULL
    ), page AS (
      SELECT * FROM everyone
      ${
        query.cursor
          ? sql`WHERE (${amount}, person_id) >
              (SELECT ${amount}, person_id FROM everyone WHERE person_id = ${query.cursor})`
          : sql``
      }
      ORDER BY ${amount}, person_id LIMIT ${query.limit}
    )
    SELECT m.all_matches, p.* FROM (
      SELECT count(DISTINCT match_record_id)::int AS all_matches FROM played) m
    LEFT JOIN page p ON true ORDER BY ${amount}, person_id`);
  return {
    matches: rows[0]?.all_matches ?? 0,
    rows: rows.flatMap((r) =>
      r.person_id === null
        ? []
        : [
            {
              personId: r.person_id,
              matches: r.matches,
              started: r.started,
              seconds: r.seconds,
              periods: r.periods,
            },
          ],
    ),
  };
}
