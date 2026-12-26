// SPDX-License-Identifier: AGPL-3.0-only
// A message from whoever runs the installation (P3.26 part C, ADR 0084):
// opened from its notice or email by those who got it. Opening it marks it
// read; a security message asks a club manager to confirm.
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { ActionForm, buttonClass } from "../../../../../components/action-form.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { Markdown } from "../../../../../components/markdown.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getMyPlatformMessage, markPlatformMessageRead } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ messageId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("platformMessage.title") };
}

export default async function PlatformMessagePage({ params, searchParams }: Props) {
  const [{ messageId }, query, t, locale, timeZone] = await Promise.all([
    params,
    searchParams,
    getTranslations("platformMessage"),
    getLocale(),
    getTimeZone(),
  ]);
  const message = await getMyPlatformMessage(messageId, locale);
  await markPlatformMessageRead(messageId);
  const format = new Intl.DateTimeFormat(locale, {
    dateStyle: "long",
    timeStyle: "short",
    timeZone,
  });
  const time = (iso: string) => format.format(new Date(iso));
  return (
    <article className="max-w-prose space-y-4" data-testid="platform-message">
      <header>
        <p className="text-sm text-muted">
          {t("from")} · {time(message.sentAt)}
        </p>
        <PageHeading helpTopic="announcements.read">{message.title}</PageHeading>
      </header>
      <FormError code={query.error} />
      <div lang={message.locale}>
        <Markdown source={message.body} testId="platform-message-body" />
      </div>
      {message.needsConfirmation ? (
        <section
          aria-labelledby="platform-message-confirm"
          className="space-y-3 rounded-lg border border-border p-4"
          data-testid="platform-message-confirm"
        >
          <h2 id="platform-message-confirm" className="font-semibold">
            {t("confirmTitle")}
          </h2>
          {message.confirmedAt ? (
            <p role="status">{t("confirmed", { when: time(message.confirmedAt) })}</p>
          ) : (
            <>
              <p className="text-sm text-muted">{t("confirmHelp")}</p>
              <ActionForm action="platform-message-confirm">
                <input type="hidden" name="messageId" value={messageId} />
                <button type="submit" className={buttonClass}>
                  {t("confirm")}
                </button>
              </ActionForm>
            </>
          )}
        </section>
      ) : null}
    </article>
  );
}
