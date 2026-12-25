// SPDX-License-Identifier: AGPL-3.0-only
// "Dela med andra föreningar" (P3.13 part C, ADR 0078): who sees it, what
// they may do with it, and the item as they will see it. One page and one
// button; what is shared is the version shown here.
import { enumKey } from "@laganda/i18n";
import { licencesFor, trainingLicenceKey, trainingLicenceUrl } from "@laganda/shared";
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
  const ownParts = version.blocks.some((b) => b.exercise && !b.exercise.shared);
  return (
    <div className="max-w-3xl space-y-6" data-testid="training-share-page">
      <p className="text-sm">
        <a href={path} className="text-accent underline">
          {item.title}
        </a>
      </p>
      <PageHeading helpTopic="training.share">{t("training.share.title")}</PageHeading>
      <FormError code={query.error} />
      <ActionForm action="training-share" className="space-y-6" testId="training-share-form">
        <input type="hidden" name="clubId" value={clubId} />
        <input type="hidden" name="itemId" value={itemId} />
        <input type="hidden" name="ifVersion" value={item.versionId} />
        <Step number={1} title={t("training.share.whoTitle")}>
          <p className="max-w-prose">{t("training.share.who")}</p>
          <p className="max-w-prose">{t("training.share.credit", { club: club.name })}</p>
          {ownParts ? <p className="max-w-prose">{t("training.share.parts")}</p> : null}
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
                          <a
                            href={terms}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="underline"
                          >
                            {licenceShort(t, licence)}
                          </a>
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
          {(["confirmRights", "confirmNoPeople"] as const).map((name) => (
            <label key={name} className="flex items-start gap-2">
              <input
                type="checkbox"
                name={name}
                value="1"
                required
                className="mt-1"
                data-testid={`training-share-${name}`}
              />
              <span className="max-w-prose">
                {t(name === "confirmRights" ? "training.share.rights" : "training.share.noPeople")}
              </span>
            </label>
          ))}
        </Step>
        <button type="submit" className={buttonClass} data-testid="training-share">
          {t("training.share.submit")}
        </button>
      </ActionForm>
    </div>
  );
}
