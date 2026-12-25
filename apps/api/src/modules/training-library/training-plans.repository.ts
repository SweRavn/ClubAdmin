// SPDX-License-Identifier: AGPL-3.0-only
// Training plans on activities and series (P3.13 part B, migration 0120). A
// row without a version says "no plan". Every query starts from the
// activity's or the series' index.
import { sql, type Tx } from "@laganda/db";
import type { TrainingItemKind } from "@laganda/shared";

export interface PlanChoice {
  versionId: string;
  note: string | null;
}
export interface PlanRow {
  versionId: string | null;
  note: string | null;
  /** The item's latest version, when it is another one and still offered. */
  newerVersionId: string | null;
}

const NEWER = sql`CASE WHEN i.status <> 'archived' AND i.current_version_id <> v.id
  THEN i.current_version_id END AS "newerVersionId"`;

/** The activity's own rows and those its series has for the day, in order. */
export async function activityPlans(
  tx: Tx,
  activityId: string,
  session: { seriesId: string; occurrenceOn: string } | null,
): Promise<(PlanRow & { source: "activity" | "series" })[]> {
  const { rows } = await tx.execute<
    PlanRow & { source: "activity" | "series" } & Record<string, unknown>
  >(sql`
    SELECT p.source, p.version_id AS "versionId", p.note, ${NEWER}
    FROM (
      SELECT 'activity' AS source, sort_order, version_id, note
      FROM public.activity_training_plans WHERE activity_id = ${activityId}
      UNION ALL
      SELECT 'series', sort_order, version_id, note
      FROM public.series_training_plans
      WHERE series_id = ${session?.seriesId ?? null}::uuid AND from_date = (
        SELECT max(from_date) FROM public.series_training_plans
        WHERE series_id = ${session?.seriesId ?? null}::uuid
          AND from_date <= ${session?.occurrenceOn ?? null}::date)
    ) p
    LEFT JOIN public.training_item_versions v ON v.id = p.version_id
    LEFT JOIN public.training_items i ON i.id = v.item_id
    ORDER BY p.source, p.sort_order`);
  return rows;
}

export type SeriesPlanRow = { fromDate: string } & (
  | {
      versionId: string;
      note: string | null;
      newerVersionId: string | null;
      itemId: string;
      kind: TrainingItemKind;
      title: string;
      minutes: number | null;
    }
  | { versionId: null }
);

/** The series' plan on the day and every later one, by date and order. */
export async function seriesPlans(tx: Tx, seriesId: string, day: string): Promise<SeriesPlanRow[]> {
  const { rows } = await tx.execute<SeriesPlanRow>(sql`
    SELECT p.from_date::text AS "fromDate", p.version_id AS "versionId", p.note, ${NEWER},
      v.item_id AS "itemId", i.kind, v.content ->> 'title' AS title,
      (v.content ->> 'minutes')::int AS minutes
    FROM public.series_training_plans p
    LEFT JOIN public.training_item_versions v ON v.id = p.version_id
    LEFT JOIN public.training_items i ON i.id = v.item_id
    WHERE p.series_id = ${seriesId} AND p.from_date >= coalesce(
      (SELECT max(from_date) FROM public.series_training_plans
       WHERE series_id = ${seriesId} AND from_date <= ${day}::date), ${day}::date)
    ORDER BY p.from_date, p.sort_order`);
  return rows;
}

const numbered = (items: readonly PlanChoice[]) =>
  JSON.stringify(
    (items.length > 0 ? items : [{ versionId: null, note: null }]).map((item, ord) => ({
      ...item,
      ord,
    })),
  );

/** Replaces the activity's own plan; `null`: it has none of its own. */
export async function setActivityPlans(
  tx: Tx,
  clubId: string,
  activityId: string,
  items: readonly PlanChoice[] | null,
): Promise<void> {
  await tx.execute(sql`
    DELETE FROM public.activity_training_plans WHERE activity_id = ${activityId}`);
  if (!items) return;
  await tx.execute(sql`
    INSERT INTO public.activity_training_plans (club_id, activity_id, sort_order, version_id, note)
    SELECT ${clubId}, ${activityId}, p.ord, p."versionId", p.note
    FROM jsonb_to_recordset(${numbered(items)}::jsonb) AS p(ord smallint, "versionId" uuid, note text)`);
}

/** Replaces the series' plan from the date; `null`: no change of plan at the date. */
export async function setSeriesPlans(
  tx: Tx,
  clubId: string,
  seriesId: string,
  fromDate: string,
  items: readonly PlanChoice[] | null,
): Promise<void> {
  await tx.execute(sql`
    DELETE FROM public.series_training_plans WHERE series_id = ${seriesId} AND from_date = ${fromDate}`);
  if (!items) return;
  await tx.execute(sql`
    INSERT INTO public.series_training_plans (club_id, series_id, from_date, sort_order, version_id, note)
    SELECT ${clubId}, ${seriesId}, ${fromDate}, p.ord, p."versionId", p.note
    FROM jsonb_to_recordset(${numbered(items)}::jsonb) AS p(ord smallint, "versionId" uuid, note text)`);
}

/**
 * The new series goes on with the plan of the day it starts, and takes over
 * the later ones, which the old series never reaches.
 */
export async function splitSeriesPlans(
  tx: Tx,
  fromSeriesId: string,
  toSeriesId: string,
  onDate: string,
): Promise<void> {
  await tx.execute(sql`
    INSERT INTO public.series_training_plans (club_id, series_id, from_date, sort_order, version_id, note)
    SELECT club_id, ${toSeriesId}, ${onDate}, sort_order, version_id, note
    FROM public.series_training_plans
    WHERE series_id = ${fromSeriesId} AND from_date = (
      SELECT max(from_date) FROM public.series_training_plans
      WHERE series_id = ${fromSeriesId} AND from_date <= ${onDate}::date)`);
  await tx.execute(sql`
    UPDATE public.series_training_plans SET series_id = ${toSeriesId}
    WHERE series_id = ${fromSeriesId} AND from_date > ${onDate}::date`);
}
