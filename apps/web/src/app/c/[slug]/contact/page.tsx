// SPDX-License-Identifier: AGPL-3.0-only
// Whom to contact (P3.11, ADR 0077, decision 6).
import { isIndexable } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { PublicContacts, PublicPageTitle } from "../../../../components/public-site.tsx";
import {
  getPublicContacts,
  getPublicSite,
  publicMetadata,
} from "../../../../server/public-pages.ts";

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props) {
  const { slug } = await params;
  const [site, t] = await Promise.all([getPublicSite(slug), getTranslations()]);
  return publicMetadata(slug, {
    path: "contact",
    title: t("publicSite.pages.contact"),
    indexable: isIndexable({ kind: "contact", siteIndexed: site.indexed }),
  });
}

export default async function PublicContactPage({ params }: Props) {
  const { slug } = await params;
  const [site, contacts, t] = await Promise.all([
    getPublicSite(slug),
    getPublicContacts(slug),
    getTranslations(),
  ]);
  return (
    <>
      <PublicPageTitle site={site}>{t("publicSite.pages.contact")}</PublicPageTitle>
      {contacts.items.length > 0 ? (
        <PublicContacts site={site} contacts={contacts.items} scope="club" />
      ) : (
        <p>{t("publicSite.nothingYet")}</p>
      )}
    </>
  );
}
