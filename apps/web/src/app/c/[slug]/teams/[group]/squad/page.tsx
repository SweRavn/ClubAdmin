// SPDX-License-Identifier: AGPL-3.0-only
// A team's squad (P3.11, ADR 0077, decisions 3 to 7): those who said yes,
// and no word about anyone else.
import { isIndexable } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { lookOf, PublicPageTitle } from "../../../../../../components/public-site.tsx";
import {
  getPublicSite,
  getPublicSquad,
  publicLinks,
  publicMetadata,
} from "../../../../../../server/public-pages.ts";

type Props = { params: Promise<{ slug: string; group: string }> };

export async function generateMetadata({ params }: Props) {
  const { slug, group } = await params;
  const [squad, t] = await Promise.all([getPublicSquad(slug, group), getTranslations()]);
  return publicMetadata(slug, {
    path: `teams/${squad.group.slug}/squad`,
    title: t("publicSite.squadOf", { team: squad.group.name }),
    // The API answers false for a children's group (decision 22).
    indexable: isIndexable({ kind: "squad", siteIndexed: squad.indexed }),
  });
}

export default async function PublicSquadPage({ params }: Props) {
  const { slug, group } = await params;
  const [site, squad, links, t] = await Promise.all([
    getPublicSite(slug),
    getPublicSquad(slug, group),
    publicLinks(slug),
    getTranslations(),
  ]);
  return (
    <>
      <p>
        <a href={links(`teams/${squad.group.slug}`)} className="text-accent underline">
          {squad.group.name}
        </a>
      </p>
      <PublicPageTitle site={site}>
        {t("publicSite.squadOf", { team: squad.group.name })}
      </PublicPageTitle>
      {squad.players.length > 0 ? (
        <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" data-testid="public-squad">
          {squad.players.map((p, i) => (
            <li key={i} className={`flex items-baseline gap-3 ${lookOf(site).card}`}>
              {p.jerseyNumber !== null ? (
                <span className="min-w-8 text-xl font-bold text-accent tabular-nums">
                  {p.jerseyNumber}
                </span>
              ) : null}
              <span className="min-w-0 break-words">{p.name}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p>{t("publicSite.nothingYet")}</p>
      )}
    </>
  );
}
