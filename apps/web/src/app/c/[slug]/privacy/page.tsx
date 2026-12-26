// SPDX-License-Identifier: AGPL-3.0-only
// The club's published privacy policy, for those who are not members (P3.11).
import { isIndexable } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { PublicHeading, PublicPageTitle } from "../../../../components/public-site.tsx";
import {
  getPublicPolicy,
  getPublicSite,
  publicLinks,
  publicMetadata,
} from "../../../../server/public-pages.ts";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props) {
  const { slug } = await params;
  const [site, t] = await Promise.all([getPublicSite(slug), getTranslations()]);
  return publicMetadata(slug, {
    path: "privacy",
    title: t("publicSite.pages.privacy"),
    indexable: isIndexable({ kind: "privacy", siteIndexed: site.indexed }),
  });
}

export default async function PublicPrivacyPage({ params }: Props) {
  const { slug } = await params;
  const [site, policy, links, t] = await Promise.all([
    getPublicSite(slug),
    getPublicPolicy(slug),
    publicLinks(slug),
    getTranslations(),
  ]);
  return (
    <>
      <PublicPageTitle site={site}>{t("publicSite.pages.privacy")}</PublicPageTitle>
      <p className="max-w-prose">{t("publicSite.privacyIntro", { club: site.name })}</p>
      {policy ? (
        policy.sections.map((s) => (
          <section key={s.key} className="max-w-prose space-y-2">
            <PublicHeading site={site}>{s.title}</PublicHeading>
            <p className="whitespace-pre-line">{s.body}</p>
          </section>
        ))
      ) : (
        <p>{t("publicSite.noPolicy")}</p>
      )}
      <section className="max-w-prose space-y-2">
        <PublicHeading site={site}>{t("dataProtection.ask.title")}</PublicHeading>
        <p>{t("dataProtection.ask.short")}</p>
        <p>
          <a
            href={links("privacy/ask")}
            rel="nofollow"
            className="text-accent underline"
            data-testid="public-privacy-link"
          >
            {t("dataProtection.ask.open")}
          </a>
        </p>
      </section>
    </>
  );
}
