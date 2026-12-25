// SPDX-License-Identifier: AGPL-3.0-only
// The club's own applets (P3.18): built in the editor, private until
// offered to the catalogue, then reviewed by operators. Each with its
// status; "Bygg en egen" opens the editor.
import { enumKey } from "@laganda/i18n";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  automationAccess,
  AutomationsNav,
  LinkButton,
  localized,
  triggerName,
} from "../../../../../../components/automations.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getClubApplets } from "../../../../../../server/data.ts";

type Props = { params: Promise<{ clubId: string }> };

export async function generateMetadata() {
  return { title: (await getTranslations())("automations.own.title") };
}

export default async function OwnAppletsPage({ params }: Props) {
  const [{ clubId }, t, locale] = await Promise.all([params, getTranslations(), getLocale()]);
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
                {t(enumKey("automations.appletStatus", a.status))}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
