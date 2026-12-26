// SPDX-License-Identifier: AGPL-3.0-only
// The hosting organisation at the bottom of every page (operators): its
// name, link and texts, and its logo. One page of its own; its data, its
// upload route (./logo) and its actions (server/hosting-actions.ts) move
// with it.
import {
  HOSTING_LIMITS,
  HOSTING_LOGO_CONTENT_TYPES,
  UI_LOCALES,
  type UiLocale,
} from "@laganda/shared";
import { quietButtonClass } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { HostingLogo } from "../../../../components/hosting-notice.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { RefreshWhile } from "../../../../components/refresh-while.tsx";
import { getOpsHosting, requireSession } from "../../../../server/data.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await getTranslations())("hostingOrganization.title") };
}

export default async function HostingPage({ searchParams }: Props) {
  const [query, t, all, hosting, session] = await Promise.all([
    searchParams,
    getTranslations("hostingOrganization"),
    getTranslations(),
    getOpsHosting(),
    requireSession(),
  ]);
  if (!hosting) forbidden();
  const language: Record<UiLocale, string> = {
    sv: all("locales.sv"),
    en: all("locales.en"),
    nb: all("locales.nb"),
  };
  // "uploading": started and never finished (the storage did not answer); nothing to wait for.
  const busy = hosting.upload?.status === "processing";
  return (
    <div className="max-w-2xl space-y-8" data-testid="ops-hosting">
      <div>
        <PageHeading helpTopic="ops.hosting">{t("title")}</PageHeading>
        <p className="mt-1 text-sm text-muted">{t("intro")}</p>
      </div>
      <FormError code={query.error} />
      {query.saved ? <Notice>{t("saved")}</Notice> : null}
      {query.removed ? <Notice>{t("removed")}</Notice> : null}

      <ActionForm action="ops-hosting-save" className="space-y-4" testId="hosting-form" guard>
        <label className="block space-y-1">
          <span className="block font-medium">{t("name")}</span>
          <input
            name="name"
            maxLength={HOSTING_LIMITS.name}
            defaultValue={hosting.name ?? ""}
            className={inputClass}
          />
        </label>
        <label className="block space-y-1">
          <span className="block font-medium">{t("url")}</span>
          <input
            name="url"
            type="url"
            pattern="https://.*"
            maxLength={HOSTING_LIMITS.url}
            defaultValue={hosting.url ?? ""}
            className={inputClass}
          />
          <span className="block text-xs text-muted">{t("urlHelp")}</span>
        </label>
        <fieldset className="space-y-3">
          <legend className="font-medium">{t("texts")}</legend>
          <p className="text-xs text-muted">{t("textsHelp", { max: HOSTING_LIMITS.text })}</p>
          {UI_LOCALES.map((locale) => (
            <label key={locale} className="block space-y-1">
              <span className="block text-sm">{language[locale]}</span>
              <textarea
                name={`text.${locale}`}
                rows={2}
                maxLength={HOSTING_LIMITS.text}
                defaultValue={hosting.texts[locale] ?? ""}
                lang={locale}
                className={inputClass}
              />
            </label>
          ))}
        </fieldset>
        <button type="submit" className={buttonClass} data-testid="hosting-save">
          {t("save")}
        </button>
      </ActionForm>

      <section aria-labelledby="logo" className="space-y-3">
        <h2 id="logo" className="text-lg font-semibold">
          {t("logo")}
        </h2>
        {hosting.logo ? (
          <HostingLogo logo={hosting.logo} alt={t("logoAlt")} />
        ) : busy ? null : (
          <p className="text-sm text-muted">{t("logoNone")}</p>
        )}
        {busy ? (
          <p role="status" className="text-sm" data-testid="hosting-logo-processing">
            {t("processing")}
            <RefreshWhile />
          </p>
        ) : null}
        {hosting.upload?.status === "failed" ? (
          <p className="text-sm text-protected">{t("failed")}</p>
        ) : null}
        <form
          method="post"
          action="/ops/hosting/logo"
          encType="multipart/form-data"
          className="space-y-2"
        >
          <input type="hidden" name="csrf" value={session.record.csrf} />
          <label className="block text-sm">
            {t("choose")}
            <input
              type="file"
              name="file"
              required
              accept={HOSTING_LOGO_CONTENT_TYPES.join(",")}
              className="mt-1 block text-sm"
              data-testid="hosting-logo-file"
            />
          </label>
          <p className="text-xs text-muted">
            {t("logoHelp", { mb: HOSTING_LIMITS.logoBytes / (1024 * 1024) })}
          </p>
          <button type="submit" className={secondaryButtonClass} data-testid="hosting-logo-upload">
            {t("upload")}
          </button>
        </form>
        {hosting.logo || busy ? (
          <ActionForm action="ops-hosting-logo-remove">
            <button type="submit" className={quietButtonClass}>
              {t("remove")}
            </button>
          </ActionForm>
        ) : null}
      </section>
    </div>
  );
}
