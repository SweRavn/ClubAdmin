// SPDX-License-Identifier: AGPL-3.0-only
// One of a group's automations (P3.10, ADR 0066): the switch, its settings,
// "Testa", its runs and removing it. For group.automations.manage.
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { AutomationDetail } from "../../../../../../components/automation-pages.tsx";
import {
  getClub,
  getGroup,
  getGroupApplets,
  getGroupAutomation,
  getGroupAutomationRuns,
} from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string; automationId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("automations.title") };
}

export default async function GroupAutomationPage({ params, searchParams }: Props) {
  const [{ groupId, automationId }, query, t] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
  ]);
  const group = await getGroup(groupId);
  if (!group.canManageAutomations) forbidden();
  const cursor = typeof query.cursor === "string" ? query.cursor : null;
  const [automation, runs, applets, club] = await Promise.all([
    getGroupAutomation(group.id, automationId),
    getGroupAutomationRuns(group.id, automationId, cursor),
    getGroupApplets(group.id),
    getClub(group.clubId),
  ]);
  const applet = applets.items.find((a) => a.id === automation.applet.id);
  return (
    <div className="space-y-6" data-testid="automation-detail">
      <p className="text-sm">
        <a href={`/groups/${group.id}/automations`} className="text-accent underline">
          {t("automations.group.back")}
        </a>
      </p>
      <AutomationDetail
        helpTopic="automations.group"
        place={{ clubId: group.clubId, groupId: group.id }}
        clubName={club.name}
        automation={automation}
        manifest={applet?.manifest ?? null}
        newer={
          applet && automation.updateAvailable
            ? { id: applet.versionId, version: applet.latestVersion }
            : undefined
        }
        runs={runs}
        query={query}
      />
    </div>
  );
}
