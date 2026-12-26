// SPDX-License-Identifier: AGPL-3.0-only
// Administration → Automatiseringar (P3.18, ADR 0066): the club's installed
// automations as sentences ("När en ny medlem går med → Välkommen till
// föreningen"), each switched on or off with one tap (ADR 0055), its state
// (paused with the reason) and when it last ran. For
// club.automations.manage; the catalogue and the club's own applets are
// the other tabs.
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { AutomationList } from "../../../../../components/automation-pages.tsx";
import { automationAccess, AutomationsNav } from "../../../../../components/automations.tsx";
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
  const [{ clubId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const { club, manage } = await automationAccess(clubId);
  if (!manage) notFound();
  const { items } = await getAutomations(club.id);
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
        <AutomationList place={{ clubId: club.id }} items={items} />
      )}
    </div>
  );
}
