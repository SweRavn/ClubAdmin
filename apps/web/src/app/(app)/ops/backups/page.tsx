// SPDX-License-Identifier: AGPL-3.0-only
// The backups for operators (P3.26 part B): when each kind last succeeded,
// the last test of restoring them, and what to do something about. Running
// or restoring one is done on the server (docs/operations/backup-restore.md).
import { enumKey } from "@laganda/i18n";
import { BACKUP_KINDS } from "@laganda/shared";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { opsFormats } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { getOpsBackups } from "../../../../server/data.ts";

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.backups.title") };
}

export default async function OpsBackupsPage() {
  const [t, format, status] = await Promise.all([getTranslations(), opsFormats(), getOpsBackups()]);
  if (!status) forbidden();
  return (
    <div className="space-y-6" data-testid="ops-backups">
      <PageHeading helpTopic="ops.backups">{t("ops.backups.title")}</PageHeading>
      {status.warnings.length > 0 ? (
        <ul className="list-disc space-y-1 pl-5" data-testid="ops-backup-warnings">
          {status.warnings.map((w) => (
            <li key={w}>{t(enumKey("ops.backups.warnings", w))}</li>
          ))}
        </ul>
      ) : (
        <p>{t("ops.backups.fine")}</p>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="text-muted">
            <tr>
              <th className="py-2 pr-3">{t("ops.backups.what")}</th>
              <th className="py-2 pr-3">{t("ops.backups.lastSuccess")}</th>
              <th className="py-2 text-right">{t("ops.backups.size")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {BACKUP_KINDS.map((kind) => (
              <tr key={kind}>
                <td className="py-2 pr-3">{t(enumKey("ops.backups.kinds", kind))}</td>
                <td className="py-2 pr-3">
                  {status[kind].lastSuccessAt ? format.time(status[kind].lastSuccessAt) : "–"}
                </td>
                <td className="py-2 text-right tabular-nums">
                  {status[kind].sizeBytes === null ? "–" : format.size(status[kind].sizeBytes)}
                </td>
              </tr>
            ))}
            <tr>
              <td className="py-2 pr-3">{t("ops.backups.verification")}</td>
              <td className="py-2 pr-3">
                {status.verification.lastPassedAt
                  ? format.time(status.verification.lastPassedAt)
                  : "–"}
              </td>
              <td className="py-2 text-right">–</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="max-w-prose text-sm text-muted">{t("ops.backups.onServer")}</p>
    </div>
  );
}
