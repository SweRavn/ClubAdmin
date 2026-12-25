// SPDX-License-Identifier: AGPL-3.0-only
// The search for functions as a page: its results without JavaScript, and
// the choice of a group (or a club) for a function that can be done in
// several (?function=). Without a question: everything the person may do.
import { helpAddress, searchHelp } from "@laganda/help";
import { EmptyState } from "@laganda/ui";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { inputClass, secondaryButtonClass } from "../../../components/action-form.tsx";
import { findFunctions, respelled } from "../../../components/function-search/match.ts";
import { PageHeading } from "../../../components/page-heading.tsx";
import { getMenuClub } from "../../../server/context.ts";
import { type FunctionKey, FUNCTIONS } from "../../../server/function-catalogue.ts";
import { addressOf, clubsToSearch, functionIndex, placesOf } from "../../../server/functions.ts";
import { helpIndex } from "../../../server/help.ts";
import { idParam } from "../../../server/return-to.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await getTranslations())("functionSearch.title") };
}

const isFunction = (key: unknown): key is FunctionKey =>
  typeof key === "string" && Object.hasOwn(FUNCTIONS, key);

export default async function SearchPage({ searchParams }: Props) {
  const [t, locale, query, menuClub] = await Promise.all([
    getTranslations(),
    getLocale(),
    searchParams,
    getMenuClub(),
  ]);
  const clubId = idParam(query.club) ?? menuClub?.id ?? null;
  if (query.function !== undefined) {
    if (!isFunction(query.function)) notFound();
    return <ChoosePlace id={query.function} clubId={clubId} />;
  }
  const asked = typeof query.q === "string" ? query.q.trim().slice(0, 100) : "";
  const index = await functionIndex(clubId);
  const functions = asked
    ? findFunctions(index, asked, 30)
    : index.items.map((i) => ({ key: i.id, title: i.title, about: i.about, href: i.href }));
  const pages = helpIndex(locale);
  let help = asked ? searchHelp(pages, asked) : [];
  if (asked && help.length === 0) help = searchHelp(pages, respelled(index, asked));
  help = help.slice(0, 10);
  return (
    <div className="space-y-6" data-testid="search-page">
      <PageHeading helpTopic="search.functions">{t("functionSearch.title")}</PageHeading>
      <p className="text-muted">{t("functionSearch.intro")}</p>
      <form method="get" role="search" className="flex flex-wrap gap-2">
        {clubId ? <input type="hidden" name="club" value={clubId} /> : null}
        <input
          type="search"
          name="q"
          defaultValue={asked}
          maxLength={100}
          aria-label={t("functionSearch.placeholder")}
          className={`${inputClass} max-w-md`}
          data-testid="search-page-query"
        />
        <button type="submit" className={secondaryButtonClass}>
          {t("functionSearch.submit")}
        </button>
      </form>
      {asked ? (
        <p role="status" className="text-sm text-muted">
          {t("functionSearch.count", { count: functions.length + help.length })}
        </p>
      ) : null}
      {functions.length + help.length === 0 ? (
        <EmptyState title={t("functionSearch.none")} />
      ) : null}
      {functions.length > 0 ? (
        <section aria-labelledby="found-functions" className="space-y-2">
          <h2 id="found-functions" className="text-lg font-semibold">
            {asked ? t("functionSearch.functions") : t("functionSearch.all")}
          </h2>
          <ul className="space-y-1" data-testid="search-page-functions">
            {functions.map((hit) => (
              <li key={hit.key} className="flex flex-wrap items-baseline gap-x-3">
                <a href={hit.href} className="inline-block py-1 text-accent underline">
                  {hit.title}
                </a>
                <span className="text-sm text-muted">{hit.about}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {help.length > 0 ? (
        <section aria-labelledby="found-help" className="space-y-2">
          <h2 id="found-help" className="text-lg font-semibold">
            {t("functionSearch.help")}
          </h2>
          <ul className="space-y-2" data-testid="search-page-help">
            {help.map(({ page, section }) => (
              <li key={page.id}>
                <a
                  href={helpAddress(locale, page.id, section?.id)}
                  className="text-accent underline"
                >
                  {page.title}
                </a>
                <p className="text-sm text-muted">{page.summary}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

/** Where the function can be done: the groups (or clubs) in which the person may. */
async function ChoosePlace({ id, clubId }: { id: FunctionKey; clubId: string | null }) {
  const [t, clubs] = await Promise.all([getTranslations(), clubsToSearch(clubId)]);
  const entry = FUNCTIONS[id];
  const places = placesOf(entry, clubs) ?? [];
  const byClub = clubs
    .map((club) => ({ club, places: places.filter((p) => p.clubId === club.id) }))
    .filter((c) => c.places.length > 0);
  return (
    <div className="space-y-6" data-testid="search-choose">
      <PageHeading helpTopic="search.functions">
        {t("functionSearch.chooseTitle", { name: t(`functionSearch.items.${id}.title`) })}
      </PageHeading>
      {places.length === 0 ? <EmptyState title={t("functionSearch.none")} /> : null}
      {byClub.map(({ club, places }) => (
        <section key={club.id} aria-label={club.name} className="space-y-2">
          {clubs.length > 1 && entry.href.includes("[groupId]") ? (
            <h2 className="text-lg font-semibold">{club.name}</h2>
          ) : null}
          <ul className="grid gap-1 sm:grid-cols-2">
            {places.map((place) => (
              <li key={place.id}>
                <a
                  href={addressOf(entry, place)}
                  className="block rounded-md border border-border bg-raised px-4 py-3 text-accent underline"
                >
                  {place.name}
                </a>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
