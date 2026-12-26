// SPDX-License-Identifier: AGPL-3.0-only
// Training plans on activities and series (P3.13 part B, ADR 0078): the plan
// as a few lines on the activity's page, and the editor that activities and
// series share. Only leaders get here. Every button saves the whole plan in
// place (ADR 0055).
import { enumKey, profileName } from "@laganda/i18n";
import {
  type ActivityDetail,
  type ActivityTrainingPlans,
  type GroupDetail,
  shippedKeyOf,
  TRAINING_PLANS_MAX,
  type TrainingItemKind,
  trainingVersionMinutes,
} from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { getActivityTrainingPlans, getTrainingItems } from "../server/data.ts";
import { ActionForm, buttonClass, inputClass, secondaryButtonClass } from "./action-form.tsx";
import { DragRows } from "./drag-rows.tsx";
import { LiveFilters } from "./live-filters.tsx";
import { LiveSearch, SubmitWithoutScript } from "./live-search.tsx";
import { RowButtons, trainingFacts } from "./training.tsx";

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
  return t(plans.items.length > 0 ? "training.plan.own" : "training.plan.noneThisTime");
}

/** The plan on the activity's page, for its leaders. */
export async function ActivityPlanSummary({ activity }: { activity: ActivityDetail }) {
  if (!activity.canPlan) return null;
  const offered = (activity.tools ?? []).includes("training_plans");
  const [t, plans] = await Promise.all([getTranslations(), getActivityTrainingPlans(activity.id)]);
  // What was chosen before the tool was turned off can still be read.
  if (!plans || (plans.items.length === 0 && !offered)) return null;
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
      {source ? <p className="text-sm text-muted">{source}</p> : null}
      <p>
        <a
          href={plans.items.length > 0 ? page : `${page}?edit=1`}
          className={secondaryButtonClass}
          data-testid="training-plan-open"
        >
          {t(plans.items.length > 0 ? "training.plan.open" : "training.plan.choose")}
        </a>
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

/** The editor of a plan; `fields` say whose it is, `keep` what the search leaves in the URL. */
export async function PlanEditor({
  clubId,
  items,
  fields,
  keep,
  q,
  group = null,
  all = false,
}: {
  clubId: string;
  items: readonly PlanEditorItem[];
  fields: Record<string, string>;
  keep: Record<string, string>;
  q: string;
  /** Whose activity it is: the choices are those of what it does, unless `all`. */
  group?: GroupDetail | null | undefined;
  all?: boolean;
}) {
  const full = items.length >= TRAINING_PLANS_MAX;
  const sport = group?.profile ? shippedKeyOf(group.profile, group.sport) : null;
  const search = (profileKey: string | null) =>
    getTrainingItems(
      clubId,
      new URLSearchParams({
        limit: "10",
        ...(q.length >= 2 ? { q } : {}),
        ...(profileKey ? { profileKey } : {}),
      }).toString(),
    );
  const [t, own] = await Promise.all([getTranslations(), full ? null : search(all ? null : sport)]);
  // Nothing written for the sport yet: everything rather than an empty list.
  const narrowed = Boolean(sport && !all && own && own.items.length > 0);
  const found = own && !narrowed && sport && !all ? await search(null) : own;
  const everything = `?${new URLSearchParams({ ...keep, ...(q ? { q } : {}), all: "1" })}`;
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
      {found ? (
        <section className="space-y-3">
          <h3 className="font-semibold">{t("training.plan.add")}</h3>
          <LiveFilters>
            {Object.entries({ ...keep, ...(all ? { all: "1" } : {}) }).map(([name, value]) => (
              <input key={name} type="hidden" name={name} value={value} />
            ))}
            <LiveSearch
              name="q"
              defaultValue={q}
              label={t("training.plan.search")}
              resultsId="training-plan-choices"
              testId="training-plan-search"
              className={inputClass}
            />
            <SubmitWithoutScript>
              <button type="submit" className={secondaryButtonClass}>
                {t("training.filter")}
              </button>
            </SubmitWithoutScript>
          </LiveFilters>
          {narrowed && sport ? (
            <p className="text-sm text-muted" data-testid="training-plan-sport">
              {t("training.plan.onlySport", { name: profileName(t, { key: sport, name: sport }) })}{" "}
              <a href={everything} className="text-accent underline">
                {t("training.plan.allSports")}
              </a>
            </p>
          ) : null}
          <ul
            id="training-plan-choices"
            className="divide-y divide-border rounded-lg border border-border bg-raised"
          >
            {found.items.map((choice) => (
              <li
                key={choice.id}
                className="flex flex-wrap items-center gap-3 px-3 py-2"
                data-testid="training-plan-choice"
              >
                <span className="min-w-48 flex-1">
                  {choice.title}
                  <span className="block text-sm text-muted">
                    {[
                      t(enumKey("training.kinds", choice.kind)),
                      choice.status === "draft" ? t("training.statuses.draft") : null,
                      trainingFacts(t, choice),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <button
                  type="submit"
                  form={form}
                  name="add"
                  value={choice.versionId}
                  className={secondaryButtonClass}
                  aria-label={t("training.addNamed", { title: choice.title })}
                >
                  {t("training.add")}
                </button>
              </li>
            ))}
            {found.items.length === 0 ? (
              <li className="px-3 py-2 text-sm text-muted">{t("training.plan.nothingFound")}</li>
            ) : null}
          </ul>
          <p className="text-sm text-muted">{t("training.plan.addHint")}</p>
          <p className="text-sm">
            <a
              href={`/clubs/${clubId}/training${sport ? `?profile=${sport}` : ""}`}
              className="text-accent underline"
            >
              {t("training.plan.library")}
            </a>
          </p>
        </section>
      ) : (
        <p className="text-sm text-muted">{t("training.plan.full", { max: TRAINING_PLANS_MAX })}</p>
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
              className="text-accent underline"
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
