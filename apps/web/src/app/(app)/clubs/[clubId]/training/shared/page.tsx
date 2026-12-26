// SPDX-License-Identifier: AGPL-3.0-only
// What other clubs share (P3.13 part C, ADR 0078), the newest first, with the
// library's own filters.
import { getTranslations } from "next-intl/server";

import { type Query, stringOf } from "../../../../../../components/history-filters.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { SharedTrainingList } from "../../../../../../components/shared-training-list.tsx";
import {
  TRAINING_FILTERS,
  TrainingFilters,
  trainingQuery,
  TrainingTabs,
} from "../../../../../../components/training-filters.tsx";
import { getSharedTrainingItems } from "../../../../../../server/data.ts";

type Props = { params: Promise<{ clubId: string }>; searchParams: Promise<Query> };

export async function generateMetadata() {
  return { title: (await getTranslations())("training.shared.title") };
}

export default async function SharedTrainingPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const wanted = trainingQuery(query);
  // Only the club's own have a state.
  wanted.delete("status");
  const { items, nextCursor } = await getSharedTrainingItems(wanted.toString());
  const path = `/clubs/${clubId}/training/shared`;
  const chosen = TRAINING_FILTERS.some((name) => name !== "status" && stringOf(query[name]));
  return (
    <div className="space-y-6" data-testid="shared-training">
      <div className="space-y-1">
        <PageHeading helpTopic="training.shared">{t("training.title")}</PageHeading>
        <p className="max-w-prose text-sm text-muted">{t("training.shared.intro")}</p>
      </div>
      <TrainingTabs clubId={clubId} current="shared" />
      <TrainingFilters query={query} path={path} chosen={chosen} />
      <SharedTrainingList
        items={items}
        nextCursor={nextCursor}
        query={query}
        path={path}
        pathOf={(item) => `${path}/${item.id}`}
        empty={t("training.shared.empty")}
      />
    </div>
  );
}
