// SPDX-License-Identifier: AGPL-3.0-only
// What clubs share with everyone (P3.13 part D), asked for as an anonymous
// visitor: nothing here reads a cookie or a session.
import { PublicTrainingItemListSchema, PublicTrainingItemSchema, type z } from "@laganda/shared";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";

import { apiFetch } from "./api.ts";
import { ApiResponseError } from "./data.ts";
import { siteUrl } from "./http.ts";
import { isSlug } from "./public-pages.ts";

async function read<S extends z.ZodType>(path: string, schema: S): Promise<z.infer<S>> {
  const res = await apiFetch(`/api/v1/public/training-items${path}`, null, {
    forwardedFor: (await headers()).get("x-forwarded-for"),
  });
  if (res.ok) return schema.parse(await res.json());
  if (res.status === 404 || res.status === 400) notFound();
  throw new ApiResponseError(res.status, res.headers.get("x-request-id"));
}

export const getPublicTrainingItems = cache((query: string) =>
  read(`?${query}`, PublicTrainingItemListSchema),
);
export const getPublicTrainingItem = cache((slug: string) =>
  isSlug(slug) ? read(`/${slug}`, PublicTrainingItemSchema) : notFound(),
);

/** For search engines and link previews: the title and the site's name, never a picture. */
export function publicTrainingMetadata(
  path: string,
  title: string,
  description?: string | null,
): Metadata {
  const url = siteUrl(path);
  const about = description ? { description: description.slice(0, 160) } : {};
  return {
    title,
    ...about,
    robots: { index: true, follow: true },
    alternates: { canonical: url },
    openGraph: { type: "website", title, url, ...about },
  };
}
