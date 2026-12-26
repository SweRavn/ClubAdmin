// SPDX-License-Identifier: AGPL-3.0-only
// Messages to the clubs (P3.26 part C, ADR 0084): what has been written and
// sent, with how many have read and confirmed it, and whether the clubs'
// contact list is written to the vault. Never who.
import { platformMessageText } from "@laganda/shared";
import { LinkButton, RowLink } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { Notice } from "../../../../components/form-error.tsx";
import { one, opsFormats, type OpsPageProps } from "../../../../components/ops.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { getOpsMessages } from "../../../../server/data.ts";

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.messages.title") };
}

export default async function OpsMessagesPage({ searchParams }: OpsPageProps) {
  const query = await searchParams;
  const [t, locale, format, page] = await Promise.all([
    getTranslations("ops"),
    getLocale(),
    opsFormats(),
    getOpsMessages(one(query.cursor) || null),
  ]);
  if (!page) forbidden();
  const title = (titles: (typeof page.items)[number]["titles"]) =>
    platformMessageText(
      Object.fromEntries(Object.entries(titles).map(([l, text]) => [l, { title: text, body: "" }])),
      locale,
    ).title;
  return (
    <div className="space-y-6" data-testid="ops-messages">
      <PageHeading helpTopic="ops.messages">{t("messages.title")}</PageHeading>
      {query.deleted ? <Notice>{t("messages.done.deleted")}</Notice> : null}
      <div className="flex flex-wrap gap-2">
        <LinkButton href="/ops/messages/new" look="primary">
          {t("messages.new")}
        </LinkButton>
        <LinkButton href="/ops/messages/new?template=incident">
          {t("messages.newIncident")}
        </LinkButton>
      </div>
      {page.items.length === 0 ? (
        <p className="text-muted">{t("messages.empty")}</p>
      ) : (
        <ul className="divide-y divide-border">
          {page.items.map((m) => (
            <li key={m.id} data-testid="ops-message" data-status={m.status}>
              <RowLink href={`/ops/messages/${m.id}`}>
                <span className="block font-medium">{title(m.titles)}</span>
                <span className="block text-sm text-muted">
                  {[
                    t(`messages.kinds.${m.kind}`),
                    t(`messages.statuses.${m.status}`),
                    format.time(m.sentAt ?? m.createdAt),
                    ...(m.sentAt && m.kind === "security"
                      ? [
                          t("messages.result.confirmed", {
                            confirmed: format.number(m.results.confirmedClubs),
                            clubs: format.number(m.results.clubs),
                          }),
                        ]
                      : []),
                  ].join(" · ")}
                </span>
              </RowLink>
            </li>
          ))}
        </ul>
      )}
      {page.nextCursor ? (
        <LinkButton href={`/ops/messages?cursor=${page.nextCursor}`}>{t("more")}</LinkButton>
      ) : null}
      <section aria-labelledby="ops-contacts" className="max-w-prose space-y-1">
        <h2 id="ops-contacts" className="text-lg font-semibold">
          {t("messages.contacts.title")}
        </h2>
        <p className="text-sm" data-testid="ops-contact-list">
          {page.contactListAt
            ? t("messages.contacts.written", { when: format.time(page.contactListAt) })
            : t("messages.contacts.never")}
        </p>
      </section>
    </div>
  );
}
