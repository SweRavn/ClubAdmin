// SPDX-License-Identifier: AGPL-3.0-only
// Data of the clubs' public pages (P3.11, ADR 0077). Nothing here reads a
// cookie or a session: the API is asked as an anonymous visitor, with the
// browser's address for its rate limit only.

import { DEFAULT_LOCALE, type Locale, localeOf, negotiateLocale } from "@laganda/i18n";
import type { z } from "@laganda/shared";
import {
  PublicContactListSchema,
  PublicDocumentListSchema,
  PublicEventListSchema,
  PublicGroupListSchema,
  PublicGroupSchema,
  PublicPostListSchema,
  PublicPostSchema,
  PublicPrivacyFormSchema,
  PublicPrivacyPolicySchema,
  PublicSiteSchema,
  PublicSquadSchema,
  UI_LOCALES,
} from "@laganda/shared";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";

import { apiFetch } from "./api.ts";
import { ApiResponseError, currentPath } from "./data.ts";
import { siteUrl } from "./http.ts";
import {
  isPublicPagePath,
  isPublicTrainingPath,
  PUBLIC_PAGE_HEADER,
  publicPath,
} from "./public-path.ts";

export const isPublicPage = cache(
  async (): Promise<boolean> => (await headers()).get(PUBLIC_PAGE_HEADER) === "1",
);

const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const isSlug = (value: string): boolean => value.length <= 100 && SLUG.test(value);

/** The answer as everyone gets it; null when there is nothing (the page is off, or unknown). */
async function read<S extends z.ZodType>(
  slug: string,
  path: string,
  schema: S,
): Promise<z.infer<S> | null> {
  if (!isSlug(slug)) return null;
  const res = await apiFetch(`/api/v1/public/clubs/${slug}/${path}`, null, {
    forwardedFor: (await headers()).get("x-forwarded-for"),
  });
  if (res.ok) return schema.parse(await res.json());
  if (res.status === 404 || res.status === 400) return null;
  throw new ApiResponseError(res.status, res.headers.get("x-request-id"));
}
async function found<S extends z.ZodType>(
  slug: string,
  path: string,
  schema: S,
): Promise<z.infer<S>> {
  return (await read(slug, path, schema)) ?? notFound();
}

const findSite = cache((slug: string) => read(slug, "site", PublicSiteSchema));
export const getPublicSite = cache(async (slug: string) => (await findSite(slug)) ?? notFound());
export const getPublicGroups = cache((slug: string) =>
  found(slug, "groups", PublicGroupListSchema),
);
export const getPublicGroup = cache((slug: string, group: string) =>
  isSlug(group) ? found(slug, `groups/${group}`, PublicGroupSchema) : notFound(),
);
export const getPublicSquad = cache((slug: string, group: string) =>
  isSlug(group) ? found(slug, `groups/${group}/squad`, PublicSquadSchema) : notFound(),
);
export const getPublicEvents = cache((slug: string, cursor: string | null) =>
  found(slug, `events${cursor ? `?cursor=${cursor}` : ""}`, PublicEventListSchema),
);
export const getPublicPosts = cache((slug: string, cursor: string | null) =>
  found(slug, `posts${cursor ? `?cursor=${cursor}` : ""}`, PublicPostListSchema),
);
export const getPublicPost = cache((slug: string, post: string) =>
  isSlug(post) ? found(slug, `posts/${post}`, PublicPostSchema) : notFound(),
);
/** The post a report is about; null when it is not shown (any more). */
export const findPublicPost = cache((slug: string, post: string) =>
  isSlug(post) ? read(slug, `posts/${post}`, PublicPostSchema) : Promise.resolve(null),
);
export const getPublicContacts = cache((slug: string) =>
  found(slug, "contacts", PublicContactListSchema),
);
export const getPublicDocuments = cache((slug: string) =>
  found(slug, "documents", PublicDocumentListSchema),
);
/** Null: the club has not published a privacy policy. */
/** The form for questions about personal data (P3.31). */
export const getPublicPrivacyForm = cache((slug: string) =>
  found(slug, "privacy", PublicPrivacyFormSchema),
);
export const getPublicPolicy = cache((slug: string) =>
  read(slug, "privacy-policy", PublicPrivacyPolicySchema),
);

const chosenLocale = (path: string): Locale | null => {
  const lang = new URL(path, "https://internal.invalid").searchParams.get("lang");
  return (UI_LOCALES as readonly string[]).includes(lang ?? "") ? (lang as Locale) : null;
};

/** The language and time zone of the page: `?lang=`, else the club's; the time zone is the club's. */
export const publicLocale = cache(async (): Promise<[Locale, string]> => {
  const path = await currentPath();
  // Shared training content belongs to no club here: the browser's language.
  if (isPublicTrainingPath(new URL(path, "https://internal.invalid").pathname))
    return [negotiateLocale((await headers()).get("accept-language") ?? undefined), "UTC"];
  const slug = /^\/c\/([^/?]+)/.exec(path)?.[1] ?? "";
  // A failure here is the page's to show, not the language's.
  const site = isPublicPagePath(path) ? await findSite(slug).catch(() => null) : null;
  return [chosenLocale(path) ?? localeOf(site?.locale) ?? DEFAULT_LOCALE, site?.timeZone ?? "UTC"];
});

/** Links within the club's pages; they keep the language the visitor asked for. */
export const publicLinks = cache(async (slug: string) => {
  const lang = chosenLocale(await currentPath());
  return (page = "", query: Record<string, string> = {}): string => {
    const params = new URLSearchParams({ ...query, ...(lang ? { lang } : {}) }).toString();
    return `${publicPath(slug, page)}${params ? `?${params}` : ""}`;
  };
});

/**
 * A page's title, robots rule and link preview. The preview has the club's
 * name and logo only; what a page is about is added only where search engines
 * may read it too (ADR 0077, decision 22).
 */
export async function publicMetadata(
  slug: string,
  page: { path: string; title?: string | undefined; indexable: boolean },
): Promise<Metadata> {
  const site = await getPublicSite(slug);
  const preview = page.indexable && page.title ? `${page.title} · ${site.name}` : site.name;
  const url = siteUrl(publicPath(slug, page.path));
  return {
    title: page.title ? { absolute: `${page.title} · ${site.name}` } : { absolute: site.name },
    robots: page.indexable
      ? { index: true, follow: true }
      : { index: false, noarchive: true, noimageindex: true },
    alternates: { canonical: url },
    openGraph: {
      type: "website",
      siteName: site.name,
      title: preview,
      url,
      ...(site.logo
        ? { images: [{ url: siteUrl(publicPath(slug, `media/${site.logo.id}/512`)) }] }
        : {}),
    },
  };
}
