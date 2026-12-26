// SPDX-License-Identifier: AGPL-3.0-only
// One support case for operators (P3.26 part D): take it, answer, note, close.
// The club's information is behind links of its own, each written in the
// club's log when it is opened, so they are never fetched ahead.
import { SUPPORT_BODY_MAX, SUPPORT_VIEWS } from "@laganda/shared";
import { BackLink, foldClass, openerClass, RowLink } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { ClubNoteFields, opsFormats } from "../../../../../components/ops.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { PlainText, SupportMessages, SupportSection } from "../../../../../components/support.tsx";
import { getOpsSupportCase } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ caseId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

/** What an action answers with (ops-actions.ts). */
const DONE = ["taken", "answered", "noted", "closed"] as const;

export async function generateMetadata() {
  return { title: (await getTranslations())("ops.support.title") };
}

/** Both texts of the logs, filled in: they can be changed, and the club reads the second. */
async function LogTexts({ about }: { about: "take" | "answer" | "close" }) {
  const t = await getTranslations("ops.support");
  return (
    <details>
      <summary className={foldClass}>{t("logTitle")}</summary>
      <div className="mt-2 space-y-3">
        <ClubNoteFields
          defaults={{
            reason: t(`defaults.${about}Reason`),
            explanation: t(`defaults.${about}Told`),
          }}
        />
      </div>
    </details>
  );
}

export default async function OpsSupportCasePage({ params, searchParams }: Props) {
  const [{ caseId }, query] = await Promise.all([params, searchParams]);
  const [t, format, c] = await Promise.all([
    getTranslations(),
    opsFormats(),
    getOpsSupportCase(caseId),
  ]);
  if (!c) forbidden();
  const done = DONE.find((d) => d === query.done);
  const closed = c.status === "closed";
  const id = <input type="hidden" name="caseId" value={c.id} />;
  const handler = c.mine ? t("ops.support.mine") : (c.handler ?? t("ops.support.nobody"));
  return (
    <div className="space-y-6" data-testid="ops-support-case-page" data-status={c.status}>
      <BackLink href="/ops/support">{t("ops.support.title")}</BackLink>
      <PageHeading helpTopic="ops.support" className="break-words text-2xl font-semibold">
        {c.subject ?? t("support.untitled")}
      </PageHeading>
      <FormError code={query.error} />
      {done ? <Notice>{t(`ops.support.done.${done}`)}</Notice> : null}
      <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-3">
        {[
          [t("ops.support.club"), c.clubName],
          [t("ops.support.status"), t(`ops.support.statuses.${c.status}`)],
          [t("ops.support.handler"), handler],
          ...(c.page ? [[t("support.case.page"), c.page]] : []),
          [t("support.case.version"), c.version],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted">{label}</dt>
            <dd className="break-words">{value}</dd>
          </div>
        ))}
      </dl>
      <SupportMessages messages={c.messages} us={t("ops.support.theirs")} />
      <p className="max-w-prose text-xs text-muted">{t("ops.support.plain")}</p>

      {!closed && !c.mine ? (
        <ActionForm action="ops-support-take" className="space-y-3" testId="ops-support-take">
          {id}
          {c.handler ? (
            <p className="max-w-prose text-sm">
              {t("ops.support.takeOverHelp", { handler: c.handler })}
            </p>
          ) : null}
          <LogTexts about="take" />
          <button type="submit" className={buttonClass}>
            {t(c.handler ? "ops.support.takeOver" : "ops.support.take")}
          </button>
        </ActionForm>
      ) : null}
      {!closed && c.mine ? (
        <ActionForm
          action="ops-support-answer"
          className="max-w-prose space-y-3"
          testId="ops-support-answer"
        >
          {id}
          <label className="block space-y-1">
            <span className="block text-sm font-medium">{t("ops.support.reply")}</span>
            <textarea
              name="body"
              required
              rows={5}
              maxLength={SUPPORT_BODY_MAX}
              className={inputClass}
            />
          </label>
          <LogTexts about="answer" />
          <button type="submit" className={buttonClass}>
            {t("ops.support.send")}
          </button>
        </ActionForm>
      ) : null}

      <SupportSection id="ops-support-access" title={t("ops.support.access.title")}>
        {!c.accessUntil ? (
          <p className="max-w-prose text-sm">{t("ops.support.access.none")}</p>
        ) : !c.mine ? (
          <p className="max-w-prose text-sm">{t("ops.support.access.notYours")}</p>
        ) : (
          <>
            <p className="max-w-prose text-sm" data-testid="ops-support-access-open">
              {t("ops.support.access.open", { until: format.time(c.accessUntil) })}
            </p>
            <ul className="divide-y divide-border">
              {SUPPORT_VIEWS.map((view) => (
                <li key={view}>
                  <RowLink href={`/ops/support/${c.id}/${view}`} data-testid={`view-${view}`}>
                    {t(`ops.support.views.${view}`)}
                  </RowLink>
                </li>
              ))}
            </ul>
          </>
        )}
      </SupportSection>

      <SupportSection id="ops-support-notes" title={t("ops.support.notes.title")}>
        <p className="text-sm text-muted">{t("ops.support.notes.help")}</p>
        {c.notes.length === 0 ? (
          <p className="text-sm">{t("ops.support.notes.none")}</p>
        ) : (
          <ul className="max-w-prose space-y-3">
            {c.notes.map((n) => (
              <li key={n.id} data-testid="ops-support-note">
                <p className="text-sm text-muted">
                  {[n.by ?? t("ops.log.someone"), format.time(n.at)].join(" · ")}
                </p>
                <PlainText>{n.body ?? t("support.untitled")}</PlainText>
              </li>
            ))}
          </ul>
        )}
        <ActionForm action="ops-support-note" className="max-w-prose space-y-2">
          {id}
          <label className="block space-y-1">
            <span className="block text-sm font-medium">{t("ops.support.notes.label")}</span>
            <textarea
              name="body"
              required
              rows={3}
              maxLength={SUPPORT_BODY_MAX}
              className={inputClass}
            />
          </label>
          <button type="submit" className={secondaryButtonClass}>
            {t("ops.support.notes.add")}
          </button>
        </ActionForm>
      </SupportSection>

      {!closed && c.mine ? (
        <details data-testid="ops-support-close">
          <summary className={openerClass}>{t("ops.support.close")}</summary>
          <ActionForm action="ops-support-close" className="mt-3 space-y-3">
            {id}
            <ClubNoteFields
              defaults={{
                reason: t("ops.support.defaults.closeReason"),
                explanation: t("ops.support.defaults.closeTold"),
              }}
            />
            <button type="submit" className={secondaryButtonClass}>
              {t("ops.support.close")}
            </button>
          </ActionForm>
        </details>
      ) : null}
    </div>
  );
}
