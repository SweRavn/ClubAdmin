// SPDX-License-Identifier: AGPL-3.0-only
// An invitation's text in the club's language with English below (once only
// when that is English), whatever the reader's own language: the page around
// it follows the reader (server/context.ts).
import { type Locale, localeOf } from "@laganda/i18n";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

type Translate = Awaited<ReturnType<typeof getTranslations<never>>>;

export async function InClubLanguage({
  clubLocale,
  children,
}: {
  /** The club's default locale; the reader's language when it has none. */
  clubLocale: string | null | undefined;
  children: (t: Translate, locale: Locale, first: boolean) => ReactNode;
}) {
  const own = localeOf(clubLocale) ?? (await getLocale());
  const locales: Locale[] = own === "en" ? ["en"] : [own, "en"];
  const parts = await Promise.all(
    locales.map(async (locale) => ({ locale, t: await getTranslations({ locale }) })),
  );
  return (
    <>
      {parts.map(({ locale, t }, index) => (
        <div
          key={locale}
          lang={locale}
          className={index === 0 ? "space-y-4" : "space-y-2 border-t border-border pt-4 text-sm"}
          data-testid={index === 0 ? "in-club-language" : "in-english"}
        >
          {children(t, locale, index === 0)}
        </div>
      ))}
    </>
  );
}

/** A button's text with English in small letters below, for someone not logged in. */
export async function WithEnglish({ text }: { text: (t: Translate) => string }) {
  const locale = await getLocale();
  const t = await getTranslations();
  if (locale === "en") return text(t);
  const english = await getTranslations({ locale: "en" });
  return (
    <>
      {text(t)}
      <span lang="en" className="block text-sm font-normal opacity-90">
        {text(english)}
      </span>
    </>
  );
}
