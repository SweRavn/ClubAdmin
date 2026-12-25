// SPDX-License-Identifier: AGPL-3.0-only
// Match reports, posts and news on a club's public page (P3.11 part B,
// ADR 0077): their pictures from this site, in the size the screen needs.
// Server components without a script of ours, as the rest of the page.

import { enumKey } from "@laganda/i18n";
import {
  PUBLIC_POST_PICTURE_SIZES,
  type PublicPicture as Picture,
  type PublicPostSummary,
  type PublicSite,
} from "@laganda/shared";
import { formatDateTime } from "@laganda/ui";
import { getLocale, getTranslations } from "next-intl/server";

import type { PublicLinks } from "../server/public-path.ts";

/** How wide a stored size of a picture is: the size is its longest side. */
export const widthAt = (picture: Pick<Picture, "width" | "height">, size: number): number =>
  Math.min(
    picture.width,
    Math.round((picture.width * size) / Math.max(picture.width, picture.height)),
  );

export function PublicPicture({
  picture,
  links,
  sizes,
  eager = false,
  className = "",
}: {
  picture: Picture;
  links: PublicLinks;
  /** How wide it is on the page (the `sizes` of an image). */
  sizes: string;
  /** The first picture of a page, which is seen at once. */
  eager?: boolean;
  className?: string;
}) {
  // The version makes a picture with a face hidden since then a new address.
  const url = (size: number) =>
    links(`media/${picture.id}/${size}`, { v: String(picture.version) });
  return (
    <img
      src={url(PUBLIC_POST_PICTURE_SIZES[0])}
      srcSet={PUBLIC_POST_PICTURE_SIZES.map((s) => `${url(s)} ${widthAt(picture, s)}w`).join(", ")}
      sizes={sizes}
      alt={picture.alt}
      width={picture.width}
      height={picture.height}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      className={`h-auto max-w-full ${className}`}
      data-testid="public-picture"
    />
  );
}

export async function PublicPostCards({
  posts,
  links,
  site,
  card,
}: {
  posts: readonly PublicPostSummary[];
  links: PublicLinks;
  site: Pick<PublicSite, "timeZone">;
  /** The theme's card. */
  card: string;
}) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  return (
    <ul className="grid gap-4 sm:grid-cols-2">
      {posts.map((post) => (
        <li key={post.id} className={`space-y-2 ${card}`} data-testid="public-post">
          {post.picture ? (
            <PublicPicture
              picture={post.picture}
              links={links}
              sizes="(min-width: 40rem) 30rem, 100vw"
              className="aspect-video w-full object-cover"
            />
          ) : null}
          <h3 className="text-lg font-semibold break-words">
            <a href={links(`news/${post.slug}`)} className="text-accent underline">
              {post.title}
            </a>
          </h3>
          <p className="text-sm text-muted">
            {[
              t(enumKey("publicSite.kinds", post.kind)),
              post.group?.name,
              formatDateTime(post.publishedAt, {
                locale,
                timeZone: site.timeZone,
                dateStyle: "medium",
              }),
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </li>
      ))}
    </ul>
  );
}
