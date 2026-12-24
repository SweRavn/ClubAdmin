// SPDX-License-Identifier: AGPL-3.0-only
// An applet from the catalogue (P3.18): what it does when (När / Om / Gör,
// its texts in every language) and the form to install it with its
// settings. Installing runs it as the installer, whose permissions it needs.
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
} from "../../../../../../../components/action-form.tsx";
import { ParameterFields } from "../../../../../../../components/automation-fields.tsx";
import {
  automationAccess,
  localized,
  ManifestView,
} from "../../../../../../../components/automations.tsx";
import { FormError } from "../../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import { getAutomations, getClubApplet } from "../../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string; appletId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("automations.catalogue.title") };
}

export default async function CatalogueAppletPage({ params, searchParams }: Props) {
  const [{ clubId, appletId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const { club, manage } = await automationAccess(clubId);
  if (!manage) notFound();
  const [applet, installed] = await Promise.all([
    getClubApplet(club.id, appletId),
    getAutomations(club.id),
  ]);
  const latest = applet.versions[0];
  const already = installed.items.filter((i) => i.applet.id === applet.id);
  const name = localized(applet.name, locale);

  return (
    <div className="space-y-6" data-testid="catalogue-applet-detail">
      <p className="text-sm">
        <a href={`/clubs/${club.id}/automations/catalogue`} className="text-accent underline">
          {t("automations.catalogue.title")}
        </a>
      </p>
      <div>
        <PageHeading helpTopic="automations.club">{name}</PageHeading>
        <p className="mt-1 max-w-prose">{localized(applet.description, locale)}</p>
        <p className="text-sm text-muted">
          {applet.publisher
            ? t("automations.publisher", { club: applet.publisher.name })
            : t("automations.official")}
          {" · "}
          {t("automations.version", { version: applet.latestVersion })}
        </p>
      </div>
      <FormError code={query.error} />
      {already.length > 0 ? (
        <p className="text-sm" data-testid="catalogue-already">
          {t("automations.catalogue.alreadyInstalled")}{" "}
          {already.map((i) => (
            <a
              key={i.id}
              href={`/clubs/${club.id}/automations/${i.id}`}
              className="text-accent underline"
            >
              {i.name}
            </a>
          ))}
        </p>
      ) : null}
      <section className="rounded-lg border border-border p-4">
        <ManifestView manifest={applet.manifest} />
      </section>
      {latest && applet.status !== "blocked" ? (
        <section className="space-y-3" aria-labelledby="install">
          <h2 id="install" className="text-lg font-semibold">
            {t("automations.catalogue.install")}
          </h2>
          <p className="text-sm text-muted">{t("automations.catalogue.installHelp")}</p>
          <ActionForm action="install-automation" className="space-y-4" testId="install-form" guard>
            <input type="hidden" name="clubId" value={club.id} />
            <input type="hidden" name="appletVersionId" value={latest.id} />
            <label className="block space-y-1">
              <span className="block text-sm font-medium">{t("automations.name")}</span>
              <input name="name" defaultValue={name} maxLength={80} className={inputClass} />
            </label>
            <ParameterFields
              clubId={club.id}
              clubName={club.name}
              manifest={applet.manifest}
              values={{}}
            />
            <button type="submit" className={buttonClass} data-testid="install-submit">
              {t("automations.catalogue.installButton")}
            </button>
          </ActionForm>
        </section>
      ) : null}
    </div>
  );
}
