// SPDX-License-Identifier: AGPL-3.0-only
// The operators' queue of reported shared content (P3.13 part D, ADR 0078),
// the oldest first, and what has been decided. Operators see what clubs have
// chosen to share, never the rest of their library or who reported it.
import { enumKey } from "@laganda/i18n";
import { formatDateTime } from "@laganda/ui";
import { Choices, LinkButton, RowLink } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { Notice } from "../../../../components/form-error.tsx";
import { type Query, stringOf } from "../../../../components/history-filters.tsx";
import { getSharedContentReports } from "../../../../server/data.ts";

type Props = { searchParams: Promise<Query> };
const PATH = "/ops/shared-content-reports";

export async function generateMetadata() {
  return { title: (await getTranslations())("training.review.title") };
}

export default async function SharedContentReportsPage({ searchParams }: Props) {
  const [query, t, locale, timeZone] = await Promise.all([
    searchParams,
    getTranslations(),
    getLocale(),
    getTimeZone(),
  ]);
  const status = query.status === "decided" ? "decided" : "open";
  const cursor = /^[0-9a-f-]{36}$/.exec(stringOf(query.cursor))?.[0];
  const wanted = (next?: string) =>
    new URLSearchParams({ status, ...(next ? { cursor: next } : {}) }).toString();
  const queue = await getSharedContentReports(wanted(cursor));
  if (!queue) forbidden();
  const day = (at: string) => formatDateTime(at, { locale, timeZone, dateStyle: "medium" });
  return (
    <div className="space-y-4" data-testid="content-reports">
      <h1 className="text-2xl font-semibold">{t("training.review.title")}</h1>
      <p className="max-w-prose text-sm text-muted">{t("training.review.intro")}</p>
      {query.saved ? <Notice>{t("training.review.saved")}</Notice> : null}
      <Choices aria-label={t("training.review.queues")}>
        {(["open", "decided"] as const).map((tab) => (
          <a
            key={tab}
            href={tab === "open" ? PATH : `${PATH}?status=decided`}
            aria-current={tab === status ? "page" : undefined}
          >
            {t(`training.review.${tab}`)}
          </a>
        ))}
      </Choices>
      {queue.items.length === 0 ? (
        <p className="text-muted">
          {t(status === "open" ? "training.review.emptyOpen" : "training.review.emptyDecided")}
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {queue.items.map((r) => (
            <li key={r.id} className="space-y-1 p-3" data-testid="content-report">
              <RowLink href={`${PATH}/${r.id}`}>{r.item.title}</RowLink>
              <p className="text-sm">{r.item.publisher}</p>
              <p className="text-sm text-muted">
                {t("training.review.reported", {
                  date: day(r.createdAt),
                  reason: t(enumKey("training.report.reasons", r.reason)),
                })}
              </p>
              {r.decision && r.decidedAt ? (
                <p className="text-sm">
                  {t("training.review.decidedAs", {
                    decision: r.decision,
                    date: day(r.decidedAt),
                    reason: r.decisionReason ?? "",
                  })}
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {queue.nextCursor ? (
        <LinkButton href={`${PATH}?${wanted(queue.nextCursor)}`}>{t("training.more")}</LinkButton>
      ) : null}
    </div>
  );
}
