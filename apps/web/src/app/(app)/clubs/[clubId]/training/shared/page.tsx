// SPDX-License-Identifier: AGPL-3.0-only
// What other clubs share (P3.13 part C, ADR 0078), the newest first, with the
// library's own filters. A search looks through a bounded number at a time:
// an empty page can have more behind it.
import { enumKey } from "@laganda/i18n";
import { getTranslations } from "next-intl/server";

import { type Query, stringOf } from "../../../../../../components/history-filters.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { licenceShort, trainingFacts } from "../../../../../../components/training.tsx";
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
  const chosen = TRAINING_FILTERS.filter((name) => name !== "status" && stringOf(query[name]));
  const more = new URLSearchParams(chosen.map((name) => [name, stringOf(query[name])]));
  if (nextCursor) more.set("cursor", nextCursor);
  const searching = chosen.length > 0 || Boolean(query.cursor);
  return (
    <div className="space-y-6" data-testid="shared-training">
      <div className="space-y-1">
        <PageHeading helpTopic="training.shared">{t("training.title")}</PageHeading>
        <p className="max-w-prose text-sm text-muted">{t("training.shared.intro")}</p>
      </div>
      <TrainingTabs clubId={clubId} current="shared" />
      <TrainingFilters query={query} path={path} chosen={chosen.length > 0} />
      <div id="training-items" aria-live="polite">
        {items.length > 0 ? (
          <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
            {items.map((item) => (
              <li key={item.id} className="px-3 py-2" data-testid="shared-training-item">
                <a href={`${path}/${item.id}`} className="font-medium underline">
                  {item.title}
                </a>
                <span className="text-sm text-muted">
                  {` · ${t(enumKey("training.kinds", item.kind))}`}
                </span>
                <span className="block text-sm text-muted">{trainingFacts(t, item)}</span>
                <span className="block text-sm">
                  {`${item.publisher} · ${licenceShort(t, item.licence)}`}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted" data-testid="shared-training-none">
            {t(
              nextCursor
                ? "training.shared.searchOn"
                : searching
                  ? "training.noMatches"
                  : "training.shared.empty",
            )}
          </p>
        )}
      </div>
      {nextCursor ? (
        <a href={`${path}?${more.toString()}`} className="text-accent underline">
          {t(items.length > 0 ? "training.more" : "training.shared.older")}
        </a>
      ) : null}
    </div>
  );
}
