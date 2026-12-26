// SPDX-License-Identifier: AGPL-3.0-only
// What can be added to a session or a plan (P3.13): the club's own, or what
// other clubs share (part C), searched in place. Each button belongs to the
// editor's form and saves it whole.
import { enumKey, profileName } from "@laganda/i18n";
import type { TrainingItemKind } from "@laganda/shared";
import { LinkButton, TextLink } from "@laganda/ui/links";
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
  sport = null,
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
  /** The page's: `q`, `source`, `all` and `cursor`. */
  query: Query;
  /** What the search leaves in the URL. */
  keep?: Record<string, string>;
  /** Only what is for this activity profile, unless `query.all` or there is nothing. */
  sport?: string | null;
  /** What a button adds. */
  valueOf: (choice: { versionId: string; minutes: number | null }) => string;
  labels: { search: string; none: string };
}) {
  const t = await getTranslations();
  const q = stringOf(query.q);
  const shared = stringOf(query.source) === "shared";
  const cursor = stringOf(query.cursor);
  const all = stringOf(query.all) === "1";
  const profile = all ? null : sport;
  const search = (profileKey: string | null) => {
    const wanted = new URLSearchParams({
      limit: "10",
      ...(kind ? { kind } : {}),
      ...(q.length >= 2 ? { q } : {}),
      ...(profileKey ? { profileKey } : {}),
      ...(shared && cursor ? { cursor } : {}),
    }).toString();
    return shared ? getSharedTrainingItems(wanted) : getTrainingItems(clubId, wanted);
  };
  const own = await search(profile);
  // Nothing written for the sport yet: everything rather than an empty list.
  const narrowed = Boolean(profile && (own.items.length > 0 || own.nextCursor || cursor));
  const { items, nextCursor } = profile && !narrowed ? await search(null) : own;
  const shown = {
    ...keep,
    ...(shared ? { source: "shared" } : {}),
    ...(q ? { q } : {}),
  };
  const everything = new URLSearchParams({ ...shown, all: "1" });
  const older = new URLSearchParams({
    ...shown,
    ...(all ? { all: "1" } : {}),
    ...(nextCursor ? { cursor: nextCursor } : {}),
  });
  return (
    <>
      <LiveFilters className="space-y-3">
        {Object.entries({ ...keep, ...(all ? { all: "1" } : {}) }).map(([field, value]) => (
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
      {narrowed && profile ? (
        <p className="text-sm text-muted" data-testid={`${name}-sport`}>
          {t("training.plan.onlySport", {
            name: profileName(t, { key: profile, name: profile }),
          })}{" "}
          <TextLink href={`?${everything.toString()}`}>{t("training.plan.allSports")}</TextLink>
        </p>
      ) : null}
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
                <span className="block text-sm">
                  <TextLink href={`/clubs/${clubId}/training/shared/${choice.id}`}>
                    {`${choice.publisher} · ${licenceShort(t, choice.licence)}`}
                  </TextLink>
                </span>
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
          <LinkButton href={`?${older.toString()}`} data-testid={`${name}-older`}>
            {t("training.plan.searchOlder")}
          </LinkButton>
        </p>
      ) : null}
    </>
  );
}
