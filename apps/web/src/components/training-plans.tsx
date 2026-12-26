// SPDX-License-Identifier: AGPL-3.0-only
// Training plans on activities and series (P3.13 part B, ADR 0078): the plan
// as a few lines on the activity's page, and the editor that activities and
// series share. Only leaders get here. Every button saves the whole plan in
// place (ADR 0055).
import { enumKey } from "@laganda/i18n";
import {
  type ActivityDetail,
  type ActivityTrainingPlans,
  type GroupDetail,
  shippedKeyOf,
  TRAINING_PLANS_MAX,
  type TrainingItemKind,
  trainingVersionMinutes,
} from "@laganda/shared";
import { LinkButton, quietButtonClass } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { getActivityTrainingPlans } from "../server/data.ts";
import { ActionForm, buttonClass, inputClass } from "./action-form.tsx";
import { DragRows } from "./drag-rows.tsx";
import type { Query } from "./history-filters.tsx";
import { RowButtons } from "./training.tsx";
import { TrainingPicker } from "./training-picker.tsx";

type T = Awaited<ReturnType<typeof getTranslations<never>>>;

export const activityMinutes = (activity: Pick<ActivityDetail, "startsAt" | "endsAt">): number =>
  Math.round((Date.parse(activity.endsAt) - Date.parse(activity.startsAt)) / 60_000);

/** "60 av 90 minuter planerade": the plan's parts against the activity's length. */
export function planLength(
  t: T,
  plans: ActivityTrainingPlans,
  activity: Pick<ActivityDetail, "startsAt" | "endsAt" | "allDay">,
): string | null {
  const minutes = plans.items.reduce((sum, i) => sum + trainingVersionMinutes(i.version), 0);
  if (minutes === 0) return null;
  return activity.allDay
    ? t("training.planned", { minutes })
    : t("training.plannedOf", { minutes, length: activityMinutes(activity) });
}

/** Whose plan it is, when that is not obvious. */
export function planSource(t: T, plans: ActivityTrainingPlans): string | null {
  if (plans.source === "series") return t("training.plan.fromSeries");
  if (plans.source !== "activity" || !plans.seriesHasPlan) return null;
  return t(
    plans.items.length > 0 || plans.gone ? "training.plan.own" : "training.plan.noneThisTime",
  );
}

/** What other clubs shared and have taken back since it was chosen (part C). */
export async function PlanGone({ count = 0 }: { count?: number | undefined }) {
  if (count === 0) return null;
  const t = await getTranslations();
  return (
    <p className="max-w-prose text-sm" data-testid="training-plan-gone">
      {t("training.plan.gone", { count })}
    </p>
  );
}

/** The plan on the activity's page, for its leaders. */
export async function ActivityPlanSummary({ activity }: { activity: ActivityDetail }) {
  if (!activity.canPlan) return null;
  const offered = (activity.tools ?? []).includes("training_plans");
  const [t, plans] = await Promise.all([getTranslations(), getActivityTrainingPlans(activity.id)]);
  // What was chosen before the tool was turned off can still be read.
  if (!plans || (plans.items.length === 0 && !plans.gone && !offered)) return null;
  const page = `/activities/${activity.id}/training-plan`;
  const length = planLength(t, plans, activity);
  const source = planSource(t, plans);
  return (
    <section
      aria-labelledby="training-plan"
      className="space-y-2"
      data-testid="activity-training-plan"
    >
      <h2 id="training-plan" className="flex flex-wrap items-baseline gap-2 text-lg font-semibold">
        {t("training.plan.title")}
        {length ? <span className="text-sm font-normal text-muted">{length}</span> : null}
      </h2>
      {plans.items.length > 0 ? (
        <ol className="space-y-1">
          {plans.items.map(({ version, note }, i) => (
            <li key={`${version.id}.${i}`} data-testid="activity-plan-item">
              <span className="font-medium">{version.content.title}</span>
              {note ? <span className="block text-sm">{note}</span> : null}
            </li>
          ))}
        </ol>
      ) : plans.source === null ? (
        <p className="text-sm text-muted">{t("training.plan.none")}</p>
      ) : null}
      <PlanGone count={plans.gone} />
      {source ? <p className="text-sm text-muted">{source}</p> : null}
      <p>
        <LinkButton
          href={plans.items.length > 0 ? page : `${page}?edit=1`}
          data-testid="training-plan-open"
        >
          {t(plans.items.length > 0 ? "training.plan.open" : "training.plan.choose")}
        </LinkButton>
      </p>
    </section>
  );
}

