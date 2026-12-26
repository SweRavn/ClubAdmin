// SPDX-License-Identifier: AGPL-3.0-only
// One question about personal data (P3.31 part A, ADR 0091). Before it is
// opened only its kind and last day show, and "a member" for somebody
// protected: opening it is a choice, recorded, and a protected person is told.
import { enumKey } from "@laganda/i18n";
import {
  PRIVACY_CASE_OUTCOMES,
  PRIVACY_CASE_TEXT_MAX,
  type PrivacyCasePerson,
} from "@laganda/shared";
import { formatDateTime, PersonName, RoleBadge } from "@laganda/ui";
import { foldClass, LinkButton } from "@laganda/ui/links";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../components/action-form.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { HistoryError } from "../../../../../../components/history-list.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { PrivacyMessages } from "../../../../../../components/privacy-cases.tsx";
import { getPrivacyCase, getPrivacyCaseMessages } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string; caseId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("dataProtection.case") };
}

export default async function PrivacyCasePage({ params, searchParams }: Props) {
  const [{ clubId, caseId }, query] = await Promise.all([params, searchParams]);
  const cursor = typeof query.cursor === "string" ? query.cursor : null;
  const [t, locale, timeZone, found] = await Promise.all([
    getTranslations(),
    getLocale(),
    getTimeZone(),
    getPrivacyCase(clubId, caseId),
  ]);
  if (!found.page) {
    return (
      <div className="space-y-4">
        <PageHeading helpTopic="data-protection.case">{t("dataProtection.case")}</PageHeading>
        <HistoryError code={found.error} />
      </div>
    );
  }
  const c = found.page;
  const messages = c.opened ? await getPrivacyCaseMessages(clubId, caseId, cursor) : null;
  const list = `/clubs/${clubId}/data-protection`;
  const back = `${list}/${caseId}`;
  const day = (iso: string) => formatDateTime(iso, { locale, timeZone, dateStyle: "long" });
  const who = (p: PrivacyCasePerson) =>
    p.person ? (
      <PersonName person={p.person} protectedLabel={t("protected.tooltip")} />
    ) : (
      t(p.kind === "outsider" ? "dataProtection.outsider" : "dataProtection.aMember")
    );
  const ids = (
    <>
      <input type="hidden" name="clubId" value={clubId} />
      <input type="hidden" name="caseId" value={caseId} />
    </>
  );
  const closed = c.state === "closed";
  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-2">
        <PageHeading helpTopic="data-protection.case">
          {t(enumKey("dataProtection.kinds", c.kind))}
        </PageHeading>
        <p className="flex flex-wrap items-center gap-2">
          <RoleBadge label={t(enumKey("dataProtection.states", c.state))} />
          {c.late ? <RoleBadge label={t("dataProtection.late")} /> : null}
          {c.outcome ? (
            <RoleBadge label={t(enumKey("dataProtection.outcomes", c.outcome))} />
          ) : null}
        </p>
      </div>
      <FormError code={query.error} />
      <dl className="grid max-w-prose grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted">{t("dataProtection.from")}</dt>
        <dd data-testid="privacy-asker">{who(c.asker)}</dd>
        {c.subject ? (
          <>
            <dt className="text-muted">{t("dataProtection.about")}</dt>
            <dd>{who(c.subject)}</dd>
          </>
        ) : null}
        {c.email ? (
          <>
            <dt className="text-muted">{t("dataProtection.emailAddress")}</dt>
            <dd className="[overflow-wrap:anywhere]" data-testid="privacy-email">
              {c.email}
            </dd>
          </>
        ) : null}
        <dt className="text-muted">{t("dataProtection.asked")}</dt>
        <dd>{day(c.askedAt)}</dd>
        {c.state === "waiting" ? (
          <>
            <dt className="text-muted">{t("dataProtection.lastDay")}</dt>
            <dd>{day(c.dueAt)}</dd>
          </>
        ) : null}
        <dt className="text-muted">{t("dataProtection.reference")}</dt>
        <dd>{c.reference}</dd>
      </dl>
      {c.askedByChild ? <p className="text-sm">{t("dataProtection.askedByChild")}</p> : null}
      {c.guardianMayAct === false ? (
        <p className="rounded-md bg-protected-soft px-3 py-2" data-testid="guardian-ended">
          {t("dataProtection.guardianEnded")}
        </p>
      ) : null}
      {c.asker.kind === "outsider" && c.opened ? (
        <p className="text-sm">{t("dataProtection.checkWho")}</p>
      ) : null}

      {!c.opened ? (
        <section className="space-y-3 rounded-lg border border-border bg-raised p-4">
          <p>{t("dataProtection.openWhat")}</p>
          <ActionForm action="privacy-case-open" back={back}>
            {ids}
            <button type="submit" className={buttonClass} data-testid="privacy-open">
              {t("dataProtection.open")}
            </button>
          </ActionForm>
        </section>
      ) : null}

      {messages ? (
        <section className="space-y-4" aria-labelledby="conversation">
          <h2 id="conversation" className="text-xl font-semibold">
            {t("dataProtection.conversation")}
          </h2>
          {messages.page?.nextCursor ? (
            <LinkButton href={`${back}?cursor=${messages.page.nextCursor}`}>
              {t("dataProtection.earlier")}
            </LinkButton>
          ) : null}
          {messages.page ? (
            <PrivacyMessages messages={messages.page.items} viewer="club" />
          ) : (
            <HistoryError code={messages.error} />
          )}
        </section>
      ) : null}

      {c.opened && !closed ? (
        <section className="space-y-3" aria-labelledby="answer">
          <h2 id="answer" className="text-xl font-semibold">
            {t("dataProtection.answer")}
          </h2>
          <p className="text-sm text-muted">
            {t(
              c.asker.kind === "outsider"
                ? "dataProtection.answerByEmail"
                : "dataProtection.answerHere",
            )}
          </p>
          <ActionForm action="privacy-case-answer" back={back} className="space-y-3" guard>
            {ids}
            <label className="block">
              <span className="font-medium">{t("dataProtection.yourAnswer")}</span>
              <textarea
                name="text"
                rows={6}
                required
                maxLength={PRIVACY_CASE_TEXT_MAX}
                className={`mt-1 ${inputClass}`}
                data-testid="privacy-answer"
              />
            </label>
            {c.asker.kind === "outsider" ? null : (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="showName" value="1" className="mt-1" />
                {t("dataProtection.showName")}
              </label>
            )}
            <label className="block text-sm">
              <span className="block">{t("dataProtection.after")}</span>
              <select name="outcome" className={`mt-1 ${inputClass}`} data-testid="privacy-outcome">
                <option value="">{t("dataProtection.keepOpen")}</option>
                {PRIVACY_CASE_OUTCOMES.filter((o) => o !== "withdrawn").map((o) => (
                  <option key={o} value={o}>
                    {t("dataProtection.closeAs", {
                      outcome: t(enumKey("dataProtection.outcomes", o)),
                    })}
                  </option>
                ))}
              </select>
            </label>
            <button type="submit" className={buttonClass} data-testid="privacy-send">
              {t("dataProtection.sendAnswer")}
            </button>
          </ActionForm>
          <details>
            <summary className={foldClass}>{t("dataProtection.otherWays")}</summary>
            <div className="mt-2 space-y-3">
              <ActionForm action="privacy-case-close" back={back} className="space-y-1">
                {ids}
                <input
                  type="hidden"
                  name="outcome"
                  value={c.state === "answered" ? "done" : "withdrawn"}
                />
                <p className="text-sm">
                  {t(
                    c.state === "answered"
                      ? "dataProtection.closeAnswered"
                      : "dataProtection.closeWithdrawn",
                  )}
                </p>
                <button type="submit" className={secondaryButtonClass} data-testid="privacy-close">
                  {t("dataProtection.close")}
                </button>
              </ActionForm>
              {c.canSendToManagers ? (
                <ActionForm action="privacy-case-to-managers" back={list} className="space-y-1">
                  {ids}
                  <p className="text-sm">{t("dataProtection.toManagersWhat")}</p>
                  <button
                    type="submit"
                    className={secondaryButtonClass}
                    data-testid="privacy-to-managers"
                  >
                    {t("dataProtection.toManagers")}
                  </button>
                </ActionForm>
              ) : null}
            </div>
          </details>
        </section>
      ) : null}
      {closed ? <p className="text-sm text-muted">{t("dataProtection.closedNote")}</p> : null}
    </div>
  );
}
