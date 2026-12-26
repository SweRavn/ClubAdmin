// SPDX-License-Identifier: AGPL-3.0-only
// Everything clubs share with everyone (P3.13 part D), the newest first,
// with the library's own filters.
import { getTranslations } from "next-intl/server";

import { type Query, stringOf } from "../../components/history-filters.tsx";
import { SharedTrainingList } from "../../components/shared-training-list.tsx";
import {
  TRAINING_FILTERS,
  TrainingFilters,
  trainingQuery,
} from "../../components/training-filters.tsx";
import { getPublicTrainingItems, publicTrainingMetadata } from "../../server/public-training.ts";

type Props = { searchParams: Promise<Query> };

export async function generateMetadata() {
  const t = await getTranslations();
  return publicTrainingMetadata(
    "/training",
    t("training.public.title"),
    t("training.public.intro"),
  );
}

export default async function PublicTrainingPage({ searchParams }: Props) {
  const [query, t] = await Promise.all([searchParams, getTranslations()]);
  const wanted = trainingQuery(query);
  wanted.delete("status");
  const { items, nextCursor } = await getPublicTrainingItems(wanted.toString());
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold">{t("training.public.title")}</h1>
        <p className="max-w-prose text-muted">{t("training.public.intro")}</p>
      </div>
      <TrainingFilters
        query={query}
        path="/training"
        chosen={TRAINING_FILTERS.some((name) => name !== "status" && stringOf(query[name]))}
      />
      <SharedTrainingList
        items={items}
        nextCursor={nextCursor}
        query={query}
        path="/training"
        pathOf={(item) => `/training/${item.slug}`}
        empty={t("training.public.empty")}
      />
    </div>
  );
}
