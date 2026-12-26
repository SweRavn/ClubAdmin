// SPDX-License-Identifier: AGPL-3.0-only
// One exercise or session that a club shares with everyone (P3.13 part D):
// what it says, whose it is and what one may do with it.
import { markdownToPlain } from "@laganda/shared";
import { formatDateTime } from "@laganda/ui";
import { BackLink, LinkButton } from "@laganda/ui/links";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { secondaryButtonClass } from "../../../components/action-form.tsx";
import { Notice } from "../../../components/form-error.tsx";
import type { Query } from "../../../components/history-filters.tsx";
import { PrintButton } from "../../../components/print-button.tsx";
import { LicenceText } from "../../../components/shared-training.tsx";
import { trainingFacts, TrainingVersionView } from "../../../components/training.tsx";
import { getPublicTrainingItem, publicTrainingMetadata } from "../../../server/public-training.ts";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Query> };

export async function generateMetadata({ params }: Props) {
  const item = await getPublicTrainingItem((await params).slug);
  const { purpose } = item.version.content;
  return publicTrainingMetadata(
    `/training/${item.slug}`,
    item.title,
    purpose && markdownToPlain(purpose),
  );
}

export default async function PublicTrainingItemPage({ params, searchParams }: Props) {
  const [{ slug }, query, t, locale, timeZone] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
    getTimeZone(),
  ]);
  const item = await getPublicTrainingItem(slug);
  return (
    <article className="space-y-6" lang={item.language} data-testid="public-training-item">
      <p className="text-sm print:hidden" lang={locale}>
        <BackLink href="/training">{t("training.public.all")}</BackLink>
      </p>
      {query.reported ? <Notice>{t("training.report.done")}</Notice> : null}
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold">{item.title}</h1>
        <div className="space-y-1" lang={locale}>
          <p className="text-sm text-muted">{trainingFacts(t, item)}</p>
          <p data-testid="shared-training-publisher">
            {t("training.shared.by", { club: item.publisher })}
          </p>
          <LicenceText licence={item.licence} />
        </div>
      </div>
      <TrainingVersionView version={item.version} />
      <div className="space-y-3 text-sm" lang={locale}>
        <p className="text-muted">
          {t("training.shared.updated", {
            date: formatDateTime(item.version.createdAt, { locale, timeZone, dateStyle: "medium" }),
          })}
        </p>
        <div className="space-y-3 print:hidden">
          <p className="max-w-prose">{t("training.public.copyHint")}</p>
          <div className="flex flex-wrap items-center gap-4">
            <PrintButton label={t("training.print")} className={secondaryButtonClass} />
            <LinkButton
              href={`/training/${slug}/report`}
              look="quiet"
              rel="nofollow"
              data-testid="training-report"
            >
              {t("training.shared.report")}
            </LinkButton>
          </div>
        </div>
      </div>
    </article>
  );
}
