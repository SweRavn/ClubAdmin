// SPDX-License-Identifier: AGPL-3.0-only
// A team's public page (P3.11, ADR 0077): what the club allows and the team shows.
import { isIndexable } from "@laganda/shared";

import {
  groupFacts,
  PublicGroupParts,
  PublicPageTitle,
} from "../../../../../components/public-site.tsx";
import {
  getPublicGroup,
  getPublicSite,
  publicLinks,
  publicMetadata,
} from "../../../../../server/public-pages.ts";

type Props = { params: Promise<{ slug: string; group: string }> };

export async function generateMetadata({ params }: Props) {
  const { slug, group: groupSlug } = await params;
  const group = await getPublicGroup(slug, groupSlug);
  return publicMetadata(slug, {
    path: `teams/${group.slug}`,
    title: group.name,
    indexable: isIndexable({ kind: "team", siteIndexed: group.indexed }),
  });
}

export default async function PublicTeamPage({ params }: Props) {
  const { slug, group: groupSlug } = await params;
  const [site, group, links] = await Promise.all([
    getPublicSite(slug),
    getPublicGroup(slug, groupSlug),
    publicLinks(slug),
  ]);
  return (
    <>
      <div className="space-y-1">
        <PublicPageTitle site={site}>{group.name}</PublicPageTitle>
        <p className="text-muted">
          {[group.section, await groupFacts(group)].filter(Boolean).join(" · ")}
        </p>
      </div>
      <PublicGroupParts site={site} group={group} links={links} />
    </>
  );
}
