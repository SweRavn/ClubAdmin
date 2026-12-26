// SPDX-License-Identifier: AGPL-3.0-only
// The web app's addresses, beside the API's (also on the test server).

import type { Locale } from "@laganda/i18n";

import { appConfig } from "./config.ts";

export const webUrl = (path: string) => `${appConfig.apiUrl.replace("://api.", "://")}${path}`;

/** The help pages that screens open; the texts are on the web only (P3.34). */
export type HelpPage = "answer-activity" | "take-attendance" | "chat" | "plan-activity";

/** A page of the help, or its start. */
export const helpUrl = (locale: Locale, page?: HelpPage) =>
  webUrl(`/help/${locale}${page ? `/${page}` : ""}`);
