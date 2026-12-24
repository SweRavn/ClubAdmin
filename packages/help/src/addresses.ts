// SPDX-License-Identifier: AGPL-3.0-only
// Where the help is, relative to the web's address (P3.14).

import type { Locale } from "@laganda/i18n";

/** The help's start page. */
export const helpHome = (locale: Locale): string => `/help/${locale}`;

/** A page, or one of its sections. */
export const helpAddress = (locale: Locale, page: string, section?: string | null): string =>
  `/help/${locale}/${page}${section ? `#${section}` : ""}`;

/** The same page as JSON, for the app. */
export const helpPageJson = (locale: Locale, page: string): string =>
  `/help/${locale}/${page}.json`;

/** Titles, summaries, sections and keywords of every page, and the guides. */
export const helpIndexJson = (locale: Locale): string => `/help/${locale}/index.json`;

/** A screenshot, by its ID. */
export const helpPicture = (locale: Locale, id: string): string =>
  `/help/${locale}/pictures/${id}.webp`;
