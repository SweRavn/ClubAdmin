// SPDX-License-Identifier: AGPL-3.0-only
// "Dela med andra" (P3.13 parts C and D, ADR 0078): who sees it, what
// they may do with it, and the item as they will see it. One page and one
// button; what is shared is the version shown here.
import { enumKey } from "@laganda/i18n";
import {
  licencesFor,
  TRAINING_REACHES,
  trainingLicenceKey,
  trainingLicenceUrl,
} from "@laganda/shared";
import { BackLink, TextLink } from "@laganda/ui/links";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { ActionForm, buttonClass } from "../../../../../../../components/action-form.tsx";
import { FormError } from "../../../../../../../components/form-error.tsx";
import type { Query } from "../../../../../../../components/history-filters.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import {
  licenceShort,
  trainingFacts,
  TrainingVersionView,
} from "../../../../../../../components/training.tsx";
import { getClub, getTrainingItem } from "../../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string; itemId: string }>;
  searchParams: Promise<Query>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("training.share.title") };
}

/** What the sharer says yes to; the last one only when there are pictures. */
const CONFIRM = [
  ["confirmRights", "training.share.rights"],
  ["confirmNoNames", "training.share.noNames"],
  ["confirmPicturesShowNobody", "training.share.picturesShowNobody"],
] as const;

function Step({ number, title, children }: { number: number; title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-lg font-semibold">{`${number}. ${title}`}</h2>
      {children}
    </section>
  );
}

export default async function ShareTrainingItemPage({ params, searchParams }: Props) {
  const [{ clubId, itemId }, query, t] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
  ]);
  const [item, club] = await Promise.all([getTrainingItem(clubId, itemId), getClub(clubId)]);
  const path = `/clubs/${clubId}/training/${itemId}`;
  const { version, publication } = item;
  if (!item.canShare || item.status === "archived" || publication?.status === "hidden")
    redirect(path);
  const licences = licencesFor(version.credits);
  // As last time, else CC BY (ADR 0078 decision 4).
  const chosen = licences.find((l) => l === publication?.licence) ?? licences[0];
  const own = version.blocks.flatMap((b) => (b.exercise && !b.exercise.shared ? b.exercise : []));
  const pictured = [version, ...own].some((v) => v.pictures.length > 0);
  const reach = publication?.reach ?? "clubs";
  return (
    <div className="max-w-3xl space-y-6" data-testid="training-share-page">
      <p className="text-sm">
        <BackLink href={path}>{item.title}</BackLink>
      </p>
      <PageHeading helpTopic="training.share">{t("training.share.title")}</PageHeading>
      <FormError code={query.error} />
      <ActionForm action="training-share" className="space-y-6" testId="training-share-form">
        <input type="hidden" name="clubId" value={clubId} />
        <input type="hidden" name="itemId" value={itemId} />
        <input type="hidden" name="ifVersion" value={item.versionId} />
        <Step number={1} title={t("training.share.whoTitle")}>
          <fieldset className="space-y-3">
            <legend className="sr-only">{t("training.share.whoTitle")}</legend>
            {TRAINING_REACHES.map((value) => (
              <div key={value} className="flex items-start gap-2">
                <input
                  type="radio"
                  id={`reach-${value}`}
                  name="reach"
                  value={value}
                  required
                  defaultChecked={value === reach}
                  aria-describedby={`reach-${value}-meaning`}
                  className="mt-1"
                  data-testid={`training-reach-${value}`}
                />
                <div>
                  <label htmlFor={`reach-${value}`} className="font-medium">
                    {t(`training.share.reaches.${value}`)}
                  </label>
                  <p id={`reach-${value}-meaning`} className="max-w-prose text-sm text-muted">
                    {t(`training.share.reachMeaning.${value}`)}
                  </p>
                </div>
              </div>
            ))}
          </fieldset>
          <p className="max-w-prose">{t("training.share.who")}</p>
          <p className="max-w-prose">{t("training.share.credit", { club: club.name })}</p>
          {own.length > 0 ? <p className="max-w-prose">{t("training.share.parts")}</p> : null}
          <p className="max-w-prose text-sm text-muted">{t("training.share.later")}</p>
        </Step>
        <Step number={2} title={t("training.share.licenceTitle")}>
          {licences.length === 1 ? (
            <p className="max-w-prose text-sm">{t("training.share.alikeOnly")}</p>
          ) : null}
          <fieldset className="space-y-3">
            <legend className="sr-only">{t("training.share.licenceTitle")}</legend>
            {licences.map((licence) => {
              const key = trainingLicenceKey(licence);
              const terms = trainingLicenceUrl(licence);
              return (
                <div key={licence} className="flex items-start gap-2">
                  <input
                    type="radio"
                    id={`licence-${key}`}
                    name="licence"
                    value={licence}
                    required
                    defaultChecked={licence === chosen}
                    aria-describedby={`licence-${key}-meaning`}
                    className="mt-1"
                    data-testid={`training-licence-${key}`}
                  />
                  <div>
                    <label htmlFor={`licence-${key}`} className="font-medium">
                      {t(enumKey("training.licences", key))}
                    </label>
                    <p id={`licence-${key}-meaning`} className="max-w-prose text-sm text-muted">
                      {t(enumKey("training.licenceMeaning", key))}
                      {terms ? (
                        <>
                          {" "}
                          <TextLink href={terms} target="_blank" rel="noopener noreferrer">
                            {licenceShort(t, licence)}
                          </TextLink>
                        </>
                      ) : null}
                    </p>
                  </div>
                </div>
              );
            })}
          </fieldset>
        </Step>
        <Step number={3} title={t("training.share.confirmTitle")}>
          <p className="text-sm text-muted">{t("training.share.previewHint")}</p>
          <div
            className="space-y-3 rounded-lg border border-border p-4"
            data-testid="training-share-preview"
          >
            <h3 className="text-lg font-semibold">{item.title}</h3>
            <p className="text-sm text-muted">{trainingFacts(t, item)}</p>
            <TrainingVersionView version={version} nested />
            <p className="text-sm">{t("training.shared.by", { club: club.name })}</p>
          </div>
          {CONFIRM.filter(([name]) => pictured || name !== "confirmPicturesShowNobody").map(
            ([name, text]) => (
              <label key={name} className="flex items-start gap-2">
                <input
                  type="checkbox"
                  name={name}
                  value="1"
                  required
                  className="mt-1"
                  data-testid={`training-share-${name}`}
                />
                <span className="max-w-prose">{t(text)}</span>
              </label>
            ),
          )}
        </Step>
        <button type="submit" className={buttonClass} data-testid="training-share">
          {t("training.share.submit")}
        </button>
      </ActionForm>
    </div>
  );
}
