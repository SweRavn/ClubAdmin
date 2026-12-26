// SPDX-License-Identifier: AGPL-3.0-only
// "Rapportera" without an account (P3.13 part D). The form is posted to this
// site only and works without JavaScript; a suspicious sender's browser
// solves a puzzle first (ADR 0018).
import { BackLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { ContentReportFields } from "../../../../components/content-report.tsx";
import { EnhancedForm } from "../../../../components/enhanced-form.tsx";
import { FormError } from "../../../../components/form-error.tsx";
import type { Query } from "../../../../components/history-filters.tsx";
import { getPublicTrainingItem } from "../../../../server/public-training.ts";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Query> };

export async function generateMetadata() {
  return {
    title: (await getTranslations())("training.report.title"),
    robots: { index: false, follow: false },
  };
}

export default async function PublicTrainingReportPage({ params, searchParams }: Props) {
  const [{ slug }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const item = await getPublicTrainingItem(slug);
  return (
    <div className="max-w-2xl space-y-6">
      <p className="text-sm">
        <BackLink href={`/training/${slug}`}>{item.title}</BackLink>
      </p>
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold">{t("training.report.title")}</h1>
        <p>{t("training.report.about", { title: item.title, club: item.publisher })}</p>
      </div>
      <FormError code={query.error} />
      <EnhancedForm
        action={`/training/${slug}/report/send`}
        className="space-y-4"
        testId="report-form"
        savedText={t("forms.done")}
      >
        <ContentReportFields />
      </EnhancedForm>
    </div>
  );
}
