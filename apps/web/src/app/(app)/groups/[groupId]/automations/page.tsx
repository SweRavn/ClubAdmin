// SPDX-License-Identifier: AGPL-3.0-only
// A group's automations (P3.10, ADR 0066): those its leaders installed for
// the group alone, each switched on or off with one tap, and what they can
// add. For group.automations.manage.
import { forbidden } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { AutomationList } from "../../../../../components/automation-pages.tsx";
import { localized, triggerName } from "../../../../../components/automations.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getGroup, getGroupApplets, getGroupAutomations } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("automations.title") };
}

export default async function GroupAutomationsPage({ params, searchParams }: Props) {
  const [{ groupId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const group = await getGroup(groupId);
  if (!group.canManageAutomations) forbidden();
  const [installed, applets] = await Promise.all([
    getGroupAutomations(group.id),
    getGroupApplets(group.id),
  ]);
  return (
    <div className="space-y-6" data-testid="group-automations">
      <div className="space-y-1">
        <p className="text-sm text-muted">
          <a href={`/groups/${group.id}`} className="underline">
            {group.name}
          </a>
        </p>
        <PageHeading helpTopic="automations.group">{t("automations.title")}</PageHeading>
        <p className="max-w-prose text-sm text-muted">{t("automations.group.intro")}</p>
      </div>
      <FormError code={query.error} />
      {installed.items.length === 0 ? (
        <p className="text-muted" data-testid="automations-empty">
          {t("automations.group.empty")}
        </p>
      ) : (
        <AutomationList
          place={{ clubId: group.clubId, groupId: group.id }}
          items={installed.items}
        />
      )}
      <section className="space-y-2" aria-labelledby="group-automations-add">
        <h2 id="group-automations-add" className="text-lg font-semibold">
          {t("automations.group.add")}
        </h2>
        {applets.items.length === 0 ? (
          <p className="text-sm text-muted">{t("automations.group.nothing")}</p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {applets.items.map((a) => (
              <li key={a.id} className="p-3" data-testid="group-applet" data-applet-key={a.key}>
                <a
                  href={`/groups/${group.id}/automations/new/${a.id}`}
                  className="font-medium text-accent underline-offset-2 hover:underline"
                >
                  {localized(a.name, locale)}
                </a>
                <p className="text-sm">{localized(a.description, locale)}</p>
                <p className="text-sm text-muted">{triggerName(t, a.trigger)}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
