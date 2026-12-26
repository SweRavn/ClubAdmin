// SPDX-License-Identifier: AGPL-3.0-only
// next-intl's request configuration: locale and time zone from the chain in
// src/server/context.ts, messages from packages/i18n (Norwegian with English
// fallback for missing keys).

import { localeOf, setProductName, withFallback } from "@laganda/i18n";
import { getRequestConfig } from "next-intl/server";

import { webProductName } from "../server/config.ts";
import { resolveLocale, resolveTimeZone } from "../server/context.ts";
import { isPublicPage, publicLocale } from "../server/public-pages.ts";

export default getRequestConfig(async ({ locale: asked }) => {
  setProductName(webProductName());
  // A club's public page (P3.11): the club's language and time zone, not the visitor's session.
  const [own, timeZone] = (await isPublicPage())
    ? await publicLocale()
    : await Promise.all([resolveLocale(), resolveTimeZone()]);
  // getTranslations({ locale }): a text in another language than the page's.
  const locale = localeOf(asked) ?? own;
  return { locale, timeZone, messages: withFallback(locale), now: new Date() };
});
