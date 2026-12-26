// SPDX-License-Identifier: AGPL-3.0-only
// Support cases (P3.26 part D): those that wait first, the oldest at the top.
import { LinkButton, RowLink, Tabs } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { one, opsFormats, type OpsPageProps } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { getOpsSupportCases } from "../../../../server/data.ts";

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.support.title") };
}

export default async function OpsSupportPage({ searchParams }: OpsPageProps) {
  const query = await searchParams;
  const closed = one(query.closed) === "1";
  const [t, format, page] = await Promise.all([
    getTranslations(),
    opsFormats(),
    getOpsSupportCases(closed, one(query.cursor) || null),
  ]);
  if (!page) forbidden();
  return (
    <div className="space-y-6" data-testid="ops-support">
      <PageHeading helpTopic="ops.support">{t("ops.support.title")}</PageHeading>
      <Tabs
        label={t("ops.support.title")}
        items={[
          { key: "open", href: "/ops/support", label: t("ops.support.open"), current: !closed },
          {
            key: "closed",
            href: "/ops/support?closed=1",
            label: t("ops.support.closed"),
            current: closed,
          },
        ]}
      />
      {page.items.length === 0 ? (
        <p className="text-muted">{t(closed ? "ops.support.emptyClosed" : "ops.support.empty")}</p>
      ) : (
        <ul className="divide-y divide-border">
          {page.items.map((c) => (
            <li key={c.id} data-testid="ops-support-case" data-status={c.status}>
              <RowLink href={`/ops/support/${c.id}`}>
                <span className="block break-words font-medium">
                  {c.subject ?? t("support.untitled")}
                </span>
                <span className="block text-sm text-muted">
                  {[
                    c.clubName,
                    `${t(`ops.support.statuses.${c.status}`)} ${t(
                      c.status === "closed" ? "support.closedAt" : "support.since",
                      { when: format.day(c.statusSince) },
                    )}`,
                    c.mine ? t("ops.support.mine") : (c.handler ?? t("ops.support.nobody")),
                  ].join(" · ")}
                </span>
              </RowLink>
            </li>
          ))}
        </ul>
      )}
      {page.nextCursor ? (
        <LinkButton
          href={`/ops/support?${new URLSearchParams({
            ...(closed ? { closed: "1" } : {}),
            cursor: page.nextCursor,
          })}`}
        >
          {t("ops.more")}
        </LinkButton>
      ) : null}
    </div>
  );
}
