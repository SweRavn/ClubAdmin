// SPDX-License-Identifier: AGPL-3.0-only
// Writing to the support (P3.26 part D). The page one came from is named
// without what it showed (supportPagePath) and can be left out; access is off
// until it is chosen here.
import { SUPPORT_BODY_MAX, SUPPORT_SUBJECT_MAX, supportPagePath } from "@laganda/shared";
import { BackLink } from "@laganda/ui/links";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass } from "../../../../../../components/action-form.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { SupportAccessText, SupportHours } from "../../../../../../components/support.tsx";
import { getMe, getMyClubs } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("support.new") };
}

export default async function NewSupportCasePage({ params, searchParams }: Props) {
  const [{ clubId }, query] = await Promise.all([params, searchParams]);
  const [t, me, mine] = await Promise.all([getTranslations("support"), getMe(), getMyClubs()]);
  const club = mine.clubs.find((c) => c.club.id === clubId);
  if (!club?.permissions.some((p) => p === "club.support.manage")) notFound();
  const page = supportPagePath(typeof query.from === "string" ? query.from : null);
  return (
    <div className="space-y-6" data-testid="support-new">
      <BackLink href={`/clubs/${clubId}/support`}>{t("title")}</BackLink>
      <PageHeading helpTopic="club.support">{t("new")}</PageHeading>
      <FormError code={query.error} />
      <ActionForm action="support-create" className="max-w-prose space-y-4" guard>
        <input type="hidden" name="clubId" value={clubId} />
        <label className="block space-y-1">
          <span className="block text-sm font-medium">{t("form.subject")}</span>
          <input
            name="subject"
            required
            minLength={3}
            maxLength={SUPPORT_SUBJECT_MAX}
            autoComplete="off"
            className={inputClass}
          />
        </label>
        <label className="block space-y-1">
          <span className="block text-sm font-medium">{t("form.body")}</span>
          <textarea
            name="body"
            required
            rows={6}
            maxLength={SUPPORT_BODY_MAX}
            className={inputClass}
          />
          <span className="block text-xs text-muted">{t("form.bodyHelp")}</span>
        </label>
        <div className="space-y-1 text-sm">
          {page ? (
            <label className="flex min-h-11 items-center gap-2" data-testid="support-page">
              <input type="checkbox" name="page" value={page} defaultChecked />
              <span className="min-w-0 break-words">{t("form.page", { page })}</span>
            </label>
          ) : null}
          <p className="text-muted">{t("form.version")}</p>
        </div>
        <fieldset
          className="space-y-3 rounded-lg border border-border p-4"
          data-testid="support-give-access"
        >
          <legend className="px-1 font-semibold">{t("access.title")}</legend>
          <SupportAccessText />
          {me.mfa ? (
            <SupportHours none />
          ) : (
            <p className="text-sm" data-testid="support-access-mfa">
              {t("access.needsMfa")}
            </p>
          )}
        </fieldset>
        <button type="submit" className={buttonClass}>
          {t("form.send")}
        </button>
      </ActionForm>
    </div>
  );
}
