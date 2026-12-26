// SPDX-License-Identifier: AGPL-3.0-only
// Messages to the clubs (P3.26 part C): the fields of a draft, shared by the
// new and the saved one, and the names of languages.
import {
  PLATFORM_MESSAGE_BODY_MAX,
  PLATFORM_MESSAGE_KINDS,
  PLATFORM_MESSAGE_LOCALES,
  PLATFORM_MESSAGE_TITLE_MAX,
  type PlatformMessage,
  type PlatformMessageLocale,
  type PlatformMessageTexts,
} from "@laganda/shared";
import { getLocale, getTranslations } from "next-intl/server";

import { inputClass } from "./action-form.tsx";

export async function languageNames(): Promise<(locale: PlatformMessageLocale) => string> {
  const names = new Intl.DisplayNames([await getLocale()], { type: "language" });
  return (locale) => names.of(locale) ?? locale;
}

export async function MessageFields({
  message,
  texts,
}: {
  message?: Pick<PlatformMessage, "kind" | "audience" | "allClubs"> | undefined;
  texts: PlatformMessageTexts;
}) {
  const [t, language] = await Promise.all([getTranslations("ops.messages"), languageNames()]);
  return (
    <>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t("form.kind")}</legend>
        {PLATFORM_MESSAGE_KINDS.map((kind) => (
          <label key={kind} className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="kind"
              value={kind}
              required
              defaultChecked={(message?.kind ?? "operations") === kind}
              className="mt-1"
            />
            <span>
              {t(`kinds.${kind}`)}
              <span className="block text-xs text-muted">{t(`kindHelp.${kind}`)}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t("form.audience")}</legend>
        {(["managers", "members"] as const).map((audience) => (
          <label key={audience} className="flex items-start gap-2 text-sm">
            <input
              type="radio"
              name="audience"
              value={audience}
              defaultChecked={(message?.audience ?? "managers") === audience}
              className="mt-1"
            />
            <span>
              {t(`form.${audience}`)}
              {audience === "members" ? (
                <span className="block text-xs text-muted">{t("form.membersHelp")}</span>
              ) : null}
            </span>
          </label>
        ))}
      </fieldset>
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t("form.clubs")}</legend>
        {(["all", "chosen"] as const).map((clubs) => (
          <label key={clubs} className="flex items-center gap-2 text-sm">
            <input
              type="radio"
              name="clubs"
              value={clubs}
              defaultChecked={(message?.allClubs ?? true) === (clubs === "all")}
            />
            {t(`form.${clubs}`)}
          </label>
        ))}
      </fieldset>
      <p className="text-sm text-muted">{t("form.languageHelp")}</p>
      {PLATFORM_MESSAGE_LOCALES.map((locale) => (
        <fieldset key={locale} className="space-y-2" data-testid={`ops-message-${locale}`}>
          <legend className="text-sm font-medium">
            {t("form.text", { language: language(locale) })}
          </legend>
          <label className="block text-sm">
            {t("form.subject")}
            <input
              name={`title.${locale}`}
              lang={locale}
              maxLength={PLATFORM_MESSAGE_TITLE_MAX}
              defaultValue={texts[locale]?.title ?? ""}
              className={inputClass}
            />
          </label>
          <label className="block text-sm">
            {t("form.body")}
            <textarea
              name={`body.${locale}`}
              lang={locale}
              rows={8}
              maxLength={PLATFORM_MESSAGE_BODY_MAX}
              defaultValue={texts[locale]?.body ?? ""}
              className={inputClass}
            />
          </label>
        </fieldset>
      ))}
      <p className="text-xs text-muted">{t("form.bodyHelp")}</p>
    </>
  );
}
