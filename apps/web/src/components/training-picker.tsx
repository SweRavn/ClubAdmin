// SPDX-License-Identifier: AGPL-3.0-only
// What can be added to a session or a plan (P3.13): the club's own, or what
// other clubs share (part C), searched in place. Each button belongs to the
// editor's form and saves it whole.
import { enumKey } from "@laganda/i18n";
import type { TrainingItemKind } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { getSharedTrainingItems, getTrainingItems } from "../server/data.ts";
import { inputClass, secondaryButtonClass } from "./action-form.tsx";
import { type Query, stringOf } from "./history-filters.tsx";
import { LiveFilters } from "./live-filters.tsx";
import { LiveSearch, SubmitWithoutScript } from "./live-search.tsx";
import { licenceShort, trainingFacts } from "./training.tsx";

export async function TrainingPicker({
  clubId,
  form,
  name,
  kind,
  query,
  keep = {},
  valueOf,
  labels,
}: {
  clubId: string;
  /** The editor's form. */
  form: string;
  /** Starts the test IDs and the list's ID. */
  name: string;
  /** Only these; without it both, and the kind is shown. */
  kind?: TrainingItemKind;
  /** The page's: `q`, `source` and `cursor`. */
  query: Query;
  /** What the search leaves in the URL. */
  keep?: Record<string, string>;
  /** What a button adds. */
  valueOf: (choice: { versionId: string; minutes: number | null }) => string;
  labels: { search: string; none: string };
}) {
  const t = await getTranslations();
  const q = stringOf(query.q);
  const shared = stringOf(query.source) === "shared";
  const cursor = stringOf(query.cursor);
  const wanted = new URLSearchParams({
    limit: "10",
    ...(kind ? { kind } : {}),
    ...(q.length >= 2 ? { q } : {}),
    ...(shared && cursor ? { cursor } : {}),
  }).toString();
  const { items, nextCursor } = shared
    ? await getSharedTrainingItems(wanted)
    : await getTrainingItems(clubId, wanted);
  const older = new URLSearchParams({
    ...keep,
    source: "shared",
    ...(q ? { q } : {}),
    ...(nextCursor ? { cursor: nextCursor } : {}),
  });
  return (
    <>
      <LiveFilters className="space-y-3">
        {Object.entries(keep).map(([field, value]) => (
          <input key={field} type="hidden" name={field} value={value} />
        ))}
        <label className="block text-sm">
          {t("training.plan.source")}
          <select
            name="source"
            defaultValue={shared ? "shared" : ""}
            className={inputClass}
            data-testid={`${name}-from`}
          >
            <option value="">{t("training.tabs.own")}</option>
            <option value="shared">{t("training.tabs.shared")}</option>
          </select>
        </label>
        <LiveSearch
          name="q"
          defaultValue={q}
          label={labels.search}
          resultsId={`${name}-choices`}
          testId={`${name}-search`}
          className={inputClass}
        />
        <SubmitWithoutScript>
          <button type="submit" className={secondaryButtonClass}>
            {t("training.filter")}
          </button>
        </SubmitWithoutScript>
      </LiveFilters>
      <ul
        id={`${name}-choices`}
        className="divide-y divide-border rounded-lg border border-border bg-raised"
      >
        {items.map((choice) => (
          <li
            key={choice.id}
            className="flex flex-wrap items-center gap-3 px-3 py-2"
            data-testid={`${name}-choice`}
          >
            <span className="min-w-48 flex-1">
              {choice.title}
              <span className="block text-sm text-muted">
                {[
                  kind ? null : t(enumKey("training.kinds", choice.kind)),
                  "status" in choice && choice.status === "draft"
                    ? t("training.statuses.draft")
                    : null,
                  trainingFacts(t, choice),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              {"publisher" in choice ? (
                <a
                  href={`/clubs/${clubId}/training/shared/${choice.id}`}
                  className="block text-sm underline"
                >
                  {`${choice.publisher} · ${licenceShort(t, choice.licence)}`}
                </a>
              ) : null}
            </span>
            <button
              type="submit"
              form={form}
              name="add"
              value={valueOf(choice)}
              className={secondaryButtonClass}
              aria-label={t("training.addNamed", { title: choice.title })}
            >
              {t("training.add")}
            </button>
          </li>
        ))}
        {items.length === 0 ? (
          <li className="px-3 py-2 text-sm text-muted">
            {shared && nextCursor ? t("training.shared.searchOn") : labels.none}
          </li>
        ) : null}
      </ul>
      {shared && nextCursor ? (
        <p className="text-sm">
          <a
            href={`?${older.toString()}`}
            className="text-accent underline"
            data-testid={`${name}-older`}
          >
            {t("training.plan.searchOlder")}
          </a>
        </p>
      ) : null}
    </>
  );
}
