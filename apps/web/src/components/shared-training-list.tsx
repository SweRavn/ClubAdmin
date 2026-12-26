// SPDX-License-Identifier: AGPL-3.0-only
// What clubs have shared, as a list (P3.13): in a club's library and on the
// public page. A search looks through a bounded number at a time: an empty
// page can have more behind it.
import { enumKey } from "@laganda/i18n";
import type { SharedTrainingItemSummary } from "@laganda/shared";
import { LinkButton, RowLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { type Query, stringOf } from "./history-filters.tsx";
import { licenceShort, trainingFacts } from "./training.tsx";
import { TRAINING_FILTERS } from "./training-filters.tsx";

export async function SharedTrainingList<T extends SharedTrainingItemSummary>({
  items,
  nextCursor,
  query,
  path,
  pathOf,
  empty,
}: {
  items: readonly T[];
  nextCursor: string | null;
  query: Query;
  path: string;
  pathOf: (item: T) => string;
  /** What to say when nothing at all is shared. */
  empty: string;
}) {
  const t = await getTranslations();
  const chosen = TRAINING_FILTERS.filter((name) => name !== "status" && stringOf(query[name]));
  const more = new URLSearchParams(chosen.map((name) => [name, stringOf(query[name])]));
  if (nextCursor) more.set("cursor", nextCursor);
  const searching = chosen.length > 0 || Boolean(query.cursor);
  return (
    <>
      <div id="training-items" aria-live="polite">
        {items.length > 0 ? (
          <ul className="divide-y divide-border rounded-lg border border-border bg-raised">
            {items.map((item) => (
              <li key={item.id} className="px-3 py-2" data-testid="shared-training-item">
                <RowLink href={pathOf(item)}>{item.title}</RowLink>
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
            {nextCursor
              ? t("training.shared.searchOn")
              : searching
                ? t("training.noMatches")
                : empty}
          </p>
        )}
      </div>
      {nextCursor ? (
        <LinkButton href={`${path}?${more.toString()}`}>
          {t(items.length > 0 ? "training.more" : "training.shared.older")}
        </LinkButton>
      ) : null}
    </>
  );
}
