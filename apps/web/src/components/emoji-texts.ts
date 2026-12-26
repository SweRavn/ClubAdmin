// SPDX-License-Identifier: AGPL-3.0-only
// The emoji panel's texts in the viewer's language. Apart from the button
// (emoji-field.tsx), so that a page with only the text editor does not load it.
import { getTranslations } from "next-intl/server";

import type { EmojiTexts } from "./emoji-picker.tsx";

export async function emojiTexts(locale?: "sv" | "en" | "nb"): Promise<EmojiTexts> {
  const t = locale
    ? await getTranslations({ locale, namespace: "chat.emoji" })
    : await getTranslations("chat.emoji");
  return {
    open: t("open"),
    search: t("search"),
    recent: t("recent"),
    none: t("none"),
    loading: t("loading"),
  };
}
