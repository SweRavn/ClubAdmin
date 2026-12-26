// SPDX-License-Identifier: AGPL-3.0-only
// The club's news with its teams' match reports and posts (P3.11 part B).
import { isIndexable, isUuid } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { PublicPostCards } from "../../../../components/public-posts.tsx";
import { lookOf, PublicPageTitle } from "../../../../components/public-site.tsx";
import {
  getPublicPosts,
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
    path: "news",
    title: t("publicSite.pages.news"),
    indexable: isIndexable({ kind: "news", siteIndexed: site.indexed }),
  });
}

export default async function PublicNewsPage({ params, searchParams }: Props) {
  const [{ slug }, { cursor }] = await Promise.all([params, searchParams]);
  const [site, posts, links, t] = await Promise.all([
    getPublicSite(slug),
    getPublicPosts(slug, typeof cursor === "string" && isUuid(cursor) ? cursor : null),
    publicLinks(slug),
    getTranslations(),
  ]);
  return (
    <>
      <PublicPageTitle site={site}>{t("publicSite.pages.news")}</PublicPageTitle>
      {posts.items.length > 0 ? (
        <PublicPostCards posts={posts.items} links={links} site={site} card={lookOf(site).card} />
      ) : (
        <p>{t("publicSite.nothingYet")}</p>
      )}
      {posts.nextCursor ? (
        <p>
          <a
            href={links("news", { cursor: posts.nextCursor })}
            rel="nofollow"
            className="text-accent underline"
          >
            {t("publicSite.older")}
          </a>
        </p>
      ) : null}
    </>
  );
}
