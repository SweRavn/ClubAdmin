// SPDX-License-Identifier: AGPL-3.0-only
// A club's public home page (P3.11, ADR 0077).
import { isIndexable } from "@laganda/shared";

import { PublicHome } from "../../../components/public-site.tsx";
import { getPublicSite, publicLinks, publicMetadata } from "../../../server/public-pages.ts";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props) {
  const { slug } = await params;
  const site = await getPublicSite(slug);
  return publicMetadata(slug, {
    path: "",
    indexable: isIndexable({ kind: "home", siteIndexed: site.indexed }),
  });
}

export default async function PublicHomePage({ params }: Props) {
  const { slug } = await params;
  const [site, links] = await Promise.all([getPublicSite(slug), publicLinks(slug)]);
  return <PublicHome site={site} links={links} />;
}
