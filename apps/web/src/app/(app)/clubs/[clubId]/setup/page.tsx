// SPDX-License-Identifier: AGPL-3.0-only
// The guide for new clubs (ADR 0087): its steps and how far the club has
// come. Where someone lands who just created a club, and what the club page
// leads its administrators to until it is finished or hidden.
import { CLUB_SETUP_STEPS } from "@laganda/shared";
import { LinkButton, quietButtonClass, RowLink } from "@laganda/ui/links";
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm } from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { SecondFactorNotice } from "../../../../../components/second-factor-notice.tsx";
import { UndeliveredEmails } from "../../../../../components/undelivered-emails.tsx";
import { getClub, getClubSetup } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("clubSetup.title") };
}

export default async function ClubSetupPage({ params, searchParams }: Props) {
  const [{ clubId }, query] = await Promise.all([params, searchParams]);
  const [t, club, setup] = await Promise.all([
    getTranslations(),
    getClub(clubId),
    getClubSetup(clubId),
  ]);
  if (!setup) forbidden();
  const base = `/clubs/${club.id}/setup`;
  const next = CLUB_SETUP_STEPS.find((s) => !setup.done.includes(s)) ?? CLUB_SETUP_STEPS[0];
  return (
    <div className="max-w-2xl space-y-6" data-testid="club-setup">
      <div className="space-y-2">
        <PageHeading helpTopic="club.setup">{t("clubSetup.title")}</PageHeading>
        {query.created ? <Notice>{t("club.created")}</Notice> : null}
        <UndeliveredEmails flag={query.undelivered} />
        <FormError code={query.error} />
        <p className="max-w-prose">{t("clubSetup.intro")}</p>
        <p className="max-w-prose text-sm text-muted">{t("clubSetup.shared")}</p>
        <SecondFactorNotice about="club-setup" />
      </div>
      <p className="flex flex-wrap items-center gap-3">
        <LinkButton href={`${base}/${next}`} look="primary" data-testid="setup-continue">
          {t(setup.done.length > 0 ? "clubSetup.continue" : "clubSetup.start")}
        </LinkButton>
        <span className="text-sm text-muted" data-testid="setup-progress">
          {t("clubSetup.progress", { done: setup.done.length, total: CLUB_SETUP_STEPS.length })}
        </span>
      </p>
      <ol className="divide-y divide-border rounded-lg border border-border bg-raised">
        {CLUB_SETUP_STEPS.map((step, index) => (
          <li key={step} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 p-3">
            <span className="w-5 text-right text-muted">{index + 1}</span>
            <span className="min-w-0 flex-1">
              <RowLink href={`${base}/${step}`} data-testid={`setup-step-${step}`}>
                {t(`clubSetup.steps.${step}.title`)}
              </RowLink>
              <span className="block text-sm text-muted">{t(`clubSetup.steps.${step}.short`)}</span>
            </span>
            {setup.done.includes(step) ? (
              <span
                className="rounded bg-accent-soft px-2 py-0.5 text-xs"
                data-testid={`setup-done-${step}`}
              >
                {t("clubSetup.done")}
              </span>
            ) : null}
          </li>
        ))}
      </ol>
      {setup.state === "open" ? (
        <ActionForm action="club-setup-state" testId="setup-dismiss">
          <input type="hidden" name="clubId" value={club.id} />
          <input type="hidden" name="state" value="dismissed" />
          <button type="submit" className={quietButtonClass}>
            {t("clubSetup.dismiss")}
          </button>
          <span className="ml-2 text-sm text-muted">{t("clubSetup.dismissHint")}</span>
        </ActionForm>
      ) : null}
    </div>
  );
}
