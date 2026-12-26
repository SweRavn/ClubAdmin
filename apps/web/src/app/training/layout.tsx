// SPDX-License-Identifier: AGPL-3.0-only
// The frame of what clubs share with everyone (P3.13 part D, ADR 0078). As
// for the clubs' public pages, the visitor's cookies never reach here
// (src/proxy.ts), and none is set.
import { LinkButton, TextLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

export const dynamic = "force-dynamic";

export default async function PublicTrainingLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations();
  return (
    <div className="flex flex-1 flex-col" data-testid="public-training">
      <header className="border-b border-border print:hidden">
        <div className="mx-auto flex w-full max-w-4xl flex-wrap items-center gap-x-5 gap-y-2 px-4 py-3">
          <a href="/training" className="font-semibold">
            {t("training.public.title")}
          </a>
          <LinkButton href="/login" rel="nofollow" className="ml-auto">
            {t("training.public.login")}
          </LinkButton>
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-4xl flex-1 px-4 py-8">
        {children}
      </main>
      <footer className="border-t border-border bg-surface print:hidden">
        <div className="mx-auto flex w-full max-w-4xl flex-wrap gap-x-5 gap-y-2 px-4 py-4 text-sm">
          <span className="text-muted">{t("training.public.about")}</span>
          <TextLink href="/privacy">{t("footer.privacy")}</TextLink>
          <TextLink href="/api/v1/meta/source" rel="nofollow noopener">
            {t("footer.source")}
          </TextLink>
        </div>
      </footer>
    </div>
  );
}
