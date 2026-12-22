// SPDX-License-Identifier: AGPL-3.0-only
// Typed message keys and locales for use-intl (a typo in a key fails the type check).

import type { Locale, Messages } from "@laganda/i18n";
import type { useTranslations } from "use-intl";

/** `useTranslations()` without a namespace, for functions outside components. */
export type AppTranslator = ReturnType<typeof useTranslations<never>>;

declare module "use-intl" {
  interface AppConfig {
    Locale: Locale;
    Messages: Messages;
  }
}
