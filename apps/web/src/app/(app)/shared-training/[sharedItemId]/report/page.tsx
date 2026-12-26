// SPDX-License-Identifier: AGPL-3.0-only
// "Rapportera" for those signed in (P3.13 part D): the account is not
// recorded, and the address is only the one they write.
import { BackLink } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

import { ActionForm } from "../../../../../components/action-form.tsx";
import { ContentReportFields } from "../../../../../components/content-report.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import type { Query } from "../../../../../components/history-filters.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getSharedTrainingItem } from "../../../../../server/data.ts";

type Props = { params: Promise<{ sharedItemId: string }>; searchParams: Promise<Query> };

export async function generateMetadata() {
  return { title: (await getTranslations())("training.report.title") };
}

export default async function ReportSharedTrainingPage({ params, searchParams }: Props) {
  const [{ sharedItemId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const item = await getSharedTrainingItem(sharedItemId);
  return (
    <div className="max-w-2xl space-y-6">
      <p className="text-sm">
        <BackLink href={`/shared-training/${sharedItemId}`}>{item.title}</BackLink>
      </p>
      <div className="space-y-1">
        <PageHeading helpTopic="training.report">{t("training.report.title")}</PageHeading>
        <p>{t("training.report.about", { title: item.title, club: item.publisher })}</p>
      </div>
      <FormError code={query.error} />
      <ActionForm action="training-report" className="space-y-4" testId="report-form">
        <input type="hidden" name="sharedItemId" value={sharedItemId} />
        <input type="hidden" name="locale" value={locale} />
        <ContentReportFields />
      </ActionForm>
    </div>
  );
}
