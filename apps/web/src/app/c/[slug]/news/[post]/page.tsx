// SPDX-License-Identifier: AGPL-3.0-only
// A match report, a post or news (P3.11 part B, ADR 0077): the text with the
// names of those who said yes, and the pictures where everybody has.
import { enumKey } from "@laganda/i18n";
import { isIndexable } from "@laganda/shared";
import { formatDateTime } from "@laganda/ui";
import { getLocale, getTranslations } from "next-intl/server";

import { Markdown } from "../../../../../components/markdown.tsx";
import { PublicPicture } from "../../../../../components/public-posts.tsx";
import { PublicPageTitle } from "../../../../../components/public-site.tsx";
import {
  getPublicPost,
  getPublicSite,
  publicLinks,
  publicMetadata,
} from "../../../../../server/public-pages.ts";

type Props = { params: Promise<{ slug: string; post: string }> };

export async function generateMetadata({ params }: Props) {
  const { slug, post: postSlug } = await params;
  const post = await getPublicPost(slug, postSlug);
  return publicMetadata(slug, {
    path: `news/${post.slug}`,
    title: post.title,
    // The API answers false for a children's team, or with a child in it (decision 22).
    indexable: isIndexable({ kind: "post", siteIndexed: post.indexed }),
  });
}

export default async function PublicPostPage({ params }: Props) {
  const { slug, post: postSlug } = await params;
  const [site, post, links, t, locale] = await Promise.all([
    getPublicSite(slug),
    getPublicPost(slug, postSlug),
    publicLinks(slug),
    getTranslations(),
    getLocale(),
  ]);
  const { match } = post;
  const [first, ...pictures] = post.pictures;
  const inText = "(min-width: 48rem) 44rem, 100vw";
  return (
    <article className="max-w-3xl space-y-5" data-testid="public-post-page">
      <div className="space-y-1">
        <PublicPageTitle site={site}>{post.title}</PublicPageTitle>
        <p className="text-muted">
          {post.group ? (
            <>
              <a href={links(`teams/${post.group.slug}`)} className="text-accent underline">
                {post.group.name}
              </a>
              {" · "}
            </>
          ) : null}
          {t(enumKey("publicSite.kinds", post.kind))}
          {" · "}
          <time dateTime={post.publishedAt}>
            {formatDateTime(post.publishedAt, {
              locale,
              timeZone: site.timeZone,
              dateStyle: "long",
            })}
          </time>
          {post.author ? ` · ${t("publicSite.by", { name: post.author })}` : ""}
        </p>
      </div>
      {match ? (
        <p className="border-y border-border py-3" data-testid="public-post-match">
          <span className="font-medium">{match.opponent ?? t("publicSite.match")}</span>
          {match.homeAway ? ` (${t(enumKey("homeAway", match.homeAway))})` : ""}
          {match.competition ? ` · ${match.competition}` : ""}
          {match.sets ? (
            <strong className="ml-3 text-2xl tabular-nums">
              {match.sets.own}–{match.sets.opponent}{" "}
              <span className="text-sm font-normal">{t("publicSite.sets")}</span>
            </strong>
          ) : match.score ? (
            <strong className="ml-3 text-2xl tabular-nums">
              {match.score.own}–{match.score.opponent}
            </strong>
          ) : null}
        </p>
      ) : null}
      {first ? <PublicPicture picture={first} links={links} sizes={inText} eager /> : null}
      <Markdown source={post.body} ugc />
      {pictures.map((p) => (
        <PublicPicture key={p.id} picture={p} links={links} sizes={inText} />
      ))}
      <p className="text-sm print:hidden">
        <a
          href={links("report", { post: post.slug })}
          rel="nofollow"
          className="text-accent underline"
          data-testid="public-post-report"
        >
          {t("publicSite.report.link")}
        </a>
      </p>
    </article>
  );
}
