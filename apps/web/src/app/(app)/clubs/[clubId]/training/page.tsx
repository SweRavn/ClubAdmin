// SPDX-License-Identifier: AGPL-3.0-only
// "Träningsbank" (P3.13, ADR 0078): the exercises and sessions of the club's
// leaders, with filters that update in place. Those who plan some group's
// activities in the club see it; the API decides.
import { enumKey } from "@laganda/i18n";
import {
  TRAINING_ITEM_KINDS,
  TRAINING_MINUTES_MAX,
  TRAINING_TAGS,
  TrainingItemsQuerySchema,
} from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import {
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { type Query, stringOf } from "../../../../../components/history-filters.tsx";
import { LiveFilters } from "../../../../../components/live-filters.tsx";
import { LiveSearch, SubmitWithoutScript } from "../../../../../components/live-search.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import {
  trainingFacts,
  trainingLanguages,
  trainingProfiles,
} from "../../../../../components/training.tsx";
import { getTrainingItems } from "../../../../../server/data.ts";

type Props = { params: Promise<{ clubId: string }>; searchParams: Promise<Query> };

export async function generateMetadata() {
  return { title: (await getTranslations())("training.title") };
}

/** The filters as the API reads them; a value that is not one is left out. */
function apiQuery(query: Query): URLSearchParams {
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

const FILTERS = [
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

export default async function TrainingLibraryPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, languages, profiles] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    trainingLanguages(),
    trainingProfiles(),
  ]);
  const { items, nextCursor } = await getTrainingItems(clubId, apiQuery(query).toString());
  const path = `/clubs/${clubId}/training`;
  const chosen = FILTERS.filter((name) => stringOf(query[name]));
  const more = new URLSearchParams(chosen.map((name) => [name, stringOf(query[name])]));
  if (nextCursor) more.set("cursor", nextCursor);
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
    <div className="space-y-6" data-testid="training-library">
      <div className="space-y-1">
        <PageHeading helpTopic="training.library">{t("training.title")}</PageHeading>
        <p className="max-w-prose text-sm text-muted">{t("training.intro")}</p>
      </div>
      <FormError code={query.error} />
      {query.removed ? <Notice>{t("training.removed")}</Notice> : null}
      <p className="flex flex-wrap gap-2">
        <a
          href={`${path}/new?kind=exercise`}
          className={buttonClass}
          data-testid="new-training-exercise"
        >
          {t("training.new_exercise")}
        </a>
        <a
          href={`${path}/new?kind=session`}
          className={secondaryButtonClass}
          data-testid="new-training-session"
        >
          {t("training.new_session")}
        </a>
      </p>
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
          {select(
            "status",
            (["draft", "archived"] as const).map((value) => ({
              value,
              label: t(`training.statusFilter.${value}`),
            })),
            t("training.statusFilter.current"),
          )}
        </div>
        <SubmitWithoutScript>
          <button type="submit" className={secondaryButtonClass}>
            {t("training.filter")}
          </button>
        </SubmitWithoutScript>
      </LiveFilters>
      {chosen.length > 0 ? (
        // A whole page load: the fields are emptied too.
        <p className="text-sm">
          <a href={path} className="text-accent underline">
            {t("training.clear")}
          </a>
        </p>
      ) : null}
      <div id="training-items" aria-live="polite">
        {items.length > 0 ? (
          <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
            {items.map((item) => (
              <li key={item.id} className="px-3 py-2" data-testid="training-item">
                <a href={`${path}/${item.id}`} className="font-medium underline">
                  {item.title}
                </a>
                <span className="text-sm text-muted">
                  {` · ${t(enumKey("training.kinds", item.kind))}`}
                  {item.status === "club"
                    ? null
                    : ` · ${t(enumKey("training.statuses", item.status))}`}
                </span>
                <span className="block text-sm text-muted">{trainingFacts(t, item)}</span>
              </li>
            ))}
          </ul>
        ) : chosen.length > 0 || query.cursor ? (
          <p className="text-muted">{t("training.noMatches")}</p>
        ) : (
          <p data-testid="training-empty">
            <span className="text-muted">{t("training.empty")}</span>{" "}
            <a href={`${path}/new?kind=exercise`} className="text-accent underline">
              {t("training.firstExercise")}
            </a>
          </p>
        )}
      </div>
      {nextCursor ? (
        <a href={`${path}?${more.toString()}`} className="text-accent underline">
          {t("training.more")}
        </a>
      ) : null}
    </div>
  );
}
