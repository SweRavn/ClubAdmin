// SPDX-License-Identifier: AGPL-3.0-only
// What the club's list and the list of what others share have in common
// (P3.13): the tabs between them, the filters, and which values the API takes.
import { enumKey } from "@laganda/i18n";
import {
  TRAINING_ITEM_KINDS,
  TRAINING_MINUTES_MAX,
  TRAINING_TAGS,
  TrainingItemsQuerySchema,
} from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { inputClass, secondaryButtonClass } from "./action-form.tsx";
import { type Query, stringOf } from "./history-filters.tsx";
import { LiveFilters } from "./live-filters.tsx";
import { LiveSearch, SubmitWithoutScript } from "./live-search.tsx";
import { trainingLanguages, trainingProfiles } from "./training.tsx";

/** The filters as the API reads them; a value that is not one is left out. `status` is the club's own list's. */
export function trainingQuery(query: Query): URLSearchParams {
  const age = stringOf(query.age);
  const wanted: Record<string, string> = {
    q: stringOf(query.q),
    kind: stringOf(query.kind),
    status: stringOf(query.status),
    language: stringOf(query.language),
    profileKey: stringOf(query.profile),
    tag: stringOf(query.tag),
    ageFrom: age,
    ageTo: age,
    players: stringOf(query.players),
    maxMinutes: stringOf(query.minutes),
    cursor: stringOf(query.cursor),
  };
  const params = new URLSearchParams({ limit: "50" });
  for (const [name, value] of Object.entries(wanted)) {
    if (value && TrainingItemsQuerySchema.safeParse({ [name]: value }).success)
      params.set(name, value);
  }
  return params;
}

export const TRAINING_FILTERS = [
  "q",
  "kind",
  "status",
  "language",
  "profile",
  "tag",
  "age",
  "players",
  "minutes",
] as const;

/** Between the club's own and what other clubs share. */
export async function TrainingTabs({
  clubId,
  current,
}: {
  clubId: string;
  current: "own" | "shared";
}) {
  const t = await getTranslations();
  const path = `/clubs/${clubId}/training`;
  return (
    <nav
      aria-label={t("training.tabs.label")}
      className="flex flex-wrap gap-4 border-b border-border"
    >
      {(["own", "shared"] as const).map((tab) => (
        <a
          key={tab}
          href={tab === "own" ? path : `${path}/shared`}
          aria-current={tab === current ? "page" : undefined}
          className={
            tab === current
              ? "border-b-2 border-accent pb-2 font-medium"
              : "pb-2 text-muted hover:text-fg"
          }
          data-testid={`training-tab-${tab}`}
        >
          {t(`training.tabs.${tab}`)}
        </a>
      ))}
    </nav>
  );
}

export async function TrainingFilters({
  query,
  path,
  chosen,
  statuses = false,
}: {
  query: Query;
  path: string;
  /** Something is chosen: a link takes it all away. */
  chosen: boolean;
  /** Drafts and archived ones can be chosen: the club's own list. */
  statuses?: boolean;
}) {
  const [t, languages, profiles] = await Promise.all([
    getTranslations(),
    trainingLanguages(),
    trainingProfiles(),
  ]);
  const select = (
    name: "kind" | "status" | "language" | "profile" | "tag",
    options: readonly { value: string; label: string }[],
    any = t("training.all"),
  ) => (
    <label className="block text-sm">
      {t(`training.filters.${name}`)}
      <select
        name={name}
        defaultValue={stringOf(query[name])}
        className={inputClass}
        data-testid={`training-filter-${name}`}
      >
        <option value="">{any}</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
  const number = (name: "age" | "players" | "minutes", max: number) => (
    <label className="block text-sm">
      {t(`training.filters.${name === "minutes" ? "maxMinutes" : name}`)}
      <input
        name={name}
        type="number"
        min={name === "age" ? 0 : 1}
        max={max}
        defaultValue={stringOf(query[name])}
        className={inputClass}
        data-testid={`training-filter-${name}`}
      />
    </label>
  );
  return (
    <>
      <LiveFilters className="space-y-3" testId="training-filters">
        {/* A new search starts from the first page. */}
        <input type="hidden" name="cursor" value="" />
        <LiveSearch
          name="q"
          defaultValue={stringOf(query.q)}
          label={t("training.search")}
          resultsId="training-items"
          testId="training-search"
          className={inputClass}
        />
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {select(
            "kind",
            TRAINING_ITEM_KINDS.map((value) => ({
              value,
              label: t(enumKey("training.kinds", value)),
            })),
          )}
          {select("profile", profiles)}
          {number("age", 120)}
          {number("players", 200)}
          {number("minutes", TRAINING_MINUTES_MAX)}
          {select(
            "tag",
            TRAINING_TAGS.map((value) => ({ value, label: t(enumKey("training.tags", value)) })),
          )}
          {select("language", languages)}
          {statuses
            ? select(
                "status",
                (["draft", "archived"] as const).map((value) => ({
                  value,
                  label: t(`training.statusFilter.${value}`),
                })),
                t("training.statusFilter.current"),
              )
            : null}
        </div>
        <SubmitWithoutScript>
          <button type="submit" className={secondaryButtonClass}>
            {t("training.filter")}
          </button>
        </SubmitWithoutScript>
      </LiveFilters>
      {chosen ? (
        // A whole page load: the fields are emptied too.
        <p className="text-sm">
          <a href={path} className="text-accent underline">
            {t("training.clear")}
          </a>
        </p>
      ) : null}
    </>
  );
}