export interface PlanEditorItem {
  versionId: string;
  title: string;
  kind: TrainingItemKind;
  minutes: number | null;
  note: string | null;
  newerVersionId: string | null;
}

/** The editor of a plan; `fields` say whose it is, `keep` what the search leaves in the URL,
 * `query` the page's. */
export async function PlanEditor({
  clubId,
  items,
  fields,
  keep,
  query,
  group = null,
}: {
  clubId: string;
  items: readonly PlanEditorItem[];
  fields: Record<string, string>;
  keep: Record<string, string>;
  query: Query;
  /** Whose activity it is: the choices are those of what it does, unless `query.all`. */
  group?: GroupDetail | null | undefined;
}) {
  const full = items.length >= TRAINING_PLANS_MAX;
  const t = await getTranslations();
  const sport = group?.profile ? shippedKeyOf(group.profile, group.sport) : null;
  const form = "training-plan-form";
  const hidden = Object.entries(fields).map(([name, value]) => (
    <input key={name} type="hidden" name={name} value={value} />
  ));
  return (
    <div className="space-y-6" data-testid="training-plan-editor">
      <ActionForm action="training-plan-save" id={form} testId={form} className="space-y-3">
        {hidden}
        {/* What Enter in a note does: save, never the first button below. */}
        <button type="submit" className="sr-only" tabIndex={-1} aria-hidden="true">
          {t("training.plan.saveNotes")}
        </button>
        {items.length === 0 ? (
          <p className="text-sm text-muted">{t("training.plan.none")}</p>
        ) : null}
        <DragRows>
          {items.map((item, i) => (
            <PlanRow
              // A moved row takes its note along.
              key={`${item.versionId}.${i}`}
              item={item}
              index={i}
              last={i === items.length - 1}
              t={t}
            />
          ))}
        </DragRows>
        {items.length > 0 ? (
          <button type="submit" className={buttonClass} data-testid="training-plan-save">
            {t("training.plan.saveNotes")}
          </button>
        ) : null}
      </ActionForm>
      {full ? (
        <p className="text-sm text-muted">{t("training.plan.full", { max: TRAINING_PLANS_MAX })}</p>
      ) : (
        <section className="space-y-3">
          <h3 className="font-semibold">{t("training.plan.add")}</h3>
          <TrainingPicker
            clubId={clubId}
            form={form}
            name="training-plan"
            query={query}
            keep={keep}
            sport={sport}
            valueOf={(choice) => choice.versionId}
            labels={{ search: t("training.plan.search"), none: t("training.plan.nothingFound") }}
          />
          <p className="text-sm text-muted">{t("training.plan.addHint")}</p>
          <p className="text-sm">
            <LinkButton href={`/clubs/${clubId}/training${sport ? `?profile=${sport}` : ""}`}>
              {t("training.plan.library")}
            </LinkButton>
          </p>
        </section>
      )}
    </div>
  );
}

function PlanRow({
  item,
  index,
  last,
  t,
}: {
  item: PlanEditorItem;
  index: number;
  last: boolean;
  t: T;
}) {
  const { title } = item;
  return (
    <li
      draggable
      className="flex flex-wrap items-start gap-3 bg-raised px-3 py-2"
      data-testid="training-plan-row"
    >
      <input type="hidden" name={`version.${index}`} value={item.versionId} />
      <span className="w-6 shrink-0 text-right tabular-nums text-muted">{index + 1}</span>
      <div className="min-w-48 flex-1 space-y-1">
        <p>
          <span className="font-medium">{title}</span>
          <span className="block text-sm text-muted">
            {[
              t(enumKey("training.kinds", item.kind)),
              item.minutes ? t("training.minutesShort", { minutes: item.minutes }) : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </p>
        <input
          name={`note.${index}`}
          maxLength={500}
          defaultValue={item.note ?? ""}
          aria-label={t("training.plan.noteFor", { title })}
          placeholder={t("training.note")}
          className={inputClass}
        />
        {item.newerVersionId ? (
          <p className="flex flex-wrap items-center gap-2 text-sm" data-testid="plan-newer">
            {t("training.plan.newer", { title })}
            <input type="hidden" name={`newer.${index}`} value={item.newerVersionId} />
            <button
              type="submit"
              name="useNewer"
              value={index}
              className={quietButtonClass}
              data-testid="plan-use-newer"
            >
              {t("training.useNewer")}
            </button>
          </p>
        ) : null}
      </div>
      <RowButtons
        index={index}
        last={last}
        labels={{
          up: t("training.up", { title }),
          down: t("training.down", { title }),
          remove: t("training.plan.remove", { title }),
        }}
        testId="plan"
      />
    </li>
  );
}
