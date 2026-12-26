// SPDX-License-Identifier: AGPL-3.0-only
// The club's cases with the support (P3.26 part D, ADR 0084, part D), for
// those who may write to it.
import { LinkButton, RowLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { opsFormats } from "../../../../../components/ops.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getSupportCases } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("support.title") };
}

export default async function SupportPage({ params, searchParams }: Props) {
  const [{ clubId }, { cursor }] = await Promise.all([params, searchParams]);
  const [t, format, page] = await Promise.all([
    getTranslations("support"),
    opsFormats(),
    getSupportCases(clubId, typeof cursor === "string" ? cursor : null),
  ]);
  const here = `/clubs/${clubId}/support`;
  return (
    <div className="space-y-6" data-testid="support">
      <PageHeading helpTopic="club.support">{t("title")}</PageHeading>
      <p className="max-w-prose text-muted">{t("intro")}</p>
      <LinkButton href={`${here}/new`} look="primary">
        {t("new")}
      </LinkButton>
      {page.items.length === 0 ? (
        <p className="text-muted">{t("empty")}</p>
      ) : (
        <ul className="divide-y divide-border">
          {page.items.map((c) => (
            <li key={c.id} data-testid="support-case" data-status={c.status}>
              <RowLink href={`${here}/${c.id}`}>
                <span className="block break-words font-medium">{c.subject ?? t("untitled")}</span>
                <span className="block text-sm text-muted">
                  {[
                    `${t(`statuses.${c.status}`)} ${t(
                      c.status === "closed" ? "closedAt" : "since",
                      {
                        when: format.day(c.statusSince),
                      },
                    )}`,
                    ...(c.accessUntil
                      ? [t("access.open", { until: format.time(c.accessUntil) })]
                      : []),
                  ].join(" · ")}
                </span>
              </RowLink>
            </li>
          ))}
        </ul>
      )}
      {page.nextCursor ? (
        <LinkButton href={`${here}?cursor=${page.nextCursor}`}>{t("older")}</LinkButton>
      ) : null}
    </div>
  );
}
