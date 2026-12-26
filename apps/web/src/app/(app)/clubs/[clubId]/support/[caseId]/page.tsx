// SPDX-License-Identifier: AGPL-3.0-only
// One case with the support (P3.26 part D), for the club: what was written,
// the access (given, for how long, taken back at once) and everything the
// support has opened with it.
import { SUPPORT_BODY_MAX } from "@laganda/shared";
import { BackLink } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { opsFormats } from "../../../../../../components/ops.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import {
  SupportAccessText,
  SupportHours,
  SupportMessages,
  SupportSection,
} from "../../../../../../components/support.tsx";
import { getSupportCase } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string; caseId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** What an action answers with (support-actions.ts). */
const DONE = ["created", "answered", "closed", "access", "revoked"] as const;

export async function generateMetadata() {
  return { title: (await getTranslations())("support.title") };
}

export default async function SupportCasePage({ params, searchParams }: Props) {
  const [{ clubId, caseId }, query] = await Promise.all([params, searchParams]);
  const [t, format, c] = await Promise.all([
    getTranslations("support"),
    opsFormats(),
    getSupportCase(clubId, caseId),
  ]);
  const done = DONE.find((d) => d === query.done);
  const closed = c.status === "closed";
  const ids = (
    <>
      <input type="hidden" name="clubId" value={clubId} />
      <input type="hidden" name="caseId" value={c.id} />
    </>
  );
  return (
    <div className="space-y-6" data-testid="support-case-page" data-status={c.status}>
      <BackLink href={`/clubs/${clubId}/support`}>{t("title")}</BackLink>
      <PageHeading helpTopic="club.support" className="break-words text-2xl font-semibold">
        {c.subject ?? t("untitled")}
      </PageHeading>
      <FormError code={query.error} />
      {done ? <Notice>{t(`done.${done}`)}</Notice> : null}
      <p className="max-w-prose text-sm" data-testid="support-status">
        {closed
          ? t("case.closed", { when: format.time(c.statusSince) })
          : [
              `${t(`statuses.${c.status}`)}.`,
              c.handler ? t("case.handler", { handler: c.handler }) : t("case.noHandler"),
              ...(c.status === "waiting" ? [t("case.waiting")] : []),
            ].join(" ")}
      </p>
      <SupportMessages messages={c.messages} us={t("case.us")} />
      {closed ? null : (
        <ActionForm action="support-answer" className="max-w-prose space-y-2">
          {ids}
          <label className="block space-y-1">
            <span className="block text-sm font-medium">{t("case.reply")}</span>
            <textarea
              name="body"
              required
              rows={4}
              maxLength={SUPPORT_BODY_MAX}
              className={inputClass}
            />
          </label>
          <button type="submit" className={buttonClass}>
            {t("case.send")}
          </button>
        </ActionForm>
      )}

      <SupportSection id="support-access" title={t("access.title")}>
        {c.accessUntil ? (
          <>
            <p data-testid="support-access-open">
              {c.handler
                ? t("access.openFor", { handler: c.handler, until: format.time(c.accessUntil) })
                : t("access.open", { until: format.time(c.accessUntil) })}
            </p>
            <ActionForm action="support-access-end">
              {ids}
              <button type="submit" className={buttonClass}>
                {t("access.back")}
              </button>
            </ActionForm>
          </>
        ) : (
          <p data-testid="support-access-closed">{t("access.closed")}</p>
        )}
        {closed ? null : (
          <ActionForm action="support-access" className="space-y-3">
            {ids}
            <SupportAccessText />
            <SupportHours none={false} />
            <button type="submit" className={secondaryButtonClass}>
              {t(c.accessUntil ? "access.again" : "access.give")}
            </button>
          </ActionForm>
        )}
      </SupportSection>

      <SupportSection id="support-reads" title={t("reads.title")}>
        {c.reads.length === 0 ? (
          <p className="text-sm text-muted">{t("reads.none")}</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {c.reads.map((r) => (
              <li key={`${r.view}-${r.at}`} data-testid="support-read" data-view={r.view}>
                {t("reads.line", {
                  view: t(`reads.${r.view}`),
                  who: r.by ?? t("case.support"),
                  when: format.time(r.at),
                })}
              </li>
            ))}
          </ul>
        )}
      </SupportSection>

      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
        {[
          ...(c.page ? [[t("case.page"), c.page] as const] : []),
          [t("case.version"), c.version] as const,
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted">{label}</dt>
            <dd className="break-words">{value}</dd>
          </div>
        ))}
      </dl>
      {closed ? null : (
        <ActionForm action="support-close" className="space-y-1">
          {ids}
          <button type="submit" className={secondaryButtonClass}>
            {t("case.close")}
          </button>
          <p className="text-xs text-muted">{t("case.closeHelp")}</p>
        </ActionForm>
      )}
    </div>
  );
}
