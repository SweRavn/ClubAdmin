// SPDX-License-Identifier: AGPL-3.0-only
// One installed automation (P3.18, ADR 0066): its sentence and state, the
// switch (one tap, ADR 0055), its settings (the applet's parameters, texts
// with the variables menu and a preview beside them), the steps as they
// would read for the caller in each language, "Testa" (sent to the caller
// only), moving to a newer version, the run log (a large run waits for
// "Skicka ändå") and removing it. For club.automations.manage.
import { enumKey } from "@laganda/i18n";
import { AUTOMATION_LOCALES, type AutomationPreview } from "@laganda/shared";
import { PersonName } from "@laganda/ui";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../components/action-form.tsx";
import { ParameterFields } from "../../../../../../components/automation-fields.tsx";
import {
  actionName,
  automationAccess,
  automationSentence,
  AutomationState,
  reasonText,
  RunLog,
} from "../../../../../../components/automations.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import {
  getAutomation,
  getAutomationPreview,
  getAutomationRuns,
  getClubApplet,
} from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string; automationId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("automations.title") };
}

const NOTICES = ["created", "saved", "updated", "tested", "confirmed"] as const;

export default async function AutomationPage({ params, searchParams }: Props) {
  const [{ clubId, automationId }, query, t] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
  ]);
  const { club, manage } = await automationAccess(clubId);
  if (!manage) notFound();
  const cursor = typeof query.cursor === "string" ? query.cursor : null;
  const a = await getAutomation(club.id, automationId);
  const [applet, runs, ...previews] = await Promise.all([
    getClubApplet(club.id, a.applet.id),
    getAutomationRuns(club.id, a.id, cursor),
    ...AUTOMATION_LOCALES.map((locale) => getAutomationPreview(club.id, a.id, { locale })),
  ]);
  const newer = a.updateAvailable
    ? applet.versions.find((v) => v.version === a.updateAvailable)
    : undefined;
  const protectedLabel = t("protected.tooltip");
  const notice = NOTICES.find((n) => query[n] === "1");
  const hidden = (
    <>
      <input type="hidden" name="clubId" value={club.id} />
      <input type="hidden" name="automationId" value={a.id} />
    </>
  );
  const base = `/clubs/${club.id}/automations/${a.id}`;

  return (
    <div className="space-y-6" data-testid="automation-detail">
      <p className="text-sm">
        <a href={`/clubs/${club.id}/automations`} className="text-accent underline">
          {t("automations.title")}
        </a>
      </p>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <PageHeading
            helpTopic="automations.club"
            className="text-2xl font-semibold"
            data-testid="automation-title"
          >
            {automationSentence(t, a.trigger, a.name)}
          </PageHeading>
          <p className="text-sm text-muted">
            <AutomationState automation={a} />
            {a.runAs ? (
              <>
                {" · "}
                {t("automations.runAs")}{" "}
                <PersonName person={a.runAs} protectedLabel={protectedLabel} />
              </>
            ) : null}
            {" · "}
            {a.applet.official
              ? t("automations.official")
              : t("automations.version", { version: a.applet.version })}
          </p>
        </div>
        <ActionForm action="set-automation-enabled">
          {hidden}
          <input type="hidden" name="enabled" value={a.enabled ? "false" : "true"} />
          <button
            type="submit"
            role="switch"
            aria-checked={a.enabled}
            aria-label={
              a.enabled
                ? t("automations.turnOff", { name: a.name })
                : t("automations.turnOn", { name: a.name })
            }
            className={secondaryButtonClass}
            data-testid="automation-toggle"
          >
            {a.enabled ? t("automations.on") : t("automations.off")}
          </button>
        </ActionForm>
      </div>
      {notice ? <Notice>{t(`automations.notices.${notice}`)}</Notice> : null}
      <FormError code={query.error} />
      {a.pausedReason ? (
        <p
          className="rounded-md border border-border p-3 text-sm"
          data-testid="automation-paused-help"
        >
          {t("automations.pausedHelp", { reason: reasonText(t, a.pausedReason) })}
        </p>
      ) : null}
      {newer ? (
        <ActionForm
          action="update-automation-version"
          className="flex flex-wrap items-center gap-3"
        >
          {hidden}
          <input type="hidden" name="appletVersionId" value={newer.id} />
          <span className="text-sm">
            {t("automations.updateAvailable", { version: newer.version })}
          </span>
          <button type="submit" className={secondaryButtonClass} data-testid="automation-update">
            {t("automations.updateTo", { version: newer.version })}
          </button>
        </ActionForm>
      ) : null}

      <section className="space-y-3" aria-labelledby="automation-settings">
        <h2 id="automation-settings" className="text-lg font-semibold">
          {t("automations.parameters")}
        </h2>
        <ActionForm
          action="save-automation"
          className="space-y-4"
          testId="automation-settings-form"
          guard
        >
          {hidden}
          <label className="block space-y-1">
            <span className="block text-sm font-medium">{t("automations.name")}</span>
            <input name="name" defaultValue={a.name} maxLength={80} className={inputClass} />
          </label>
          <ParameterFields
            clubId={club.id}
            clubName={club.name}
            manifest={applet.manifest}
            values={a.parameters}
          />
          <button type="submit" className={buttonClass} data-testid="automation-save">
            {t("automations.save")}
          </button>
        </ActionForm>
      </section>

      <section className="space-y-3" aria-labelledby="automation-preview">
        <h2 id="automation-preview" className="text-lg font-semibold">
          {t("automations.preview")}
        </h2>
        <p className="text-sm text-muted">{t("automations.previewIntro")}</p>
        <div className="grid gap-3 md:grid-cols-3" data-testid="automation-previews">
          {AUTOMATION_LOCALES.map((locale, i) => {
            const result = previews[i] as
              { ok: true; value: AutomationPreview } | { ok: false; code: string };
            return (
              <div
                key={locale}
                className="space-y-2 rounded-md bg-surface p-3 text-sm"
                lang={locale}
              >
                <p className="text-xs font-medium text-muted">
                  {t(enumKey("automations.languages", locale))}
                </p>
                {result.ok ? (
                  result.value.steps
                    .filter((s) => s.action !== "wait")
                    .map((s) => (
                      <div key={s.index} data-testid={`automation-preview-${locale}`}>
                        <p className="text-xs text-muted">{actionName(t, s.action)}</p>
                        {!s.enabled ? (
                          <p className="text-muted">{t("automations.stepOff")}</p>
                        ) : null}
                        {s.title ? <p className="font-medium">{s.title}</p> : null}
                        {s.body ? <p className="whitespace-pre-wrap">{s.body}</p> : null}
                        {s.skipped ? (
                          <p className="text-muted">{reasonText(t, s.skipped)}</p>
                        ) : null}
                      </div>
                    ))
                ) : (
                  <p className="text-muted">{t(enumKey("joinErrors", result.code))}</p>
                )}
              </div>
            );
          })}
        </div>
        <ActionForm action="test-automation">
          {hidden}
          <button type="submit" className={secondaryButtonClass} data-testid="automation-test">
            {t("automations.test")}
          </button>
        </ActionForm>
      </section>

      <section className="space-y-3" aria-labelledby="automation-runs">
        <h2 id="automation-runs" className="text-lg font-semibold">
          {t("automations.runs")}
        </h2>
        <p className="text-sm text-muted">{t("automations.runsIntro")}</p>
        <RunLog
          runs={runs.items}
          confirm={(runId) => (
            <ActionForm action="confirm-automation-run">
              {hidden}
              <input type="hidden" name="runId" value={runId} />
              <button
                type="submit"
                className={secondaryButtonClass}
                data-testid="automation-confirm"
              >
                {t("automations.run.confirm")}
              </button>
            </ActionForm>
          )}
        />
        {runs.nextCursor ? (
          <a href={`${base}?cursor=${runs.nextCursor}`} className="text-sm text-accent underline">
            {t("automations.olderRuns")}
          </a>
        ) : null}
      </section>

      <section className="space-y-2" aria-labelledby="automation-remove">
        <h2 id="automation-remove" className="text-lg font-semibold">
          {t("automations.remove")}
        </h2>
        <p className="text-sm text-muted">{t("automations.removeHelp")}</p>
        <ActionForm action="remove-automation">
          {hidden}
          <button type="submit" className={secondaryButtonClass} data-testid="automation-remove">
            {t("automations.remove")}
          </button>
        </ActionForm>
      </section>
    </div>
  );
}
