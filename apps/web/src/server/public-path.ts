// SPDX-License-Identifier: AGPL-3.0-only
// The addresses of the clubs' public pages (P3.11, ADR 0077), without
// anything the proxy should not load.

/** Set by the proxy only: the page is a club's public page. */
export const PUBLIC_PAGE_HEADER = "x-laganda-public-page";

export const isPublicPagePath = (pathname: string): boolean =>
  pathname === "/c" || pathname.startsWith("/c/");

/** Where a club's page is on this site. The one place that knows (P3.11b gives clubs more). */
export const publicPath = (slug: string, page = ""): string =>
  `/c/${encodeURIComponent(slug)}${page ? `/${page}` : ""}`;
