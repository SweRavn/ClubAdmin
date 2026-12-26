// SPDX-License-Identifier: AGPL-3.0-only
// A message from the club sent by an automation (P3.18): the title and the
// text in the reader's language with their name filled in for them, whom
// it is about (a ward, for guardians), and the attached documents. Only
// someone who was sent it can open it (their notice); the link in the
// notice and email leads here.
import { PersonName } from "@laganda/ui";
import { TextLink } from "@laganda/ui/links";
import { getLocale, getTranslations } from "next-intl/server";

import { Markdown } from "../../../../../../components/markdown.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getAutomationMessage } from "../../../../../../server/data.ts";

type Props = { params: Promise<{ clubId: string; messageId: string }> };

export async function generateMetadata() {
  return { title: (await getTranslations())("automations.message.title") };
}

export default async function AutomationMessagePage({ params }: Props) {
  const [{ clubId, messageId }, t, locale] = await Promise.all([
    params,
    getTranslations(),
    getLocale(),
  ]);
  const message = await getAutomationMessage(clubId, messageId, locale);
  const sent = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeStyle: "short" }).format(
    new Date(message.createdAt),
  );
  return (
    <article className="max-w-prose space-y-4" data-testid="automation-message">
      <header>
        <p className="text-sm text-muted">
          {t("automations.message.from", { club: message.club.name })} · {sent}
        </p>
        <PageHeading
          helpTopic="announcements.read"
          className="text-2xl font-semibold"
          data-testid="automation-message-title"
        >
          {message.title}
        </PageHeading>
        {message.about ? (
          <p className="text-sm text-muted" data-testid="automation-message-about">
            {t("automations.message.about")}{" "}
            <PersonName person={message.about} protectedLabel={t("protected.tooltip")} />
          </p>
        ) : null}
      </header>
      <div data-testid="automation-message-body">
        <Markdown source={message.body} />
      </div>
      {message.documents.length > 0 ? (
        <section aria-labelledby="message-documents">
          <h2 id="message-documents" className="font-semibold">
            {t("automations.message.documents")}
          </h2>
          <ul className="list-disc pl-5">
            {message.documents.map((d) => (
              <li key={d.id}>
                <TextLink
                  href={`/clubs/${message.club.id}/documents/${d.id}`}
                  data-testid="automation-message-document"
                >
                  {d.name}
                </TextLink>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </article>
  );
}
