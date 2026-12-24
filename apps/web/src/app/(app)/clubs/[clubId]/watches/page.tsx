// SPDX-License-Identifier: AGPL-3.0-only
// Bevakningar (P3.19 part A): the inbox of the news from the sources the
// club follows, newest first (keyset "show more"), filtered by source and
// by unread or handled. Each item shows its source, date and summary; its
// title opens the source's page in a new tab (the item is never copied).
// Marking read or handled is one tap and updates in place (ADR 0055);
// "Skicka vidare" chooses the audience and goes to the announcement draft
// it made. For club.watches.read; handling and forwarding for
// club.watches.manage (forwarding also club.announcements.send).
import { isUuid, WATCH_ITEM_STATES } from "@laganda/shared";
import { notFound } from "next/navigation";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import {
  ActionForm,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { sourceName, watchAccess, WatchesNav } from "../../../../../components/watches.tsx";
import { getClubGroups, getWatches, getWatchItems } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("watches.title") };
}

const one = (value: string | string[] | undefined) => (typeof value === "string" ? value : "");

export default async function WatchesPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale, timeZone] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
    getTimeZone(),
  ]);
  const access = await watchAccess(clubId);
  if (!access.read) notFound();
  const state = WATCH_ITEM_STATES.find((s) => s === one(query.state)) ?? "all";
  const source = isUuid(one(query.source)) ? one(query.source) : null;
  const cursor = isUuid(one(query.cursor)) ? one(query.cursor) : null;
  const [watches, page, groups] = await Promise.all([
    getWatches(clubId),
    getWatchItems(clubId, state, source, cursor),
    access.forward ? getClubGroups(clubId) : Promise.resolve([]),
  ]);
  const base = `/clubs/${clubId}/watches`;
  const href = (change: { state?: string; source?: string | null; cursor?: string | null }) => {
    const next = new URLSearchParams();
    const s = change.state ?? state;
    const src = change.source === undefined ? source : change.source;
    if (s !== "all") next.set("state", s);
    if (src) next.set("source", src);
    if (change.cursor) next.set("cursor", change.cursor);
    const q = next.toString();
    return q ? `${base}?${q}` : base;
  };
  const date = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone }).format(new Date(iso));
  const chip = (current: boolean) =>
    current ? "rounded bg-accent-soft px-2 py-1 font-medium" : "rounded px-2 py-1 underline";

  return (
    <div className="space-y-6" data-testid="watches">
      <div>
        <PageHeading helpTopic="watches.club">{t("watches.title")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("watches.intro")}</p>
      </div>
      <WatchesNav clubId={clubId} current="inbox" />
      <FormError code={query.error} />
      {watches.items.length === 0 ? (
        <p className="text-muted" data-testid="watches-none">
          {t("watches.noWatches")}{" "}
          <a href={`${base}/sources`} className="text-accent underline">
            {t("watches.chooseSources")}
          </a>
        </p>
      ) : (
        <div className="space-y-2 text-sm">
          <p className="flex flex-wrap items-center gap-2" data-testid="watches-filter-state">
            <span className="text-muted">{t("watches.filterState")}</span>
            {WATCH_ITEM_STATES.map((s) => (
              <a
                key={s}
                href={href({ state: s, cursor: null })}
                aria-current={s === state ? "page" : undefined}
                className={chip(s === state)}
                data-testid={`watches-state-${s}`}
              >
                {t(`watches.states.${s}`)}
              </a>
            ))}
          </p>
          <p className="flex flex-wrap items-center gap-2" data-testid="watches-filter-source">
            <span className="text-muted">{t("watches.filterSource")}</span>
            <a
              href={href({ source: null, cursor: null })}
              aria-current={source === null ? "page" : undefined}
              className={chip(source === null)}
            >
              {t("watches.allSources")}
            </a>
            {watches.items.map((w) => (
              <a
                key={w.id}
                href={href({ source: w.source.id, cursor: null })}
                aria-current={source === w.source.id ? "page" : undefined}
                className={chip(source === w.source.id)}
                data-testid="watches-source-filter"
              >
                {sourceName(w.source.name, locale)}
              </a>
            ))}
          </p>
        </div>
      )}
      {watches.items.length > 0 && page.items.length === 0 ? (
        <p className="text-muted" data-testid="watches-empty">
          {t("watches.empty")}
        </p>
      ) : null}
      {page.items.length > 0 ? (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {page.items.map((item) => {
            const unread = item.readAt === null;
            return (
              <li
                key={item.id}
                className="space-y-2 p-3"
                data-testid="watch-item"
                data-item-id={item.id}
                data-unread={unread ? "true" : "false"}
              >
                <p className="text-sm text-muted">
                  {sourceName(item.source.name, locale)}
                  {item.publishedAt ? ` · ${date(item.publishedAt)}` : ""}
                  {unread ? (
                    <span
                      className="ml-2 rounded bg-accent px-1.5 py-0.5 text-xs text-accent-fg"
                      data-testid="watch-item-unread"
                    >
                      {t("watches.unread")}
                    </span>
                  ) : null}
                  {item.handledAt ? (
                    <span className="ml-2 rounded border border-border px-1.5 py-0.5 text-xs">
                      {t("watches.handled")}
                    </span>
                  ) : null}
                </p>
                <h2 className={unread ? "font-semibold" : "font-medium"}>
                  {item.link ? (
                    <a
                      href={item.link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-accent underline-offset-2 hover:underline"
                      data-testid="watch-item-link"
                    >
                      {item.title}
                      <span className="sr-only"> {t("watches.newTab")}</span>
                    </a>
                  ) : (
                    item.title
                  )}
                </h2>
                {item.summary ? (
                  <p className="max-w-prose text-sm" data-testid="watch-item-summary">
                    {item.summary}
                  </p>
                ) : null}
                {item.forwardedAnnouncementId ? (
                  <p className="text-sm" data-testid="watch-item-forwarded">
                    {t("watches.forwarded")} ·{" "}
                    <a
                      href={`/clubs/${clubId}/announcements/${item.forwardedAnnouncementId}`}
                      className="text-accent underline"
                    >
                      {t("watches.openDraft")}
                    </a>
                  </p>
                ) : null}
                <div className="flex flex-wrap items-end gap-2">
                  {unread ? (
                    <ActionForm action="watch-item-read">
                      <input type="hidden" name="clubId" value={clubId} />
                      <input type="hidden" name="itemId" value={item.id} />
                      <button
                        type="submit"
                        className={secondaryButtonClass}
                        data-testid="watch-item-read"
                      >
                        {t("watches.markRead")}
                      </button>
                    </ActionForm>
                  ) : null}
                  {access.manage && !item.handledAt ? (
                    <ActionForm action="watch-item-handled">
                      <input type="hidden" name="clubId" value={clubId} />
                      <input type="hidden" name="itemId" value={item.id} />
                      <button
                        type="submit"
                        className={secondaryButtonClass}
                        data-testid="watch-item-handled"
                      >
                        {t("watches.markHandled")}
                      </button>
                    </ActionForm>
                  ) : null}
                </div>
                {access.forward ? (
                  <details className="text-sm" data-testid="watch-item-forward">
                    <summary className="cursor-pointer text-accent underline">
                      {t("watches.forwardAction")}
                    </summary>
                    <ActionForm
                      action="watch-item-forward"
                      className="mt-2 flex flex-wrap items-end gap-2"
                    >
                      <input type="hidden" name="clubId" value={clubId} />
                      <input type="hidden" name="itemId" value={item.id} />
                      <label className="space-y-1">
                        <span className="block text-sm">{t("watches.forwardTo")}</span>
                        <select
                          name="audience"
                          defaultValue="club"
                          className={inputClass}
                          data-testid="watch-forward-audience"
                        >
                          <option value="club">{t("watches.wholeClub")}</option>
                          {groups.map((g) => (
                            <option key={g.id} value={g.id}>
                              {g.name}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button
                        type="submit"
                        className={secondaryButtonClass}
                        data-testid="watch-forward-submit"
                      >
                        {t("watches.forwardAction")}
                      </button>
                      <p className="w-full text-muted">{t("watches.forwardHelp")}</p>
                    </ActionForm>
                  </details>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {page.nextCursor ? (
        <a
          href={href({ cursor: page.nextCursor })}
          className="text-sm text-accent underline"
          data-testid="watches-more"
        >
          {t("watches.showMore")}
        </a>
      ) : null}
    </div>
  );
}
