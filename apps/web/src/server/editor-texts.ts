// SPDX-License-Identifier: AGPL-3.0-only
// The text editor's words (P3.28, ADR 0088). They are fetched with the editor
// (app/editor-texts/[locale]) and not sent with every page that has a field.
import { PICTURE_MAX_BYTES } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import type { EditorTexts } from "../components/editor/types.ts";
import type { EmojiTexts } from "../components/emoji-picker.tsx";
import { emojiTexts } from "../components/emoji-texts.ts";

/** What can be wrong with an upload: the texts of the forms' errors. */
const UPLOAD_ERRORS = [
  "picture_type_not_allowed",
  "picture_too_large",
  "picture_upload_limit",
  "picture_upload_failed",
  "pictures_storage_unavailable",
] as const;

interface Words {
  texts: EditorTexts;
  emoji: EmojiTexts;
}
/** The same for everyone while the server runs: only the first request asks for the session's language. */
const made = new Map<string, Words>();

export async function editorTexts(locale: "sv" | "en" | "nb"): Promise<Words> {
  const before = made.get(locale);
  if (before) return before;
  const [t, errors, emoji] = await Promise.all([
    getTranslations({ locale, namespace: "editor" }),
    getTranslations({ locale, namespace: "joinErrors" }),
    emojiTexts(locale),
  ]);
  const texts: EditorTexts = {
    toolbar: t("toolbar", { field: "{field}" }),
    heading: t("heading"),
    subheading: t("subheading"),
    strong: t("strong"),
    strongSign: t("strongSign"),
    em: t("em"),
    emSign: t("emSign"),
    bullets: t("bullets"),
    numbers: t("numbers"),
    undo: t("undo"),
    redo: t("redo"),
    link: t("link"),
    linkAddress: t("linkAddress"),
    linkText: t("linkText"),
    linkWrong: t("linkWrong"),
    linkRemove: t("linkRemove"),
    picture: t("picture"),
    pictureChoose: t("pictureChoose"),
    pictureHelp: t("pictureHelp", { mb: PICTURE_MAX_BYTES / (1024 * 1024) }),
    pictureKnown: t("pictureKnown"),
    pictureNumber: t("pictureNumber", { number: "{number}" }),
    pictureNone: t("pictureNone"),
    pictureRemove: t("pictureRemove"),
    pictureErrors: {
      ...Object.fromEntries(UPLOAD_ERRORS.map((code) => [code, errors(code)])),
      pictures_full: t("picturesFull", { max: "{max}" }),
    },
    alt: t("alt"),
    altMissing: t("altMissing"),
    insert: t("insert"),
    uploading: t("uploading"),
    done: t("done"),
    cancel: t("cancel"),
    tooLong: t("tooLong", { max: "{max}" }),
  };
  made.set(locale, { texts, emoji });
  return { texts, emoji };
}
