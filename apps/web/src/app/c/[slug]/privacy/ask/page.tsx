// SPDX-License-Identifier: AGPL-3.0-only
// Questions about personal data from somebody without an account (P3.31 part
// A, ADR 0091): a plain form without a script. It says the same whoever has
// the address, and nothing is sent to it before the club answers.
import { PRIVACY_CASE_KINDS, PRIVACY_CASE_TEXT_MAX } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { PublicPageTitle } from "../../../../../components/public-site.tsx";
import {
  getPublicPrivacyForm,
  getPublicSite,
  publicLinks,
  publicMetadata,
} from "../../../../../server/public-pages.ts";

type Props = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const FAILURES = {
  many: "dataProtection.public.tooMany",
  failed: "dataProtection.public.failed",
  invalid: "dataProtection.public.invalid",
} as const;
const isFailure = (value: unknown): value is keyof typeof FAILURES =>
  typeof value === "string" && Object.hasOwn(FAILURES, value);

export async function generateMetadata({ params }: Props) {
  const { slug } = await params;
  const t = await getTranslations();
  return publicMetadata(slug, {
    path: "privacy/ask",
    title: t("dataProtection.ask.title"),
    indexable: false,
  });
}

export default async function PublicPrivacyQuestionPage({ params, searchParams }: Props) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const [site, form, links, t] = await Promise.all([
    getPublicSite(slug),
    getPublicPrivacyForm(slug),
    publicLinks(slug),
    getTranslations(),
  ]);
  const reference =
    typeof query.reference === "string" && /^[0-9A-F]{8}$/.test(query.reference)
      ? query.reference
      : null;
  const field =
    "mt-1 block w-full rounded-md border border-border bg-bg px-3 py-2 focus-visible:outline-2";
  return (
    <div className="max-w-2xl space-y-5">
      <PublicPageTitle site={site}>{t("dataProtection.ask.title")}</PublicPageTitle>
      {reference ? (
        <p
          role="status"
          className="rounded-md bg-notice px-3 py-2 text-notice-fg"
          data-testid="public-privacy-sent"
        >
          {t("dataProtection.public.sent", { reference, months: form.authority.answerMonths })}
        </p>
      ) : null}
      {isFailure(query.answer) ? (
        <p role="alert" className="rounded-md bg-protected-soft px-3 py-2">
          {t(FAILURES[query.answer])}
        </p>
      ) : null}
      {reference ? null : (
        <>
          <p>{t("dataProtection.public.intro", { club: form.club })}</p>
          <p className="text-sm">
            <a href="/me/privacy/questions" className="text-accent underline">
              {t("dataProtection.public.haveAccount")}
            </a>
          </p>
          <form
            method="post"
            action={links("privacy/ask/send")}
            className="space-y-5"
            data-testid="public-privacy-form"
          >
            <label className="block">
              <span className="font-medium">{t("dataProtection.public.email")}</span>
              <span className="block text-sm text-muted">
                {t("dataProtection.public.emailHint")}
              </span>
              <input
                type="email"
                name="email"
                required
                maxLength={254}
                autoComplete="email"
                className={field}
              />
            </label>
            <label className="block">
              <span className="font-medium">{t("dataProtection.ask.what")}</span>
              <select name="kind" className={field}>
                {PRIVACY_CASE_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {t(`dataProtection.kinds.${kind}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="font-medium">{t("dataProtection.ask.text")}</span>
              <span className="block text-sm text-muted">
                {t("dataProtection.public.textHint")}
              </span>
              <textarea
                name="text"
                rows={6}
                required
                maxLength={PRIVACY_CASE_TEXT_MAX}
                className={field}
              />
            </label>
            <label className="flex items-start gap-2">
              <input type="checkbox" name="aboutContact" value="1" className="mt-1" />
              {t("dataProtection.ask.aboutContact")}
            </label>
            <p className="text-sm text-muted">{t("dataProtection.public.kept")}</p>
            <button
              type="submit"
              className="min-h-11 rounded-md bg-[var(--pp-line)] px-5 py-2 text-[var(--pp-on-line)]"
              data-testid="public-privacy-send"
            >
              {t("dataProtection.ask.send")}
            </button>
          </form>
        </>
      )}
      <p className="text-sm text-muted">
        {t("dataProtection.authority", { name: form.authority.name })}{" "}
        <a href={form.authority.url} className="text-accent underline" rel="noopener noreferrer">
          {form.authority.url.replace(/^https:\/\//, "")}
        </a>
      </p>
    </div>
  );
}
