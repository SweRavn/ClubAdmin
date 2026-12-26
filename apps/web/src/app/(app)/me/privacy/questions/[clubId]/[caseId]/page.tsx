// SPDX-License-Identifier: AGPL-3.0-only
// One's own question about personal data and the club's answers (P3.31 part
// A, ADR 0091). About a child it is there only while one may act for them.
import { enumKey } from "@laganda/i18n";
import { PRIVACY_CASE_TEXT_MAX } from "@laganda/shared";
import { formatDateTime, personLabel, RoleBadge } from "@laganda/ui";
import { LinkButton } from "@laganda/ui/links";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
} from "../../../../../../../components/action-form.tsx";
import { FormError } from "../../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import { PrivacyMessages } from "../../../../../../../components/privacy-cases.tsx";
import { getMyPrivacyCase, getMyPrivacyMessages } from "../../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string; caseId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("dataProtection.ask.one") };
}

export default async function MyPrivacyCasePage({ params, searchParams }: Props) {
  const [{ clubId, caseId }, query] = await Promise.all([params, searchParams]);
  const cursor = typeof query.cursor === "string" ? query.cursor : null;
  const [t, locale, timeZone, c, messages] = await Promise.all([
    getTranslations(),
    getLocale(),
    getTimeZone(),
    getMyPrivacyCase(clubId, caseId),
    getMyPrivacyMessages(clubId, caseId, cursor),
  ]);
  const day = (iso: string) => formatDateTime(iso, { locale, timeZone, dateStyle: "long" });
  const back = `/me/privacy/questions/${clubId}/${caseId}`;
  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-2">
        <PageHeading helpTopic="data-protection.ask">
          {t(enumKey("dataProtection.kinds", c.kind))}
        </PageHeading>
        <p className="flex flex-wrap items-center gap-2">
          <RoleBadge label={t(enumKey("dataProtection.myStates", c.state))} />
          <span className="text-sm text-muted">
            {c.club.name}
            {c.subject ? ` · ${personLabel(c.subject)}` : ""}
          </span>
        </p>
        <p className="text-sm" data-testid="my-privacy-status">
          {c.state === "waiting"
            ? t(
                c.handledBy === "managers"
                  ? "dataProtection.ask.waitsManagers"
                  : "dataProtection.ask.waits",
                { date: day(c.dueAt) },
              )
            : c.outcome
              ? t(enumKey("dataProtection.outcomes", c.outcome))
              : null}
          {c.openedAt ? ` ${t("dataProtection.ask.opened", { date: day(c.openedAt) })}` : ""}
        </p>
      </div>
      <FormError code={query.error} />
      {messages.nextCursor ? (
        <LinkButton href={`${back}?cursor=${messages.nextCursor}`}>
          {t("dataProtection.earlier")}
        </LinkButton>
      ) : null}
      <PrivacyMessages messages={messages.items} viewer="asker" />
      <ActionForm action="privacy-write" back={back} className="space-y-3" guard>
        <input type="hidden" name="clubId" value={clubId} />
        <input type="hidden" name="caseId" value={caseId} />
        <label className="block">
          <span className="font-medium">
            {t(c.state === "waiting" ? "dataProtection.ask.addMore" : "dataProtection.ask.reply")}
          </span>
          {c.state === "waiting" ? null : (
            <span className="block text-sm text-muted">{t("dataProtection.ask.replyHint")}</span>
          )}
          <textarea
            name="text"
            rows={4}
            required
            maxLength={PRIVACY_CASE_TEXT_MAX}
            className={`mt-1 ${inputClass}`}
            data-testid="privacy-text"
          />
        </label>
        <button type="submit" className={buttonClass} data-testid="privacy-write">
          {t("dataProtection.ask.sendMore")}
        </button>
      </ActionForm>
    </div>
  );
}
