// SPDX-License-Identifier: AGPL-3.0-only
// The manifesto (MANIFESTO.sv.md and its translations, built by
// packages/help) with the name this installation gives the product, and its
// links to the source of the running version.
import built from "@laganda/help/manifesto" with { type: "json" };
import type { Locale } from "@laganda/i18n";
import { PRODUCT_NAME } from "@laganda/shared";

import { webProductName } from "./config.ts";

export const manifesto = (locale: Locale, sourceUrl: string): string =>
  built[locale]
    .replaceAll(PRODUCT_NAME, webProductName())
    .replaceAll("](repo:", `](${sourceUrl.replace(/\/+$/, "")}/`);
