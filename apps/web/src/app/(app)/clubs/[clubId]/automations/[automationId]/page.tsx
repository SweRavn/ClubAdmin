// SPDX-License-Identifier: AGPL-3.0-only
// One installed automation (P3.18, ADR 0066): its sentence and state, the
// switch (one tap, ADR 0055), its settings (the applet's parameters, texts
// with the variables menu and a preview beside them), the steps as they
// would read for the caller in each language, "Testa" (sent to the caller
// only), moving to a newer version, the run log (a large run waits for
// "Skicka ändå") and removing it. For club.automations.manage.
import { enumKey } from "@laganda/i18n";
import { AUTOMATION_LOCALES, type AutomationPreview } from "@laganda/shared";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { AutomationDetail } from "../../../../../../components/automation-pages.tsx";
import {
  actionName,
  automationAccess,
  reasonText,
} from "../../../../../../components/automations.tsx";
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

  return (
    <div className="space-y-6" data-testid="automation-detail">
      <p className="text-sm">
        <a href={`/clubs/${club.id}/automations`} className="text-accent underline">
          {t("automations.title")}
        </a>
      </p>
      <AutomationDetail
        helpTopic="automations.club"
        place={{ clubId: club.id }}
        clubName={club.name}
        automation={a}
        manifest={applet.manifest}
        newer={newer}
        runs={runs}
        query={query}
        preview={
          <>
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
          </>
        }
      />
    </div>
  );
}
