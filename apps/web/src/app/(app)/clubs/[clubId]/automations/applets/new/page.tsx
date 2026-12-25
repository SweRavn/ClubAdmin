// SPDX-License-Identifier: AGPL-3.0-only
// "Bygg en egen" (P3.18): the editor for a new applet of the club's, saved
// as private (the club can install it at once and offer it later).
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { AppletEditor } from "../../../../../../../components/applet-editor.tsx";
import { automationAccess } from "../../../../../../../components/automations.tsx";
import { FormError } from "../../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("automations.editor.newTitle") };
}

export default async function NewAppletPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const { club, manage } = await automationAccess(clubId);
  if (!manage) notFound();
  // A key of the club's that is not taken yet (the API refuses one that is).
  const defaultKey = `club${club.id.replaceAll("-", "").slice(-8)}.automation-${Date.now().toString(36)}`;
  return (
    <div className="space-y-6" data-testid="applet-new-page">
      <p className="text-sm">
        <a href={`/clubs/${club.id}/automations/applets`} className="text-accent underline">
          {t("automations.own.title")}
        </a>
      </p>
      <div>
        <PageHeading helpTopic="automations.build">{t("automations.editor.newTitle")}</PageHeading>
        <p className="mt-1 max-w-prose text-sm text-muted">{t("automations.editor.intro")}</p>
      </div>
      <FormError code={query.error} />
      <AppletEditor clubId={club.id} clubName={club.name} defaultKey={defaultKey} />
    </div>
  );
}
