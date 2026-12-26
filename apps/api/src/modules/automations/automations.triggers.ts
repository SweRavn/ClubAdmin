// SPDX-License-Identifier: AGPL-3.0-only
// The triggers whose facts live with the plugins, in the API process (P3.10,
// ADR 0066, #33): a new group leader without the check their role needs, the
// leaders without one that lasts to a season's start, and a grant's last day
// to report. Each becomes a domain event with IDs and dates, which the
// worker turns into runs like any other. Only clubs with an enabled
// automation of the trigger are looked at, and never what a check says.

import { type Database, outbox, sql, type Tx } from "@laganda/db";
import {
  AppletManifestSchema,
  type AutomationParameterValues,
  automationValue,
  localDate,
} from "@laganda/shared";

import type { BackgroundChecksService } from "../background-checks/index.ts";
import type { GrantsService } from "../grants/index.ts";

const LEADER_JOB = "automations:leader_added";
const DATES_JOB = "automations:dates";
const SEASON = "background_check.missing_before_season";
const GRANT = "grant.deadline";
const DAY_MS = 24 * 60 * 60 * 1000;
/** Leaders per event: a large club's are split over several. */
const LEADERS_PER_EVENT = 500;

const addDays = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);

export class AutomationsTriggers {
  private readonly db: Database;
  private readonly checks: Pick<BackgroundChecksService, "leadersWithoutCheckInTx">;
  private readonly grants: Pick<GrantsService, "deadlinesIn">;

  constructor(
    db: Database,
    deps: {
      checks: Pick<BackgroundChecksService, "leadersWithoutCheckInTx">;
      grants: Pick<GrantsService, "deadlinesIn">;
    },
  ) {
    this.db = db;
    this.checks = deps.checks;
    this.grants = deps.grants;
  }

  /** Someone was added to a group (the worker's job): do they lack a check their role needs? */
  async leaderAdded(
    clubId: string,
    membershipId: string,
    now: Date = new Date(),
  ): Promise<boolean> {
    return this.db.withSystem(LEADER_JOB, { clubId }, async (tx) => {
      const timeZone = await clubTimeZone(tx, clubId);
      if (!timeZone) return false;
      const [leader] = await this.checks.leadersWithoutCheckInTx(tx, clubId, {
        on: localDate(now, timeZone),
        membershipId,
      });
      if (!leader) return false;
      await outbox.publish(
        tx,
        "group.leader.added_without_check",
        { clubId, ...leader },
        { idempotencyKey: `group.leader.added_without_check:${membershipId}` },
      );
      return true;
    });
  }

  /**
   * The date triggers of the day: seasons that start, and grants whose last
   * day is, in as many days as some automation of the club asks for. Run
   * several times a day; each date is published once per number of days.
   */
  async publishDates(now: Date = new Date()): Promise<number> {
    const clubIds = await this.db.withSystem(DATES_JOB, {}, async (tx) => {
      const { rows } = await tx.execute<{ club_id: string }>(sql`
        SELECT DISTINCT club_id FROM public.automation_installations
        WHERE enabled AND trigger_key IN (${SEASON}, ${GRANT}) ORDER BY club_id`);
      return rows.map((r) => r.club_id);
    });
    let published = 0;
    for (const clubId of clubIds) {
      const days = await this.db.withSystem(DATES_JOB, { clubId }, async (tx) => {
        const wanted = await wantedDays(tx, clubId);
        published += await this.seasons(tx, clubId, wanted.get(SEASON) ?? new Set(), now);
        return wanted.get(GRANT) ?? new Set<number>();
      });
      if (days.size === 0) continue;
      // The plugins are asked outside a transaction, each with its time limit.
      const deadlines = await this.grants.deadlinesIn(DATES_JOB, clubId, days, now);
      if (deadlines.length === 0) continue;
      await this.db.withSystem(DATES_JOB, { clubId }, async (tx) => {
        for (const d of deadlines) {
          await outbox.publish(
            tx,
            "grant.deadline.upcoming",
            { clubId, ...d },
            {
              idempotencyKey: `grant.deadline.upcoming:${clubId}:${d.pluginId}:${d.scheme}:${d.period}:${d.days}`,
            },
          );
        }
      });
      published += deadlines.length;
    }
    return published;
  }

  private async seasons(
    tx: Tx,
    clubId: string,
    days: ReadonlySet<number>,
    now: Date,
  ): Promise<number> {
    const timeZone = days.size > 0 ? await clubTimeZone(tx, clubId) : null;
    if (!timeZone) return 0;
    const today = localDate(now, timeZone);
    const dates = [...days].map((d) => addDays(today, d));
    const { rows } = await tx.execute<{
      id: string;
      starts_on: string;
      group_ids: string[] | null;
    }>(sql`
      SELECT s.id, s.starts_on::text AS starts_on,
        (SELECT array_agg(gs.group_id::text) FROM public.group_seasons gs WHERE gs.season_id = s.id)
          AS group_ids
      FROM public.seasons s
      WHERE s.club_id = ${clubId}::uuid AND s.starts_on = ANY (${`{${dates.join(",")}}`}::date[])
      ORDER BY s.starts_on, s.id`);
    let published = 0;
    for (const season of rows) {
      const left = Math.round((Date.parse(season.starts_on) - Date.parse(today)) / DAY_MS);
      // The season's groups, or every group when the club has not said which.
      const groups = season.group_ids ? new Set(season.group_ids) : null;
      const leaders = (
        await this.checks.leadersWithoutCheckInTx(tx, clubId, { on: season.starts_on })
      )
        .filter((l) => !groups || groups.has(l.groupId))
        .map(({ groupId, personId }) => ({ groupId, personId }));
      for (let i = 0; i < leaders.length; i += LEADERS_PER_EVENT) {
        await outbox.publish(
          tx,
          SEASON,
          {
            clubId,
            seasonId: season.id,
            startsOn: season.starts_on,
            days: left,
            leaders: leaders.slice(i, i + LEADERS_PER_EVENT),
          },
          { idempotencyKey: `${SEASON}:${season.id}:${season.starts_on}:${left}:${i}` },
        );
        published++;
      }
    }
    return published;
  }
}

async function clubTimeZone(tx: Tx, clubId: string): Promise<string | null> {
  const { rows } = await tx.execute<{ time_zone: string }>(sql`
    SELECT time_zone FROM public.clubs WHERE id = ${clubId}::uuid`);
  return rows[0]?.time_zone ?? null;
}

/** The numbers of days the club's automations of the two date triggers ask for. */
async function wantedDays(tx: Tx, clubId: string): Promise<Map<string, Set<number>>> {
  const { rows } = await tx.execute<{
    trigger_key: string;
    parameters: AutomationParameterValues;
    manifest: unknown;
  }>(sql`
    SELECT i.trigger_key, i.parameters, v.manifest
    FROM public.automation_installations i
    JOIN public.applet_versions v ON v.id = i.applet_version_id
    WHERE i.club_id = ${clubId}::uuid AND i.enabled AND i.trigger_key IN (${SEASON}, ${GRANT})`);
  const out = new Map<string, Set<number>>();
  for (const row of rows) {
    const manifest = AppletManifestSchema.safeParse(row.manifest).data;
    if (!manifest) continue;
    const days = automationValue(manifest.trigger.offsetDays, manifest, row.parameters);
    if (days === undefined) continue;
    out.set(row.trigger_key, (out.get(row.trigger_key) ?? new Set()).add(days));
  }
  return out;
}
