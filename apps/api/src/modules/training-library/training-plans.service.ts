// SPDX-License-Identifier: AGPL-3.0-only
// Training plans on activities and series (P3.13 part B, ADR 0078).
// - An activity shows its own plan, otherwise its series' for the day.
// - A plan is versions from the library: saving an item changes no plan
//   until a leader chooses the newer version.
// - A version another club has shared is a reference (ADR 0078 decision 5):
//   if it can no longer be read, the plan says so.
// - Only leaders read plans (`activity.training_plans.manage`): titles are
//   never in notices, calendar feeds or what members get.
// - Choosing an own draft shows it to the club's leaders, as putting it in a
//   shown session does: the activity's other leaders read it there.

import { audit, type Database, type TenantContext, type Tx } from "@laganda/db";
import {
  type ActivityTrainingPlans,
  type PutActivityTrainingPlansInput,
  PutActivityTrainingPlansSchema,
  type PutSeriesTrainingPlansInput,
  PutSeriesTrainingPlansSchema,
  type SeriesTrainingPlans,
  TRAINING_PLAN_PERIODS_MAX,
} from "@laganda/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";
import { parseInput } from "../../platform/domain/run.ts";
import type { ActivitiesService } from "../activities/index.ts";
import type { ActivityProfilesService } from "../activity-profiles/index.ts";
import type { TrainingLibraryService } from "./training-library.service.ts";
import * as repo from "./training-plans.repository.ts";

export interface TrainingPlansDeps {
  activities: ActivitiesService;
  library: TrainingLibraryService;
  profiles: ActivityProfilesService;
}

export class TrainingPlansService {
  private readonly db: Database;
  private readonly deps: TrainingPlansDeps;

  constructor(db: Database, deps: TrainingPlansDeps) {
    this.db = db;
    this.deps = deps;
  }

  /** "This and following" keeps the plan on both series. Called once, at start. */
  registerWithActivities(): void {
    this.deps.activities.hooks.register({
      seriesSplitInTx: (tx, { fromSeriesId, toSeriesId, onDate }) =>
        repo.splitSeriesPlans(tx, fromSeriesId, toSeriesId, onDate),
    });
  }

  activityPlans(context: TenantContext, activityId: string): Promise<ActivityTrainingPlans> {
    return this.db.withTenant(context, async (tx) =>
      this.viewInTx(tx, activityId, await this.deps.activities.sessionInTx(tx, activityId)),
    );
  }

  setActivityPlans(
    context: TenantContext,
    activityId: string,
    groupIds: readonly string[],
    input: PutActivityTrainingPlansInput,
  ): Promise<ActivityTrainingPlans> {
    const { items } = parseInput(PutActivityTrainingPlansSchema, input);
    return this.db.withTenant(context, async (tx) => {
      const session = await this.deps.activities.sessionInTx(tx, activityId, { lock: true });
      const before = await repo.activityPlans(tx, activityId, session);
      await this.checkInTx(tx, context, groupIds, items ?? [], before);
      const seriesHas = before.some((p) => p.source === "series" && p.versionId);
      // "None this time" needs saying only when the series has one.
      const own = items && (items.length > 0 || seriesHas) ? items : null;
      await repo.setActivityPlans(tx, context.clubId, activityId, own);
      await audit.record(tx, {
        action: "activity.training_plans.changed",
        resourceType: "activity",
        resourceId: activityId,
        changedFields: ["training_plans"],
      });
      return this.viewInTx(tx, activityId, session);
    });
  }

  seriesPlans(
    context: TenantContext,
    seriesId: string,
    groupIds: readonly string[],
  ): Promise<SeriesTrainingPlans> {
    return this.db.withTenant(context, async (tx) =>
      this.seriesViewInTx(
        tx,
        seriesId,
        groupIds,
        await this.deps.activities.seriesTodayInTx(tx, seriesId),
      ),
    );
  }

