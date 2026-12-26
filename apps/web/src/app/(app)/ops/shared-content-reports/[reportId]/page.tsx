// SPDX-License-Identifier: AGPL-3.0-only
// One report of shared content (P3.13 part D): what was said, the content as
// others see it (or saw it, when it is hidden), and the decision, always with
// a reason that the club that shared it and the reporter read.
import { enumKey } from "@laganda/i18n";
import { SHARED_CONTENT_REASONS, SHARED_CONTENT_TEXT_MAX } from "@laganda/shared";
import { formatDateTime } from "@laganda/ui";
import { BackLink } from "@laganda/ui/links";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass } from "../../../../../components/action-form.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import type { Query } from "../../../../../components/history-filters.tsx";
import { LicenceText } from "../../../../../components/shared-training.tsx";
import { TrainingVersionView } from "../../../../../components/training.tsx";
import { getSharedContentReport } from "../../../../../server/data.ts";

type Props = { params: Promise<{ reportId: string }>; searchParams: Promise<Query> };

export async function generateMetadata() {
  return { title: (await getTranslations())("training.review.title") };
}

export default async function SharedContentReportPage({ params, searchParams }: Props) {
  const [{ reportId }, query, t, locale, timeZone] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
    getTimeZone(),
  ]);
  const report = await getSharedContentReport(reportId);
  const { item, parts } = report;
  const day = (at: string) => formatDateTime(at, { locale, timeZone, dateStyle: "medium" });
  const items = [item, ...parts];
  const decisions = [
    ...(items.some((i) => i.status !== "hidden") ? (["hide"] as const) : []),
    ...(report.status === "open" ? (["keep"] as const) : []),
    ...(items.some((i) => i.status === "hidden") ? (["restore"] as const) : []),
  ];
  return (
    <div className="space-y-6" data-testid="content-report-detail">
      <p className="text-sm">
        <BackLink href="/ops/shared-content-reports">{t("training.review.title")}</BackLink>
      </p>
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold">{item.title}</h1>
        <p>{t("training.shared.by", { club: item.publisher })}</p>
        <LicenceText licence={item.licence} />
        <p className="text-sm text-muted" data-testid="content-report-state">
          {`${t(`training.review.states.${item.status}`)} · ${t(`training.review.reaches.${item.reach}`)}`}
        </p>
      </div>
      <FormError code={query.error} />
      <section className="space-y-2 rounded-lg border border-border p-4 text-sm">
        <p className="font-medium">
          {t("training.review.reported", {
            date: day(report.createdAt),
            reason: t(enumKey("training.report.reasons", report.reason)),
          })}
        </p>
        {report.text ? <p className="max-w-prose whitespace-pre-line">{report.text}</p> : null}
        {report.decision && report.decidedAt ? (
          <p>
            {t("training.review.decidedAs", {
              decision: report.decision,
              date: day(report.decidedAt),
              reason: report.decisionReason ?? "",
            })}
          </p>
        ) : null}
        {report.openReports > 1 ? (
          <p>{t("training.review.openReports", { count: report.openReports })}</p>
        ) : null}
        {report.status === "open" && report.wantsAnswer ? (
          <p className="text-muted">{t("training.review.wantsAnswer")}</p>
        ) : null}
      </section>
      <section className="space-y-3" aria-labelledby="report-content">
        <h2 id="report-content" className="text-lg font-semibold">
          {t("training.review.content")}
        </h2>
        <div className="rounded-lg border border-border p-4">
          <TrainingVersionView version={report.version} nested />
        </div>
      </section>
      <section className="space-y-3" aria-labelledby="report-decision">
        <h2 id="report-decision" className="text-lg font-semibold">
          {t("training.review.decision")}
        </h2>
        <p className="max-w-prose text-sm text-muted">{t("training.review.effect")}</p>
        <ActionForm action="decide-content-report" className="space-y-4" testId="decision-form">
          <input type="hidden" name="reportId" value={report.id} />
          <fieldset className="space-y-1">
            <legend className="sr-only">{t("training.review.decision")}</legend>
            {decisions.map((d) => (
              <label key={d} className="flex items-center gap-2">
                <input
                  type="radio"
                  name="decision"
                  value={d}
                  required
                  data-testid={`decision-${d}`}
                />
                {t(`training.review.decisions.${d}`)}
              </label>
            ))}
          </fieldset>
          {parts.length > 0 ? (
            <fieldset className="space-y-1 text-sm">
              <legend className="font-medium">{t("training.review.which")}</legend>
              <input type="hidden" name="parts" value="1" />
              {items.map((i) => (
                <label key={i.id} className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    name="itemId"
                    value={i.id}
                    defaultChecked={i.id === item.id}
                  />
                  {i.id === item.id ? t("training.review.whole", { title: i.title }) : i.title}
                  {i.status === "hidden" ? ` (${t("training.review.states.hidden")})` : null}
                </label>
              ))}
            </fieldset>
          ) : null}
          <label className="block text-sm">
            {t("training.review.ground")}
            <select name="ground" defaultValue={report.reason} className={inputClass}>
              {SHARED_CONTENT_REASONS.map((ground) => (
                <option key={ground} value={ground}>
                  {t(enumKey("training.report.reasons", ground))}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            {t("training.review.reason")}
            <textarea
              name="reason"
              rows={4}
              required
              maxLength={SHARED_CONTENT_TEXT_MAX}
              className={inputClass}
              aria-describedby="decision-reason-hint"
            />
            <span id="decision-reason-hint" className="text-muted">
              {t("training.review.reasonHint")}
            </span>
          </label>
          <button type="submit" className={buttonClass} data-testid="decision-submit">
            {t("training.review.submit")}
          </button>
        </ActionForm>
      </section>
    </div>
  );
}
