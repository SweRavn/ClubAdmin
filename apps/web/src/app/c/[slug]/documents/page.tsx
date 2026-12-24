// SPDX-License-Identifier: AGPL-3.0-only
// The club's documents whose audience is everyone (P2.2, P3.11).
import { isIndexable } from "@laganda/shared";
import { formatDateTime } from "@laganda/ui";
import { getLocale, getTranslations } from "next-intl/server";

import { PublicPageTitle } from "../../../../components/public-site.tsx";
import {
  getPublicDocuments,
  getPublicSite,
  publicLinks,
  publicMetadata,
} from "../../../../server/public-pages.ts";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props) {
  const { slug } = await params;
  const [site, t] = await Promise.all([getPublicSite(slug), getTranslations()]);
  return publicMetadata(slug, {
    path: "documents",
    title: t("publicSite.pages.documents"),
    indexable: isIndexable({ kind: "documents", siteIndexed: site.indexed }),
  });
}

export default async function PublicDocumentsPage({ params }: Props) {
  const { slug } = await params;
  const site = await getPublicSite(slug);
  // The club shows its documents here only when it chose to.
  const [documents, links, t, locale] = await Promise.all([
    site.pages.includes("documents") ? getPublicDocuments(slug) : null,
    publicLinks(slug),
    getTranslations(),
    getLocale(),
  ]);
  return (
    <>
      <PublicPageTitle site={site}>{t("publicSite.pages.documents")}</PublicPageTitle>
      {documents?.items.length ? (
        <ul className="divide-y divide-border" data-testid="public-documents">
          {documents.items.map((d) => (
            <li key={d.id} className="py-2">
              <a
                href={links(`documents/${d.id}`)}
                className="break-words text-accent underline"
                rel="nofollow"
              >
                {d.name}
              </a>
              {d.publishedAt ? (
                <span className="text-sm text-muted">
                  {" · "}
                  {formatDateTime(d.publishedAt, {
                    locale,
                    timeZone: site.timeZone,
                    dateStyle: "medium",
                  })}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p>{t("publicSite.nothingYet")}</p>
      )}
    </>
  );
}