  setSeriesPlans(
    context: TenantContext,
    seriesId: string,
    groupIds: readonly string[],
    input: PutSeriesTrainingPlansInput,
  ): Promise<SeriesTrainingPlans> {
    const { fromDate, items } = parseInput(PutSeriesTrainingPlansSchema, input);
    return this.db.withTenant(context, async (tx) => {
      const today = await this.deps.activities.seriesTodayInTx(tx, seriesId, { lock: true });
      // What was planned for the sessions already held stays.
      if (fromDate < today) throw new DomainError("series_change_in_past");
      const before = await repo.seriesPlans(tx, seriesId, today);
      await this.checkInTx(tx, context, groupIds, items ?? [], before);
      const dates = new Set([...before.map((p) => p.fromDate), fromDate]);
      if (dates.size > TRAINING_PLAN_PERIODS_MAX) throw new DomainError("invalid_input");
      // "None from then on" needs saying only when there is one before.
      const previous = before.filter((p) => p.fromDate < fromDate).at(-1);
      const rows = items && (items.length > 0 || previous?.versionId) ? items : null;
      await repo.setSeriesPlans(tx, context.clubId, seriesId, fromDate, rows);
      await audit.record(tx, {
        action: "activity.series.training_plans_changed",
        resourceType: "activity_series",
        resourceId: seriesId,
        changedFields: ["training_plans"],
      });
      return this.seriesViewInTx(tx, seriesId, groupIds, today);
    });
  }

  private async viewInTx(
    tx: Tx,
    activityId: string,
    session: Awaited<ReturnType<ActivitiesService["sessionInTx"]>>,
  ): Promise<ActivityTrainingPlans> {
    const rows = await repo.activityPlans(tx, activityId, session);
    const seriesHasPlan = rows.some((r) => r.source === "series" && r.versionId);
    const source = rows.some((r) => r.source === "activity")
      ? "activity"
      : seriesHasPlan
        ? "series"
        : null;
    const plans = rows.flatMap(({ versionId, ...row }) =>
      row.source === source && versionId && !row.gone ? [{ ...row, versionId }] : [],
    );
    const gone = rows.filter((r) => r.source === source && r.gone).length;
    const versions = new Map(
      (
        await this.deps.library.versionsInTx(
          tx,
          plans.map((p) => p.versionId),
        )
      ).map((v) => [v.id, v]),
    );
    return {
      source,
      seriesHasPlan,
      items: plans.flatMap(({ versionId, note, newerVersionId }) => {
        const version = versions.get(versionId);
        return version ? [{ version, note, newerVersionId }] : [];
      }),
      ...(gone > 0 ? { gone } : {}),
    };
  }

  private async seriesViewInTx(
    tx: Tx,
    seriesId: string,
    groupIds: readonly string[],
    today: string,
  ): Promise<SeriesTrainingPlans> {
    const rows = await repo.seriesPlans(tx, seriesId, today);
    const periods: SeriesTrainingPlans["periods"] = [];
    for (const { fromDate, ...row } of rows) {
      if (periods.at(-1)?.fromDate !== fromDate) periods.push({ fromDate, items: [] });
      const period = periods.at(-1)!;
      if (!row.versionId) continue;
      const { gone, ...item } = row;
      if (gone) period.gone = (period.gone ?? 0) + 1;
      else period.items.push(item);
    }
    return { offered: await this.offeredInTx(tx, groupIds), periods };
  }

  private async offeredInTx(tx: Tx, groupIds: readonly string[]): Promise<boolean> {
    const { tools } = await this.deps.profiles.togetherInTx(tx, groupIds);
    return tools.includes("training_plans");
  }

  /** A plan can always be emptied; one that is there already stays, also when archived since. */
  private async checkInTx(
    tx: Tx,
    context: TenantContext,
    groupIds: readonly string[],
    items: readonly repo.PlanChoice[],
    before: readonly { versionId: string | null }[],
  ): Promise<void> {
    if (items.length === 0) return;
    if (!(await this.offeredInTx(tx, groupIds))) throw new DomainError("training_plans_off");
    const had = new Set(before.map((p) => p.versionId));
    await this.deps.library.useInPlanInTx(
      tx,
      context,
      items.map((i) => i.versionId).filter((id) => !had.has(id)),
    );
  }
}
