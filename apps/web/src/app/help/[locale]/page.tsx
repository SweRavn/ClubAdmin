// SPDX-License-Identifier: AGPL-3.0-only
// The help's start page (P3.14): the search and the guides, the reader's own
// first (worked out in the browser: this page is the same for everyone).
// An address without a language (/help/chat, as before P3.14) leads to the
// page in the reader's language.
import { helpAddress } from "@laganda/help";
import { notFound, redirect } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { HelpFrame } from "../../../components/help/frame.tsx";
import { HelpGuides } from "../../../components/help/guides.tsx";
import { helpMetadata } from "../../../components/help/metadata.ts";
import { HelpSearch } from "../../../components/help/search.tsx";
import { helpIndex, helpLocale, helpPage } from "../../../server/help.ts";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ locale: string }> };

export async function generateMetadata({ params }: Props) {
  const locale = helpLocale((await params).locale);
  if (!locale) return {};
  const t = await getTranslations();
  return helpMetadata(locale, null, t("help.title"), t("help.intro"));
}

export default async function HelpHomePage({ params }: Props) {
  const segment = (await params).locale;
  const locale = helpLocale(segment);
  if (!locale) {
    const reader = await getLocale();
    if (helpPage(reader, segment)) redirect(helpAddress(reader, segment));
    notFound();
  }
  const t = await getTranslations();
  const index = helpIndex(locale);
  const titles = Object.fromEntries(index.pages.map((p) => [p.id, p.title]));
  return (
    <HelpFrame locale={locale} page={null}>
      <div className="space-y-8" data-testid="help-home">
        <div className="space-y-2">
          <h1 className="text-3xl font-semibold">{t("help.title")}</h1>
          <p className="text-lg">{t("help.intro")}</p>
        </div>
        <HelpSearch
          locale={locale}
          texts={{
            label: t("help.search.label"),
            // One, none and several, so that no message formatting is sent along.
            none: t("help.search.count", { count: 0 }),
            one: t("help.search.count", { count: 1 }),
            other: t("help.search.count", { count: 2 }).replace("2", "#"),
            tryAnother: t("help.search.none"),
            askClub: t("help.search.askClub"),
            askAnyone: t("help.search.askAnyone"),
            failed: t("help.search.failed"),
          }}
        />
        <HelpGuides
          locale={locale}
          guides={index.guides}
          titles={titles}
          texts={{
            all: t("help.guidesTitle"),
            own: t("help.forYou"),
            others: t("help.moreGuides"),
          }}
        />
      </div>
    </HelpFrame>
  );
}
