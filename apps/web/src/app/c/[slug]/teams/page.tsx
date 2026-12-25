// SPDX-License-Identifier: AGPL-3.0-only
// The club's teams and groups (P3.11), under their sections.
import { isIndexable } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { PublicGroupCards, PublicPageTitle } from "../../../../components/public-site.tsx";
import {
  getPublicGroups,
  getPublicSite,
  publicLinks,
  publicMetadata,
} from "../../../../server/public-pages.ts";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props) {
  const { slug } = await params;
  const [site, t] = await Promise.all([getPublicSite(slug), getTranslations()]);
  return publicMetadata(slug, {
    path: "teams",
    title: t("publicSite.pages.teams"),
    indexable: isIndexable({ kind: "teams", siteIndexed: site.indexed }),
  });
}

export default async function PublicTeamsPage({ params }: Props) {
  const { slug } = await params;
  const [site, groups, links, t] = await Promise.all([
    getPublicSite(slug),
    getPublicGroups(slug),
    publicLinks(slug),
    getTranslations(),
  ]);
  return (
    <>
      <PublicPageTitle site={site}>{t("publicSite.pages.teams")}</PublicPageTitle>
      {groups.items.length > 0 ? (
        <PublicGroupCards site={site} groups={groups.items} links={links} places />
      ) : (
        <p>{t("publicSite.nothingYet")}</p>
      )}
    </>
  );
}
