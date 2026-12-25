// SPDX-License-Identifier: AGPL-3.0-only
// The club's public events (P3.11), those somebody marked.
import { isIndexable, isUuid } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { PublicEvents, PublicPageTitle } from "../../../../components/public-site.tsx";
import {
  getPublicEvents,
  getPublicSite,
  publicLinks,
  publicMetadata,
} from "../../../../server/public-pages.ts";

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props) {
  const { slug } = await params;
  const [site, t] = await Promise.all([getPublicSite(slug), getTranslations()]);
  return publicMetadata(slug, {
    path: "events",
    title: t("publicSite.pages.events"),
    indexable: isIndexable({ kind: "events", siteIndexed: site.indexed }),
  });
}

export default async function PublicEventsPage({ params, searchParams }: Props) {
  const [{ slug }, { cursor }] = await Promise.all([params, searchParams]);
  const [site, events, links, t] = await Promise.all([
    getPublicSite(slug),
    getPublicEvents(slug, typeof cursor === "string" && isUuid(cursor) ? cursor : null),
    publicLinks(slug),
    getTranslations(),
  ]);
  return (
    <>
      <PublicPageTitle site={site}>{t("publicSite.pages.events")}</PublicPageTitle>
      {events.items.length > 0 ? (
        <PublicEvents site={site} events={events.items} />
      ) : (
        <p>{t("publicSite.nothingYet")}</p>
      )}
      {events.nextCursor ? (
        <p>
          <a
            href={links("events", { cursor: events.nextCursor })}
            rel="nofollow"
            className="text-accent underline"
          >
            {t("publicSite.later")}
          </a>
        </p>
      ) : null}
    </>
  );
}
