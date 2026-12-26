// SPDX-License-Identifier: AGPL-3.0-only
// The background jobs (P3.26 part B): what has failed, by cause, to run again
// or drop; emails and pushes that did not get out; every scheduled job with
// its last run. Never a payload or an error's own text.
import { enumKey } from "@laganda/i18n";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm, secondaryButtonClass } from "../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../components/form-error.tsx";
import { one, opsFormats, type OpsPageProps, ReasonField } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { getOpsJobs } from "../../../../server/data.ts";

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.jobs.title") };
}

export default async function OpsJobsPage({ searchParams }: OpsPageProps) {
  const [query, t, format, jobs] = await Promise.all([
    searchParams,
    getTranslations(),
    opsFormats(),
    getOpsJobs(),
  ]);
  if (!jobs) forbidden();
  const done = one(query.done);
  // What needs a look first: late, then failed the last time.
  const scheduled = [...jobs.scheduled].sort(
    (a, b) => Number(b.late) - Number(a.late) || Number(a.ok ?? true) - Number(b.ok ?? true),
  );
  return (
    <div className="space-y-6" data-testid="ops-jobs">
      <PageHeading helpTopic="ops.jobs">{t("ops.jobs.title")}</PageHeading>
      <FormError code={query.error} />
      {done ? <Notice>{t(enumKey("ops.jobs.done", done))}</Notice> : null}

      <section aria-labelledby="ops-failed" className="space-y-3">
        <h2 id="ops-failed" className="text-lg font-semibold">
          {t("ops.jobs.failed")}
        </h2>
        {jobs.failed.length === 0 && jobs.messages.length === 0 ? (
          <p className="text-muted">{t("ops.jobs.noneFailed")}</p>
        ) : null}
        <ul className="space-y-3">
          {jobs.failed.map((f) => (
            <li
              key={`${f.task} ${f.event ?? ""} ${f.cause}`}
              className="space-y-2 rounded-lg border border-border p-3"
              data-testid="ops-failed-job"
            >
              <p>
                <span className="font-mono text-sm">{f.event ?? f.task}</span> ·{" "}
                {t(enumKey("ops.jobs.causes", f.cause))}
              </p>
              <p className="text-sm text-muted">
                {t("ops.jobs.failedCount", {
                  count: f.count,
                  clubs: f.clubs,
                  last: format.time(f.lastAt),
                })}
              </p>
              <ActionForm action="ops-jobs" className="space-y-2">
                <input type="hidden" name="task" value={f.task} />
                <input type="hidden" name="event" value={f.event ?? ""} />
                <input type="hidden" name="cause" value={f.cause} />
                <ReasonField />
                <div className="flex flex-wrap gap-2">
                  <button type="submit" name="do" value="retry" className={secondaryButtonClass}>
                    {t("ops.jobs.retry")}
                  </button>
                  <button type="submit" name="do" value="drop" className={secondaryButtonClass}>
                    {t("ops.jobs.drop")}
                  </button>
                </div>
              </ActionForm>
            </li>
          ))}
          {jobs.messages.map((m) => (
            <li
              key={`${m.channel} ${m.code}`}
              className="space-y-2 rounded-lg border border-border p-3"
              data-testid="ops-failed-messages"
            >
              <p>
                {t(enumKey("ops.jobs.channels", m.channel), { count: m.count })} ·{" "}
                <span className="font-mono text-sm">{m.code}</span>
              </p>
              <p className="text-sm text-muted">
                {t("ops.jobs.lastFailed", { last: format.time(m.lastAt) })}
              </p>
              <ActionForm action="ops-messages-retry" className="space-y-2">
                <input type="hidden" name="channel" value={m.channel} />
                <input type="hidden" name="code" value={m.code} />
                <ReasonField />
                <button type="submit" className={secondaryButtonClass}>
                  {t("ops.jobs.sendAgain")}
                </button>
              </ActionForm>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="ops-scheduled" className="space-y-3">
        <h2 id="ops-scheduled" className="text-lg font-semibold">
          {t("ops.jobs.scheduled")}
        </h2>
        {scheduled.length === 0 ? (
          <p className="text-muted">{t("ops.jobs.noWorker")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-muted">
                <tr>
                  <th className="py-2 pr-3">{t("ops.jobs.job")}</th>
                  <th className="py-2 pr-3">{t("ops.jobs.schedule")}</th>
                  <th className="py-2 pr-3">{t("ops.jobs.lastRun")}</th>
                  <th className="py-2">{t("ops.jobs.result")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {scheduled.map((j) => (
                  <tr key={j.task} data-testid="ops-scheduled-job">
                    <td className="py-2 pr-3 font-mono">{j.task}</td>
                    <td className="py-2 pr-3 font-mono text-muted">{j.schedule}</td>
                    <td className="py-2 pr-3">{j.lastRunAt ? format.time(j.lastRunAt) : "–"}</td>
                    <td className="py-2">
                      {j.late
                        ? t("ops.jobs.late")
                        : j.ok === null
                          ? t("ops.jobs.notYet")
                          : j.ok
                            ? t("ops.jobs.ok")
                            : t("ops.jobs.failures", { count: j.failures })}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
