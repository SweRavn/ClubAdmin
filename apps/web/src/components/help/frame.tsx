// SPDX-License-Identifier: AGPL-3.0-only
// The frame around the help (P3.14): public, so nothing about the reader.
import { helpAddress, helpHome } from "@laganda/help";
import { type Locale, SUPPORTED_LOCALES } from "@laganda/i18n";
import { BrandMark } from "@laganda/ui";
import { Choices, TextLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { AskSupport } from "./ask-support.tsx";

export async function HelpFrame({
  locale,
  page,
  children,
}: {
  locale: Locale;
  /** The same page in the other languages; null: the start page. */
  page: string | null;
  children: ReactNode;
}) {
  const t = await getTranslations();
  return (
    <>
      <header className="border-b border-border bg-surface print:hidden">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center gap-x-6 gap-y-1 px-4 py-1">
          <a
            href={helpHome(locale)}
            className="inline-flex min-h-11 items-center gap-2 font-semibold"
          >
            <BrandMark />
            <span>
              <span className="text-lg font-extrabold">{t("common.appName")}</span> ·{" "}
              {t("help.title")}
            </span>
          </a>
          <TextLink
            href="/"
            className="inline-flex min-h-11 items-center"
            data-testid="help-to-app"
          >
            {t("help.home")}
          </TextLink>
          <Choices aria-label={t("help.languages")} className="sm:ml-auto">
            {SUPPORTED_LOCALES.map((l) => (
              <a
                key={l}
                href={page ? helpAddress(l, page) : helpHome(l)}
                lang={l}
                hrefLang={l}
                aria-current={l === locale ? "true" : undefined}
                data-testid={`help-language-${l}`}
              >
                {t(`locales.${l}`)}
              </a>
            ))}
          </Choices>
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-3xl flex-1 px-4 py-6">
        {children}
        <AskSupport
          texts={{
            title: t("help.support.title"),
            body: t("help.support.body"),
            write: t("help.support.write"),
            writeFor: t("help.support.writeFor", { club: "#" }),
          }}
        />
      </main>
    </>
  );
}
