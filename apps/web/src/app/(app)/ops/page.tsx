// SPDX-License-Identifier: AGPL-3.0-only
// The console's first page (P3.26 part B): what waits for a decision, what is
// wrong, each with a link to where it is put right, and what runs. What is
// fine takes one line together.
import { enumKey } from "@laganda/i18n";
import type { OpsIssue } from "@laganda/shared";
import { RowLink } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { opsFormats } from "../../../components/ops.tsx";
import { PageHeading } from "../../../components/page-heading.tsx";
import { getOpsOverview } from "../../../server/data.ts";

/** Where something is done about it. */
const ISSUE_PAGES: Record<OpsIssue, string> = {
  creation_requests: "/ops/creation-requests",
  applet_reviews: "/ops/applet-reviews",
  shared_content_reports: "/ops/shared-content-reports",
  clubs_without_manager: "/ops/clubs?noManager=1",
  operator_invitations: "/ops/clubs?invited=1",
  jobs_failed: "/ops/jobs",
  emails_failed: "/ops/jobs",
  jobs_late: "/ops/jobs",
  status_old: "/ops/jobs",
  backup: "/ops/backups",
  vacuum: "/ops/database",
  statements: "/ops/database",
  disk: "/ops/database",
  invoices_overdue: "/ops/billing?status=past_due",
  payments_failed: "/ops/billing",
  messages_to_approve: "/ops/messages",
  messages_unconfirmed: "/ops/messages",
  support_cases: "/ops/support",
  suspensions_to_confirm: "/ops/suspensions",
};

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.title") };
}

export default async function OpsPage() {
  const [t, format, overview] = await Promise.all([
    getTranslations(),
    opsFormats(),
    getOpsOverview(),
  ]);
  if (!overview) forbidden();
  const { issues, fine, system, capabilities } = overview;
  const sections = [
    { key: "decisions", items: issues.filter((i) => i.kind === "decision") },
    { key: "problems", items: issues.filter((i) => i.kind === "problem") },
  ].filter((s) => s.items.length > 0);
  const looksAfter = capabilities.some((c) => c !== "support");
  return (
    <div className="space-y-6" data-testid="ops-overview">
      <PageHeading helpTopic="ops.overview">{t("ops.title")}</PageHeading>
      {sections.map((s) => (
        <section key={s.key} aria-labelledby={`ops-${s.key}`} className="space-y-2">
          <h2 id={`ops-${s.key}`} className="text-lg font-semibold">
            {t(enumKey("ops.overview", s.key))}
          </h2>
          <ul>
            {s.items.map((i) => (
              <li key={i.issue} data-testid="ops-issue" data-issue={i.issue}>
                <RowLink href={ISSUE_PAGES[i.issue]}>
                  {t(enumKey("ops.issues", i.issue), { count: i.count ?? 0 })}
                </RowLink>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {fine.length > 0 ? (
        <p className="text-sm" data-testid="ops-fine">
          {t("ops.overview.fine", {
            what: fine.map((f) => t(enumKey("ops.fine", f))).join(", "),
          })}
        </p>
      ) : null}
      {!looksAfter ? (
        <p className="max-w-prose text-sm text-muted">{t("ops.overview.supportOnly")}</p>
      ) : null}
      <p className="text-sm text-muted" data-testid="ops-version">
        {system.updatedAt
          ? t("ops.overview.versionSince", {
              version: system.version,
              date: format.time(system.updatedAt),
            })
          : t("ops.overview.version", { version: system.version })}
      </p>
    </div>
  );
}
