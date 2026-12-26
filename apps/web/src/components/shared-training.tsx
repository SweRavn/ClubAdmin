// SPDX-License-Identifier: AGPL-3.0-only
// What a club has shared (P3.13 part C), as others read it: from the list of
// a club's library, where it can be copied, or from a credit's link.
import type { HelpTopic } from "@laganda/help";
import { enumKey } from "@laganda/i18n";
import {
  allowsCopies,
  type SharedTrainingItem,
  type TrainingLicence,
  trainingLicenceKey,
  trainingLicenceUrl,
} from "@laganda/shared";
import { formatDateTime } from "@laganda/ui";
import { BackLink, LinkButton, TextLink } from "@laganda/ui/links";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import { ActionForm, buttonClass, secondaryButtonClass } from "./action-form.tsx";
import { FormError } from "./form-error.tsx";
import { PageHeading } from "./page-heading.tsx";
import { PrintButton } from "./print-button.tsx";
import { licenceShort, trainingFacts, TrainingVersionView } from "./training.tsx";

/** What a licence means, in everyday words, with the terms themselves a tap away. */
export async function LicenceText({ licence }: { licence: TrainingLicence }) {
  const t = await getTranslations();
  const key = trainingLicenceKey(licence);
  const terms = trainingLicenceUrl(licence);
  return (
    <p className="max-w-prose text-sm" data-testid="training-licence">
      <span className="font-medium">{t(enumKey("training.licences", key))}</span>
      {terms ? (
        <>
          {" ("}
          <TextLink href={terms} target="_blank" rel="noopener noreferrer">
            {licenceShort(t, licence)}
          </TextLink>
          {")"}
        </>
      ) : null}
    </p>
  );
}

export async function SharedTrainingView({
  item,
  helpTopic,
  clubId,
  error,
}: {
  item: SharedTrainingItem;
  /** Declared by each page, as every page does (help-topics.test.ts). */
  helpTopic: HelpTopic;
  /** The club whose library it is read from, and copied to. */
  clubId?: string;
  error?: string | string[] | undefined;
}) {
  const [t, locale, timeZone] = await Promise.all([getTranslations(), getLocale(), getTimeZone()]);
  return (
    <article className="space-y-6" data-testid="shared-training-page">
      {clubId ? (
        <p className="text-sm print:hidden">
          <BackLink href={`/clubs/${clubId}/training/shared`}>{t("training.shared.back")}</BackLink>
        </p>
      ) : null}
      <div className="space-y-1">
        <PageHeading helpTopic={helpTopic}>{item.title}</PageHeading>
        <p className="text-sm text-muted">{trainingFacts(t, item)}</p>
        <p data-testid="shared-training-publisher">
          {t("training.shared.by", { club: item.publisher })}
        </p>
        <LicenceText licence={item.licence} />
      </div>
      <FormError code={error} />
      <div className="space-y-2 print:hidden">
        <div className="flex flex-wrap items-start gap-2">
          {clubId && allowsCopies(item.licence) ? (
            <ActionForm action="training-copy-shared">
              <input type="hidden" name="clubId" value={clubId} />
              <input type="hidden" name="sharedVersionId" value={item.versionId} />
              <button type="submit" className={buttonClass} data-testid="training-copy-shared">
                {t("training.shared.copy")}
              </button>
            </ActionForm>
          ) : null}
          <PrintButton label={t("training.print")} className={secondaryButtonClass} />
        </div>
        {clubId ? (
          <p className="max-w-prose text-sm text-muted" data-testid="shared-training-hint">
            {allowsCopies(item.licence)
              ? t("training.shared.copyHint")
              : t("training.shared.noCopy", { club: item.publisher })}
          </p>
        ) : null}
      </div>
      <TrainingVersionView version={item.version} />
      <p className="text-sm text-muted">
        {t("training.shared.updated", {
          date: formatDateTime(item.version.createdAt, { locale, timeZone, dateStyle: "medium" }),
        })}
      </p>
      <p className="print:hidden">
        <LinkButton
          href={`/shared-training/${item.id}/report`}
          look="quiet"
          data-testid="training-report"
        >
          {t("training.shared.report")}
        </LinkButton>
      </p>
    </article>
  );
}
