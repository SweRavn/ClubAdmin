// SPDX-License-Identifier: AGPL-3.0-only
// Logging a person out everywhere (P3.26 part B): a lost phone or a stolen
// password. By login address; the answer never says whether there is one.
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass } from "../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { type OpsPageProps, ReasonField } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { getOpsOverview } from "../../../../server/data.ts";

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.sessions.title") };
}

export default async function OpsSessionsPage({ searchParams }: OpsPageProps) {
  const [query, t, overview] = await Promise.all([
    searchParams,
    getTranslations(),
    getOpsOverview(),
  ]);
  if (!overview?.capabilities.includes("clubs")) forbidden();
  return (
    <div className="space-y-4" data-testid="ops-sessions">
      <PageHeading helpTopic="ops.sessions">{t("ops.sessions.title")}</PageHeading>
      <p className="max-w-prose text-sm text-muted">{t("ops.sessions.intro")}</p>
      <FormError code={query.error} />
      {query.ended ? <Notice>{t("ops.sessions.ended")}</Notice> : null}
      <ActionForm action="ops-sessions-end" className="max-w-prose space-y-3">
        <label className="block space-y-1">
          <span className="block text-sm font-medium">{t("ops.sessions.email")}</span>
          <input name="email" type="email" required autoComplete="off" className={inputClass} />
        </label>
        <ReasonField />
        <button type="submit" className={buttonClass}>
          {t("ops.sessions.end")}
        </button>
      </ActionForm>
    </div>
  );
}
