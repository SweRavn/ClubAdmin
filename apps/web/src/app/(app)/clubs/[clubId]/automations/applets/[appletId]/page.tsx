// SPDX-License-Identifier: AGPL-3.0-only
// One of the club's own applets (P3.18): what it does, its status (private,
// offered, approved, rejected with the reviewer's note, withdrawn,
// blocked), offering it to the catalogue or taking it back, installing it
// and a new version in the editor (one offered is reviewed again).
import { enumKey } from "@laganda/i18n";
import { notFound } from "next/navigation";
import { getLocale, getTranslations } from "next-intl/server";

import { ActionForm, secondaryButtonClass } from "../../../../../../../components/action-form.tsx";
import { AppletEditor } from "../../../../../../../components/applet-editor.tsx";
import {
  automationAccess,
  LinkButton,
  localized,
  ManifestView,
} from "../../../../../../../components/automations.tsx";
import { FormError, Notice } from "../../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import { getClubApplet } from "../../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string; appletId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("automations.own.title") };
}

const NOTICES = ["saved", "submitted", "withdrawn"] as const;

export default async function OwnAppletPage({ params, searchParams }: Props) {
  const [{ clubId, appletId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const { club, manage } = await automationAccess(clubId);
  if (!manage) notFound();
  const applet = await getClubApplet(club.id, appletId);
  if (applet.publisher?.clubId !== club.id) notFound();
  const notice = NOTICES.find((n) => query[n] === "1");
  const hidden = (
    <>
      <input type="hidden" name="clubId" value={club.id} />
      <input type="hidden" name="appletId" value={applet.id} />
    </>
  );
  const canSubmit = ["private", "rejected", "withdrawn"].includes(applet.status);
  const canWithdraw = ["submitted", "approved"].includes(applet.status);

  return (
    <div className="space-y-6" data-testid="own-applet-detail">
      <p className="text-sm">
        <a href={`/clubs/${club.id}/automations/applets`} className="text-accent underline">
          {t("automations.own.title")}
        </a>
      </p>
      <div>
        <PageHeading helpTopic="automations.build">{localized(applet.name, locale)}</PageHeading>
        <p className="text-sm text-muted" data-testid="own-applet-status">
          {t(enumKey("automations.appletStatus", applet.status))} ·{" "}
          {t("automations.version", { version: applet.latestVersion })}
        </p>
      </div>
      {notice ? <Notice>{t(`automations.own.notices.${notice}`)}</Notice> : null}
      <FormError code={query.error} />
      {applet.reviewNote ? (
        <p className="rounded-md border border-border p-3 text-sm" data-testid="review-note">
          {t("automations.own.reviewNote", { note: applet.reviewNote })}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {applet.status !== "blocked" ? (
          <LinkButton
            href={`/clubs/${club.id}/automations/catalogue/${applet.id}`}
            testId="own-applet-install"
          >
            {t("automations.catalogue.installButton")}
          </LinkButton>
        ) : null}
        {canSubmit ? (
          <ActionForm action="submit-applet">
            {hidden}
            <button type="submit" className={secondaryButtonClass} data-testid="applet-submit">
              {t("automations.own.submit")}
            </button>
          </ActionForm>
        ) : null}
        {canWithdraw ? (
          <ActionForm action="withdraw-applet">
            {hidden}
            <button type="submit" className={secondaryButtonClass} data-testid="applet-withdraw">
              {t("automations.own.withdraw")}
            </button>
          </ActionForm>
        ) : null}
      </div>
      <p className="text-sm text-muted">{t("automations.own.submitHelp")}</p>
      <section className="rounded-lg border border-border p-4">
        <ManifestView manifest={applet.manifest} />
      </section>
      {applet.status !== "blocked" ? (
        <section className="space-y-3" aria-labelledby="new-version">
          <h2 id="new-version" className="text-lg font-semibold">
            {t("automations.own.newVersion")}
          </h2>
          <AppletEditor
            clubId={club.id}
            clubName={club.name}
            appletId={applet.id}
            manifest={applet.manifest}
            defaultKey={applet.key}
          />
        </section>
      ) : null}
    </div>
  );
}
