// SPDX-License-Identifier: AGPL-3.0-only
// Adding an automation for one group (P3.10, ADR 0066): what the applet
// does, its settings, and that it sends in the leader's name. For
// group.automations.manage.
import { forbidden, notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
} from "../../../../../../../components/action-form.tsx";
import { ParameterFields } from "../../../../../../../components/automation-fields.tsx";
import { PlaceFields } from "../../../../../../../components/automation-pages.tsx";
import { localized, ManifestView } from "../../../../../../../components/automations.tsx";
import { FormError } from "../../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import { getClub, getGroup, getGroupApplets } from "../../../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string; appletId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("automations.group.add") };
}

export default async function InstallForGroupPage({ params, searchParams }: Props) {
  const [{ groupId, appletId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const group = await getGroup(groupId);
  if (!group.canManageAutomations) forbidden();
  const [{ items }, club] = await Promise.all([getGroupApplets(group.id), getClub(group.clubId)]);
  const applet = items.find((a) => a.id === appletId);
  if (!applet) notFound();
  const name = localized(applet.name, locale);
  return (
    <div className="space-y-6" data-testid="group-applet-detail">
      <p className="text-sm">
        <a href={`/groups/${group.id}/automations`} className="text-accent underline">
          {t("automations.group.back")}
        </a>
      </p>
      <div>
        <PageHeading helpTopic="automations.group">{name}</PageHeading>
        <p className="mt-1 max-w-prose">{localized(applet.description, locale)}</p>
        <p className="text-sm text-muted">
          {applet.publisher
            ? t("automations.publisher", { club: applet.publisher.name })
            : t("automations.official")}
          {" · "}
          {t("automations.forGroup", { group: group.name })}
        </p>
      </div>
      <FormError code={query.error} />
      <section className="rounded-lg border border-border p-4">
        <ManifestView manifest={applet.manifest} />
      </section>
      <ActionForm action="install-automation" className="space-y-4" testId="install-form" guard>
        <PlaceFields place={{ clubId: group.clubId, groupId: group.id }} />
        <input type="hidden" name="appletVersionId" value={applet.versionId} />
        <label className="block space-y-1">
          <span className="block text-sm font-medium">{t("automations.name")}</span>
          <input name="name" defaultValue={name} maxLength={80} className={inputClass} />
        </label>
        <ParameterFields
          clubId={group.clubId}
          clubName={club.name}
          manifest={applet.manifest}
          values={{}}
          group
        />
        <p className="max-w-prose text-sm text-muted">{t("automations.group.runAsYou")}</p>
        <button type="submit" className={buttonClass} data-testid="install-submit">
          {t("automations.group.add")}
        </button>
      </ActionForm>
    </div>
  );
}
