// SPDX-License-Identifier: AGPL-3.0-only
// A text field with the emoji button beside it (EmojiInsert), and the panel's
// texts in the viewer's language.
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { EmojiInsert } from "./emoji-insert.tsx";
import type { EmojiTexts } from "./emoji-picker.tsx";

export async function emojiTexts(): Promise<EmojiTexts> {
  const t = await getTranslations("chat.emoji");
  return {
    open: t("open"),
    search: t("search"),
    recent: t("recent"),
    none: t("none"),
    loading: t("loading"),
  };
}

export async function EmojiField({ field, children }: { field: string; children: ReactNode }) {
  const [texts, locale] = await Promise.all([emojiTexts(), getLocale()]);
  return (
    <div className="flex items-end gap-1">
      <div className="min-w-0 flex-1">{children}</div>
      <EmojiInsert field={field} texts={texts} locale={locale} />
    </div>
  );
}
