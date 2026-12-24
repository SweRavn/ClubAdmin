// SPDX-License-Identifier: AGPL-3.0-only
// The frame around the help (P3.14): public, so nothing about the reader.
import { helpAddress, helpHome } from "@laganda/help";
import { type Locale, SUPPORTED_LOCALES } from "@laganda/i18n";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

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
          <a href={helpHome(locale)} className="inline-flex min-h-11 items-center font-semibold">
            {t("common.appName")} · {t("help.title")}
          </a>
          <a
            href="/"
            className="inline-flex min-h-11 items-center text-accent underline"
            data-testid="help-to-app"
          >
            {t("help.home")}
          </a>
          <nav aria-label={t("help.languages")} className="sm:ml-auto">
            <ul className="flex gap-4">
              {SUPPORTED_LOCALES.map((l) => (
                <li key={l}>
                  <a
                    href={page ? helpAddress(l, page) : helpHome(l)}
                    lang={l}
                    hrefLang={l}
                    aria-current={l === locale ? "true" : undefined}
                    className="inline-flex min-h-11 items-center text-accent underline aria-[current=true]:font-semibold aria-[current=true]:text-fg aria-[current=true]:no-underline"
                    data-testid={`help-language-${l}`}
                  >
                    {t(`locales.${l}`)}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        </div>
      </header>
      <main id="main" className="mx-auto w-full max-w-3xl flex-1 px-4 py-6">
        {children}
      </main>
    </>
  );
}
