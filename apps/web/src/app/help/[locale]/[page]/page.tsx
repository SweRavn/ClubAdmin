// SPDX-License-Identifier: AGPL-3.0-only
// One help page (P3.14): public, the same for everyone.
import { helpHome } from "@laganda/help";
import { ProtectedBadge } from "@laganda/ui";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { HelpBlocks } from "../../../../components/help/blocks.tsx";
import { HelpFrame } from "../../../../components/help/frame.tsx";
import { helpMetadata } from "../../../../components/help/metadata.ts";
import { HelpPageDetails } from "../../../../components/help/page-details.tsx";
import { helpLocale, helpPage } from "../../../../server/help.ts";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ locale: string; page: string }> };

async function load({ params }: Props) {
  const { locale: segment, page: id } = await params;
  const locale = helpLocale(segment);
  const page = locale ? helpPage(locale, id) : null;
  return locale && page ? { locale, page } : null;
}

export async function generateMetadata(props: Props) {
  const found = await load(props);
  return found
    ? helpMetadata(found.locale, found.page.id, found.page.title, found.page.summary)
    : {};
}

/** The page about the crossed-out camera shows it. */
const PROTECTED_IDENTITY = "protected-identity";

export default async function HelpTextPage(props: Props) {
  const found = await load(props);
  if (!found) notFound();
  const { locale, page } = found;
  const t = await getTranslations();
  return (
    <HelpFrame locale={locale} page={page.id}>
      <article className="space-y-6" data-testid="help-page" data-help-page={page.id}>
        <header className="space-y-2">
          <p className="text-sm print:hidden">
            <a href={helpHome(locale)} className="text-accent underline">
              ← {t("help.back")}
            </a>
          </p>
          <h1 className="flex items-center gap-2 text-3xl font-semibold">
            {page.id === PROTECTED_IDENTITY ? (
              <ProtectedBadge label={t("protected.tooltip")} />
            ) : null}
            {page.title}
          </h1>
          <p className="text-lg text-muted">{page.summary}</p>
        </header>
        <HelpPageDetails page={page}>
          <HelpBlocks locale={locale} blocks={page.blocks} />
        </HelpPageDetails>
      </article>
    </HelpFrame>
  );
}
