// SPDX-License-Identifier: AGPL-3.0-only
// One step of the guide for new clubs (ADR 0087), with its own address. The
// forms are those of the pages where the settings live and save at once;
// "Done" remembers the step, "Skip" is a link.
import { CLUB_SETUP_STEPS } from "@laganda/shared";
import { forbidden, notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  secondaryButtonClass,
} from "../../../../../../components/action-form.tsx";
import { ClubSetupStepContent } from "../../../../../../components/club-setup-steps.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getClub, getClubSetup } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string; step: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const stepOf = (value: string) => CLUB_SETUP_STEPS.find((s) => s === value);

export async function generateMetadata({ params }: Props) {
  const step = stepOf((await params).step);
  const t = await getTranslations();
  return { title: step ? t(`clubSetup.steps.${step}.title`) : t("clubSetup.title") };
}

export default async function ClubSetupStepPage({ params, searchParams }: Props) {
  const [{ clubId, step: name }, query] = await Promise.all([params, searchParams]);
  const step = stepOf(name);
  if (!step) notFound();
  const [t, club, setup] = await Promise.all([
    getTranslations(),
    getClub(clubId),
    getClubSetup(clubId),
  ]);
  if (!setup) forbidden();
  const base = `/clubs/${club.id}/setup`;
  const index = CLUB_SETUP_STEPS.indexOf(step);
  const next = CLUB_SETUP_STEPS[index + 1];
  const saved = ["updated", "saved", "season", "added", "created"].some((flag) => query[flag]);
  return (
    <div className="max-w-2xl space-y-6" data-testid={`setup-${step}`}>
      <div className="space-y-2">
        <p className="flex flex-wrap gap-x-3 text-sm text-muted">
          <a href={base} className="underline">
            {t("clubSetup.all")}
          </a>
          <span data-testid="setup-position">
            {t("clubSetup.step", { step: index + 1, total: CLUB_SETUP_STEPS.length })}
          </span>
          {setup.done.includes(step) ? <span>{t("clubSetup.done")}</span> : null}
        </p>
        <PageHeading helpTopic="club.setup">{t(`clubSetup.steps.${step}.title`)}</PageHeading>
        {saved && !query.error ? <Notice>{t("clubSetup.saved")}</Notice> : null}
        <FormError code={query.error} />
      </div>
      <ClubSetupStepContent step={step} club={club} />
      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
        <ActionForm action="club-setup-step">
          <input type="hidden" name="clubId" value={club.id} />
          <input type="hidden" name="step" value={step} />
          <button type="submit" className={buttonClass} data-testid="setup-next">
            {t(next ? "clubSetup.next" : "clubSetup.finish")}
          </button>
        </ActionForm>
        {next ? (
          <a href={`${base}/${next}`} className={secondaryButtonClass} data-testid="setup-skip">
            {t("clubSetup.skip")}
          </a>
        ) : null}
      </div>
    </div>
  );
}
