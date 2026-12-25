// SPDX-License-Identifier: AGPL-3.0-only
// "Mina dokument" (P2.2, ADR 0049 decision 9): the newest files of the
// viewer's (and their children's) groups and clubs, new ones marked (since
// they last opened the club's or group's documents).
import { enumKey } from "@laganda/i18n";
import { EmptyState, formatDateTime } from "@laganda/ui";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { formatDay, yearLabel } from "../../../../components/accounting.tsx";
import { downloadHref, formatSize } from "../../../../components/documents.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import {
  getMyDocuments,
  getMyReopeningRequests,
  getMySignatureRequests,
} from "../../../../server/data.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await getTranslations())("documents.mine") };
}

export default async function MyDocumentsPage({ searchParams }: Props) {
  const query = await searchParams;
  const cursor = typeof query.cursor === "string" ? query.cursor : null;
  const [t, locale, timeZone, page, waiting, reopenings] = await Promise.all([
    getTranslations(),
    getLocale(),
    getTimeZone(),
    getMyDocuments(cursor),
    cursor ? Promise.resolve(null) : getMySignatureRequests(),
    cursor ? Promise.resolve(null) : getMyReopeningRequests(),
  ]);
  return (
    <div className="space-y-6">
      <div>
        <PageHeading helpTopic="documents.read">{t("documents.mine")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("documents.mineIntro")}</p>
      </div>
      {/* Waiting for my signature (P2.4): minutes and other governing documents. */}
      {/* Reopenings of locked fiscal years waiting for my signature (P3.5). */}
      {reopenings && reopenings.items.length > 0 ? (
        <section className="space-y-2" data-testid="waiting-reopenings">
          <h2 className="text-lg font-semibold">{t("accounting.reopening.waitingForMe")}</h2>
          <ul className="divide-y divide-border">
            {reopenings.items.map((r) => (
              <li key={r.reopeningId} className="py-2">
                <a
                  href={`/clubs/${r.clubId}/accounting/years/${r.fiscalYearId}`}
                  className="font-medium underline"
                >
                  {t("accounting.reopening.waitingItem", {
                    year: yearLabel(r),
                    club: r.clubName,
                  })}
                </a>{" "}
                <span className="text-sm text-muted">
                  {t(enumKey("accounting.signerRoles", r.role))} ·{" "}
                  {t("accounting.reopening.until", {
                    date: formatDay(r.expiresAt.slice(0, 10), locale),
                  })}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {waiting && waiting.items.length > 0 ? (
        <section className="space-y-2" data-testid="waiting-signatures">
          <h2 className="text-lg font-semibold">{t("governing.waitingForMe")}</h2>
          <ul className="divide-y divide-border">
            {waiting.items.map((w) => (
              <li key={w.signatureId} className="py-2">
                <a
                  href={`/clubs/${w.clubId}/governing/${w.documentId}`}
                  className="font-medium underline"
                >
                  {w.documentName}
                </a>{" "}
                <span className="text-sm text-muted">
                  {w.clubName} · {t(enumKey("governing.signerRoles", w.role))}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {page.items.length > 0 ? (
        <ul className="divide-y divide-border" data-testid="my-documents">
          {page.items.map((item) => {
            const d = item.document;
            return (
              <li key={d.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <a href={`/clubs/${d.clubId}/documents/${d.id}`} className="font-medium underline">
                  {d.name}
                </a>
                {item.isNew ? (
                  <span
                    className="rounded bg-accent px-1.5 py-0.5 text-xs text-accent-fg"
                    data-testid="new"
                  >
                    {t("documents.new")}
                  </span>
                ) : null}
                <span className="text-sm text-muted">
                  {item.groupName ?? item.clubName}
                  {d.publishedAt
                    ? ` · ${formatDateTime(d.publishedAt, { locale, timeZone, dateStyle: "medium" })}`
                    : ""}
                  {d.current ? ` · ${formatSize(d.current.size, locale)}` : ""}
                </span>
                {d.current ? (
                  <a href={downloadHref(d.clubId, d.id)} className="ml-auto text-sm underline">
                    {t("documents.download")}
                  </a>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : (
        <EmptyState title={t("documents.mineEmpty")} />
      )}
      {page.nextCursor ? (
        <a href={`/me/documents?cursor=${page.nextCursor}`} className="text-sm underline">
          {t("documents.more")}
        </a>
      ) : null}
    </div>
  );
}
