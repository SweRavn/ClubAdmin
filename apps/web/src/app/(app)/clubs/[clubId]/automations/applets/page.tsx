// SPDX-License-Identifier: AGPL-3.0-only
// The club's own applets (P3.18): built in the editor, private until
// offered to the catalogue, then reviewed by operators. Each with its
// status; "Bygg en egen" opens the editor.
import { enumKey } from "@laganda/i18n";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { ActionForm, secondaryButtonClass } from "../../../../../../components/action-form.tsx";
import {
  automationAccess,
  AutomationsNav,
  LinkButton,
  localized,
  triggerName,
} from "../../../../../../components/automations.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { HelpButton } from "../../../../../../components/help-button.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getClubApplets } from "../../../../../../server/data.ts";
import { FILE_AS_TEXT } from "../../../../../../server/file-fields.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("automations.own.title") };
}

export default async function OwnAppletsPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const { club, manage } = await automationAccess(clubId);
  if (!manage) notFound();
  const { items } = await getClubApplets(club.id);
  const own = items.filter((a) => a.publisher?.clubId === club.id);
  return (
    <div className="space-y-6" data-testid="own-applets">
      <div>
        <PageHeading helpTopic="automations.build">{t("automations.own.title")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("automations.own.intro")}</p>
      </div>
      <AutomationsNav clubId={club.id} current="own" />
      <FormError code={query.error} />
      <LinkButton href={`/clubs/${club.id}/automations/applets/new`} testId="applet-new">
        {t("automations.own.new")}
      </LinkButton>
      {own.length === 0 ? (
        <p className="text-muted">{t("automations.own.empty")}</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border">
          {own.map((a) => (
            <li key={a.id} className="p-3" data-testid="own-applet" data-status={a.status}>
              <a
                href={`/clubs/${club.id}/automations/applets/${a.id}`}
                className="font-medium text-accent underline-offset-2 hover:underline"
              >
                {localized(a.name, locale)}
              </a>
              <p className="text-sm text-muted">
                {triggerName(t, a.trigger)} ·{" "}
                {t("automations.version", { version: a.latestVersion })} ·{" "}
                {a.needsReview
                  ? t("automations.own.needsReview")
                  : t(enumKey("automations.appletStatus", a.status))}
              </p>
            </li>
          ))}
        </ul>
      )}
      <section className="space-y-2" aria-labelledby="applet-import">
        <h2 id="applet-import" className="text-lg font-semibold">
          {t("automations.own.importTitle")} <HelpButton topic="automations.files" />
        </h2>
        <p className="max-w-prose text-sm text-muted">{t("automations.own.importHelp")}</p>
        <ActionForm
          action="import-applet"
          className="flex flex-wrap items-end gap-3"
          testId="applet-import-form"
        >
          <input type="hidden" name="clubId" value={club.id} />
          <label className="space-y-1">
            <span className="block text-sm font-medium">{t("automations.own.importFile")}</span>
            <input
              type="file"
              name={`${FILE_AS_TEXT}manifest`}
              accept="application/json,.json"
              required
              data-testid="applet-file"
            />
          </label>
          <button type="submit" className={secondaryButtonClass} data-testid="applet-import">
            {t("automations.own.importButton")}
          </button>
        </ActionForm>
      </section>
    </div>
  );
}
