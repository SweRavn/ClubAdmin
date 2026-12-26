// SPDX-License-Identifier: AGPL-3.0-only
// The formatted texts of a form (P3.28, ADR 0088): put around its fields,
// each a TextEditor.
import { PICTURE_CONTENT_TYPES, PICTURE_MAX_BYTES } from "@laganda/shared";
import { getLocale, getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { EditorProvider } from "./text-editor.tsx";

export async function EditorTexts({
  pictures,
  children,
}: {
  /** The texts can have pictures: where they are uploaded, those there are, and how many fit. */
  pictures?: {
    upload: string;
    max: number;
    /** A rule of its own for them, after the general help. */
    rule?: string;
    known: readonly { id: string; alt: string | null; src: string | null }[];
  };
  children: ReactNode;
}) {
  const [t, locale] = await Promise.all([getTranslations("editor"), getLocale()]);
  return (
    <EditorProvider
      locale={locale}
      headings={[t("heading"), t("subheading")]}
      hint={t("hint")}
      pictures={
        pictures
          ? {
              upload: pictures.upload,
              types: PICTURE_CONTENT_TYPES,
              maxBytes: PICTURE_MAX_BYTES,
              max: pictures.max,
              rule: pictures.rule ?? "",
              pictures: pictures.known.map((p) => ({ ...p, alt: p.alt ?? "" })),
            }
          : null
      }
    >
      {children}
      <p className="without-script text-xs text-muted">{t("hint")}</p>
    </EditorProvider>
  );
}
