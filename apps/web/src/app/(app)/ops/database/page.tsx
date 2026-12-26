// SPDX-License-Identifier: AGPL-3.0-only
// The database report for operators (P3.26): the state now, the statements
// that cost most (without a value), indexes nothing uses, and large tables
// read whole. The plans are in `pnpm ops:database-report` on the server.
import { Choices, foldClass } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { one, opsFormats, type OpsPageProps } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { getOpsDatabaseReport } from "../../../../server/data.ts";

const PERIODS = [7, 30, 90];

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.database.title") };
}

export default async function OpsDatabasePage({ searchParams }: OpsPageProps) {
  const query = await searchParams;
  const days = PERIODS.find((d) => String(d) === one(query.days)) ?? 7;
  const [t, format, report] = await Promise.all([
    getTranslations(),
    opsFormats(),
    getOpsDatabaseReport(days),
  ]);
  if (!report) forbidden();
  const { status } = report;
  const cell = "py-2 pr-3 text-right tabular-nums";
  return (
    <div className="space-y-6" data-testid="ops-database">
      <PageHeading helpTopic="ops.database">{t("ops.database.title")}</PageHeading>
      {status ? (
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-muted">{t("ops.database.size")}</dt>
            <dd>{format.size(status.databaseBytes)}</dd>
          </div>
          <div>
            <dt className="text-muted">{t("ops.database.disk")}</dt>
            <dd>
              {status.diskFreeBytes !== null && status.diskTotalBytes
                ? t("ops.database.diskFree", {
                    free: format.size(status.diskFreeBytes),
                    share: format.percent(status.diskFreeBytes / status.diskTotalBytes),
                  })
                : "–"}
            </dd>
          </div>
          <div>
            <dt className="text-muted">{t("ops.database.cleaning")}</dt>
            <dd>
              {status.vacuumBacklog > 2 ? t("ops.database.behind") : t("ops.database.keepsUp")}
            </dd>
          </div>
          <div>
            <dt className="text-muted">{t("ops.database.measured")}</dt>
            <dd>{format.time(status.measuredAt)}</dd>
          </div>
        </dl>
      ) : null}
      <Choices aria-label={t("ops.database.period")}>
        {PERIODS.map((d) => (
          <a
            key={d}
            href={`/ops/database?days=${d}`}
            aria-current={d === days ? "page" : undefined}
          >
            {t("ops.database.days", { count: d })}
          </a>
        ))}
      </Choices>
      {!report.period ? (
        <p className="text-muted">{t("ops.database.empty")}</p>
      ) : (
        <>
          <section aria-labelledby="ops-statements" className="space-y-2">
            <h2 id="ops-statements" className="text-lg font-semibold">
              {t("ops.database.statements")}
            </h2>
            <ul className="divide-y divide-border">
              {report.statements.map((s) => (
                <li key={s.queryId} className="space-y-1 py-2 text-sm">
                  <p>
                    {t("ops.database.cost", {
                      share: format.percent(s.share),
                      calls: format.number(s.calls),
                      ms: format.number(s.calls ? s.totalMs / s.calls : 0),
                      pages: format.number(s.calls ? s.pages / s.calls : 0),
                    })}
                    {s.slowerDays > 0 ? ` · ${t("ops.database.slower")}` : ""}
                    {s.morePagesDays > 0 ? ` · ${t("ops.database.morePages")}` : ""}
                  </p>
                  <details>
                    <summary className={`${foldClass} truncate font-mono text-xs text-muted`}>
                      {s.text?.replace(/\s+/g, " ").slice(0, 120) ?? s.queryId}
                    </summary>
                    <pre className="overflow-x-auto whitespace-pre-wrap font-mono text-xs">
                      {s.text ?? s.queryId}
                    </pre>
                  </details>
                </li>
              ))}
            </ul>
          </section>
          <section aria-labelledby="ops-unused" className="space-y-2">
            <h2 id="ops-unused" className="text-lg font-semibold">
              {t("ops.database.unused")}
            </h2>
            {report.unusedIndexes.length === 0 ? (
              <p className="text-sm text-muted">{t("ops.database.noneUnused")}</p>
            ) : (
              <ul className="text-sm">
                {report.unusedIndexes.map((i) => (
                  <li key={i.name}>
                    <span className="font-mono">{i.name}</span> · {format.size(i.sizeBytes)}
                  </li>
                ))}
              </ul>
            )}
            {report.unusedSince ? (
              <p className="text-xs text-muted">
                {t("ops.database.unusedSince", { date: format.day(report.unusedSince) })}
              </p>
            ) : null}
          </section>
          {report.tables.length > 0 ? (
            <section aria-labelledby="ops-tables" className="space-y-2">
              <h2 id="ops-tables" className="text-lg font-semibold">
                {t("ops.database.tables")}
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-muted">
                    <tr>
                      <th className="py-2 pr-3">{t("ops.database.table")}</th>
                      <th className="py-2 pr-3 text-right">{t("ops.database.scans")}</th>
                      <th className="py-2 pr-3 text-right">{t("ops.database.rows")}</th>
                      <th className="py-2 pr-3 text-right">{t("ops.database.size")}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {report.tables.map((r) => (
                      <tr key={r.name}>
                        <td className="py-2 pr-3 font-mono">{r.name}</td>
                        <td className={cell}>{format.number(r.scans)}</td>
                        <td className={cell}>{format.number(r.liveRows)}</td>
                        <td className={cell}>{format.size(r.sizeBytes)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
