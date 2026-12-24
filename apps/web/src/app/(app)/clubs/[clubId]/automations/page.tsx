// SPDX-License-Identifier: AGPL-3.0-only
// Administration → Automatiseringar (P3.18, ADR 0066): the club's installed
// automations as sentences ("När en ny medlem går med → Välkommen till
// föreningen"), each switched on or off with one tap (ADR 0055), its state
// (paused with the reason) and when it last ran. For
// club.automations.manage; the catalogue and the club's own applets are
// the other tabs.
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { ActionForm, secondaryButtonClass } from "../../../../../components/action-form.tsx";
import {
  automationAccess,
  automationSentence,
  AutomationsNav,
  AutomationState,
} from "../../../../../components/automations.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getAutomations } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("automations.title") };
}

export default async function AutomationsPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const { club, manage } = await automationAccess(clubId);
  if (!manage) notFound();
  const { items } = await getAutomations(club.id);
  const when = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
      new Date(iso),
    );
  return (
    <div className="space-y-6" data-testid="automations">
      <div>
        <PageHeading helpTopic="automations.club">{t("automations.title")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("automations.intro")}</p>
      </div>
      <AutomationsNav clubId={club.id} current="installed" />
      <FormError code={query.error} />
      {items.length === 0 ? (
        <p className="text-muted" data-testid="automations-empty">
          {t("automations.empty")}{" "}
          <a href={`/clubs/${club.id}/automations/catalogue`} className="text-accent underline">
            {t("automations.toCatalogue")}
          </a>
        </p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {items.map((a) => (
            <li
              key={a.id}
              className="flex flex-wrap items-center gap-3 p-3"
              data-testid="automation"
              data-automation-id={a.id}
            >
              <div className="min-w-0 flex-1">
                <a
                  href={`/clubs/${club.id}/automations/${a.id}`}
                  className="font-medium text-accent underline-offset-2 hover:underline"
                  data-testid="automation-sentence"
                >
                  {automationSentence(t, a.trigger, a.name)}
                </a>
                <p className="text-sm text-muted">
                  <AutomationState automation={a} />
                  {" · "}
                  {a.lastRunAt
                    ? t("automations.lastRun", { when: when(a.lastRunAt) })
                    : t("automations.neverRun")}
                  {a.updateAvailable
                    ? ` · ${t("automations.updateAvailable", { version: a.updateAvailable })}`
                    : ""}
                </p>
              </div>
              {/* One tap (ADR 0055): the switch saves at once. */}
              <ActionForm action="set-automation-enabled">
                <input type="hidden" name="clubId" value={club.id} />
                <input type="hidden" name="automationId" value={a.id} />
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
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
