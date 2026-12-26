// SPDX-License-Identifier: AGPL-3.0-only
// The club's pages for search engines (P3.11, ADR 0077, decision 22): the
// ones they may index and no others, so never a children's squad.
import { isIndexable, PublicGroupListSchema, PublicSiteSchema } from "@laganda/shared";

import { apiFetch } from "../../../../server/api.ts";
import { siteUrl } from "../../../../server/http.ts";
import { isSlug } from "../../../../server/public-pages.ts";
import { publicPath } from "../../../../server/public-path.ts";

export const dynamic = "force-dynamic";

const PAGES = [
  // The posts themselves are linked from here, and say themselves whether they may be indexed.
  ["news", "news"],
  ["events", "events"],
  ["documents", "documents"],
  ["contact", "contact"],
] as const;

export async function GET(
  request: Request,
  { params }: { params: Promise<{ slug: string }> },
): Promise<Response> {
  const { slug } = await params;
  const get = (path: string) =>
    apiFetch(`/api/v1/public/clubs/${slug}/${path}`, null, {
      forwardedFor: request.headers.get("x-forwarded-for"),
    });
  const res = isSlug(slug) ? await get("site") : null;
  if (!res?.ok) return new Response(null, { status: 404 });
  const site = PublicSiteSchema.parse(await res.json());
  if (!isIndexable({ kind: "home", siteIndexed: site.indexed })) {
    return new Response(null, { status: 404 });
  }
  const paths: string[] = [""];
  if (site.pages.includes("teams")) {
    const groups = await get("groups");
    if (groups.ok) {
      paths.push("teams");
      for (const g of PublicGroupListSchema.parse(await groups.json()).items) {
        paths.push(`teams/${g.slug}`);
      }
    }
  }
  for (const [page, path] of PAGES) if (site.pages.includes(page)) paths.push(path);
  // Slugs hold nothing that XML would need escaped.
  const urls = paths.map((p) => `<url><loc>${siteUrl(publicPath(slug, p))}</loc></url>`).join("");
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}</urlset>\n`,
    { headers: { "content-type": "application/xml; charset=utf-8", "cache-control": "no-cache" } },
  );
}
