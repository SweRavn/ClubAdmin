// SPDX-License-Identifier: AGPL-3.0-only
// Bevakningar → Källor (P3.19 part A): the catalogue of the club's country
// (the federations' sources) and the club's own feeds, each with its
// health (OK, failing, not responding, not fetched yet). Those who manage
// the club's watches follow or stop following a source with one tap, keep
// keywords per source (saved in place, ADR 0055) and add a feed by its
// URL; the others see what the club follows.
import { notFound } from "next/navigation";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import {
  sourceName,
  SourceStatus,
  watchAccess,
  WatchesNav,
} from "../../../../../../components/watches.tsx";
import { getWatches, getWatchSources } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: `${t("watches.sources")} · ${t("watches.title")}` };
}

export default async function WatchSourcesPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale, timeZone] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
    getTimeZone(),
  ]);
  const access = await watchAccess(clubId);
  if (!access.read) notFound();
  const [sources, watches] = await Promise.all([getWatchSources(clubId), getWatches(clubId)]);
  const keywordsOf = new Map(watches.items.map((w) => [w.id, w.keywords]));
  const when = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone }).format(
      new Date(iso),
    );
  const sections = [
    { key: "catalogue", items: sources.items.filter((s) => s.catalogue) },
    { key: "own", items: sources.items.filter((s) => !s.catalogue) },
  ] as const;

  return (
    <div className="space-y-6" data-testid="watch-sources">
      <div>
        <PageHeading helpTopic="watches.club">{t("watches.title")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">
          {access.manage ? t("watches.keywordsHelp") : t("watches.readOnly")}
        </p>
      </div>
      <WatchesNav clubId={clubId} current="sources" />
      <FormError code={query.error} />
      {query.added ? <Notice>{t("watches.added")}</Notice> : null}
      {query.saved ? <Notice>{t("watches.saved")}</Notice> : null}
      {sources.items.length === 0 ? <p className="text-muted">{t("watches.noSources")}</p> : null}
      {sections.map((section) =>
        section.items.length === 0 ? null : (
          <section
            key={section.key}
            className="space-y-2"
            aria-labelledby={`watch-sources-${section.key}`}
          >
            <h2 id={`watch-sources-${section.key}`} className="text-lg font-semibold">
              {t(`watches.${section.key}`)}
            </h2>
            <ul className="divide-y divide-border rounded-lg border border-border">
              {section.items.map((s) => {
                const name = sourceName(s.name, locale);
                const followed = s.watchId !== null;
                const keywords = s.watchId ? (keywordsOf.get(s.watchId) ?? []) : [];
                return (
                  <li
                    key={s.id}
                    className="space-y-2 p-3"
                    data-testid="watch-source"
                    data-source-id={s.id}
                    data-followed={followed ? "true" : "false"}
                  >
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="font-medium" data-testid="watch-source-name">
                          {name}
                        </p>
                        <p className="text-sm text-muted">
                          <SourceStatus source={s} />
                          {` · ${t(`watches.kinds.${s.kind}`)}`}
                          {s.lastFetchedAt
                            ? ` · ${t("watches.lastFetched", { when: when(s.lastFetchedAt) })}`
                            : ""}
                        </p>
                        <p className="truncate text-xs text-muted">{s.url}</p>
                      </div>
                      {access.manage ? (
                        // One tap (ADR 0055): following saves at once.
                        <ActionForm action={followed ? "watch-unfollow" : "watch-follow"}>
                          <input type="hidden" name="clubId" value={clubId} />
                          {s.watchId ? (
                            <input type="hidden" name="watchId" value={s.watchId} />
                          ) : (
                            <input type="hidden" name="sourceId" value={s.id} />
                          )}
                          <button
                            type="submit"
                            role="switch"
                            aria-checked={followed}
                            aria-label={
                              followed
                                ? t("watches.unfollow", { name })
                                : t("watches.follow", { name })
                            }
                            className={secondaryButtonClass}
                            data-testid="watch-source-toggle"
                          >
                            {followed ? t("watches.following") : t("watches.notFollowing")}
                          </button>
                        </ActionForm>
                      ) : (
                        <span className="text-sm">
                          {followed ? t("watches.following") : t("watches.notFollowing")}
                        </span>
                      )}
                    </div>
                    {followed && s.watchId ? (
                      access.manage ? (
                        <ActionForm
                          action="watch-keywords"
                          className="flex flex-wrap items-end gap-2"
                          testId="watch-keywords-form"
                        >
                          <input type="hidden" name="clubId" value={clubId} />
                          <input type="hidden" name="watchId" value={s.watchId} />
                          <label className="min-w-0 flex-1 space-y-1">
                            <span className="block text-sm">{t("watches.keywords")}</span>
                            <input
                              name="keywords"
                              defaultValue={keywords.join(", ")}
                              placeholder={t("watches.noKeywords")}
                              maxLength={450}
                              className={inputClass}
                              data-testid="watch-keywords"
                            />
                          </label>
                          <button
                            type="submit"
                            className={secondaryButtonClass}
                            data-testid="watch-keywords-save"
                          >
                            {t("watches.saveKeywords")}
                          </button>
                        </ActionForm>
                      ) : (
                        <p className="text-sm" data-testid="watch-keywords-text">
                          {t("watches.keywords")}:{" "}
                          {keywords.length > 0 ? keywords.join(", ") : t("watches.noKeywords")}
                        </p>
                      )
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </section>
        ),
      )}
      {access.manage ? (
        <section className="space-y-2" aria-labelledby="watch-add-feed">
          <h2 id="watch-add-feed" className="text-lg font-semibold">
            {t("watches.addFeed")}
          </h2>
          <p className="max-w-prose text-sm text-muted">{t("watches.addFeedHelp")}</p>
          <ActionForm
            action="watch-add-feed"
            className="grid gap-3 sm:grid-cols-2"
            testId="watch-add"
          >
            <input type="hidden" name="clubId" value={clubId} />
            <label className="space-y-1">
              <span className="block text-sm">{t("watches.url")}</span>
              <input
                name="url"
                type="url"
                required
                maxLength={500}
                className={inputClass}
                data-testid="watch-add-url"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-sm">{t("watches.keywords")}</span>
              <input
                name="keywords"
                placeholder={t("watches.noKeywords")}
                maxLength={450}
                className={inputClass}
                data-testid="watch-add-keywords"
              />
            </label>
            <div>
              <button type="submit" className={buttonClass} data-testid="watch-add-submit">
                {t("watches.add")}
              </button>
            </div>
          </ActionForm>
        </section>
      ) : null}
    </div>
  );
}
