// SPDX-License-Identifier: AGPL-3.0-only
// Installed automations, the club's or one group's (P3.18, P3.10): the list
// with a switch on each, and one with its settings, "Testa", its runs and
// removing it. The pages differ in who may open them and what they show
// around these parts.
import type { HelpTopicId } from "@laganda/help";
import type { AppletManifest, AutomationInstallation, AutomationRunPage } from "@laganda/shared";
import { PersonName } from "@laganda/ui";
import { getLocale, getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, inputClass, secondaryButtonClass } from "./action-form.tsx";
import { ParameterFields } from "./automation-fields.tsx";
import { automationSentence, AutomationState, reasonText, RunLog } from "./automations.tsx";
import { FormError, Notice } from "./form-error.tsx";
import { PageHeading } from "./page-heading.tsx";

/** Where the automations are: the club's pages, or a group's. */
export interface AutomationPlace {
  clubId: string;
  groupId?: string | undefined;
}

const pathOf = (place: AutomationPlace) =>
  place.groupId ? `/groups/${place.groupId}/automations` : `/clubs/${place.clubId}/automations`;

/** The fields that tell the form actions which pages the form belongs to. */
export function PlaceFields({ place }: { place: AutomationPlace }) {
  return place.groupId ? (
    <input type="hidden" name="groupId" value={place.groupId} />
  ) : (
    <input type="hidden" name="clubId" value={place.clubId} />
  );
}

/** Each as a sentence, switched on or off with one tap (ADR 0055). */
export async function AutomationList({
  place,
  items,
}: {
  place: AutomationPlace;
  items: readonly AutomationInstallation[];
}) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const when = (iso: string) =>
    new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
      new Date(iso),
    );
  return (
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
              href={`${pathOf(place)}/${a.id}`}
              className="font-medium text-accent underline-offset-2 hover:underline"
              data-testid="automation-sentence"
            >
              {automationSentence(t, a.trigger, a.name)}
            </a>
            <p className="text-sm text-muted">
              {a.group && !place.groupId ? (
                <span data-testid="automation-group">
                  {t("automations.forGroup", { group: a.group.name })}
                  {" · "}
                </span>
              ) : null}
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
            <PlaceFields place={place} />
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
  );
}

const NOTICES = ["created", "saved", "updated", "tested", "confirmed"] as const;

/** One installed automation; `preview` is shown before "Testa". */
export async function AutomationDetail({
  place,
  clubName,
  automation: a,
  manifest,
  newer,
  runs,
  query,
  preview,
  helpTopic,
}: {
  place: AutomationPlace;
  clubName: string;
  automation: AutomationInstallation;
  /** Null: the applet can no longer be read here; its settings are not shown. */
  manifest: AppletManifest | null;
  newer?: { id: string; version: string } | undefined;
  runs: AutomationRunPage;
  query: Record<string, string | string[] | undefined>;
  preview?: React.ReactNode;
  helpTopic: HelpTopicId;
}) {
  const t = await getTranslations();
  const protectedLabel = t("protected.tooltip");
  const notice = NOTICES.find((n) => query[n] === "1");
  const hidden = (
    <>
      <PlaceFields place={place} />
      <input type="hidden" name="automationId" value={a.id} />
    </>
  );
  return (
    <>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <PageHeading
            helpTopic={helpTopic}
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
            {a.group && !place.groupId
              ? `${t("automations.forGroup", { group: a.group.name })} · `
              : ""}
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

      {manifest ? (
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
              clubId={place.clubId}
              clubName={clubName}
              manifest={manifest}
              values={a.parameters}
              group={place.groupId !== undefined}
            />
            <button type="submit" className={buttonClass} data-testid="automation-save">
              {t("automations.save")}
            </button>
          </ActionForm>
        </section>
      ) : null}

      <section className="space-y-3">
        {preview}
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
          <a
            href={`${pathOf(place)}/${a.id}?cursor=${runs.nextCursor}`}
            className="text-sm text-accent underline"
          >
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
    </>
  );
}
