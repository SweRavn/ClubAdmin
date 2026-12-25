// SPDX-License-Identifier: AGPL-3.0-only
// "Träningsbank" (P3.13, ADR 0078): the exercises and sessions of the club's
// leaders, with filters that update in place. Those who plan some group's
// activities in the club see it; the API decides.
import { enumKey } from "@laganda/i18n";
import { getTranslations } from "next-intl/server";

import { buttonClass, secondaryButtonClass } from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { type Query, stringOf } from "../../../../../components/history-filters.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { trainingFacts } from "../../../../../components/training.tsx";
import {
  TRAINING_FILTERS,
  TrainingFilters,
  trainingQuery,
  TrainingTabs,
} from "../../../../../components/training-filters.tsx";
import { getTrainingItems } from "../../../../../server/data.ts";

type Props = { params: Promise<{ clubId: string }>; searchParams: Promise<Query> };

export async function generateMetadata() {
  return { title: (await getTranslations())("training.title") };
}

export default async function TrainingLibraryPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const { items, nextCursor } = await getTrainingItems(clubId, trainingQuery(query).toString());
  const path = `/clubs/${clubId}/training`;
  const chosen = TRAINING_FILTERS.filter((name) => stringOf(query[name]));
  const more = new URLSearchParams(chosen.map((name) => [name, stringOf(query[name])]));
  if (nextCursor) more.set("cursor", nextCursor);
  return (
    <div className="space-y-6" data-testid="training-library">
      <div className="space-y-1">
        <PageHeading helpTopic="training.library">{t("training.title")}</PageHeading>
        <p className="max-w-prose text-sm text-muted">{t("training.intro")}</p>
      </div>
      <TrainingTabs clubId={clubId} current="own" />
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
      <TrainingFilters query={query} path={path} chosen={chosen.length > 0} statuses />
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
            {" · "}
            <a href={`${path}/shared`} className="text-accent underline">
              {t("training.lookAtOthers")}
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
