// SPDX-License-Identifier: AGPL-3.0-only
// An exercise or a session as it is read (P3.13), with what the viewer may
// do with it. Printed without the buttons and the frame.
import { enumKey } from "@laganda/i18n";
import { trainingLicenceKey } from "@laganda/shared";
import { formatDateTime, personLabel } from "@laganda/ui";
import { LinkButton, RowLink } from "@laganda/ui/links";
import { getLocale, getTimeZone, getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  secondaryButtonClass,
} from "../../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { PrintButton } from "../../../../../../components/print-button.tsx";
import { trainingFacts, TrainingVersionView } from "../../../../../../components/training.tsx";
import { webConfig } from "../../../../../../server/config.ts";
import { getTrainingItem } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string; itemId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ params }: Props) {
  const { clubId, itemId } = await params;
  return { title: (await getTrainingItem(clubId, itemId)).title };
}

export default async function TrainingItemPage({ params, searchParams }: Props) {
  const [{ clubId, itemId }, query, t, locale, timeZone] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
    getTimeZone(),
  ]);
  const item = await getTrainingItem(clubId, itemId);
  const path = `/clubs/${clubId}/training`;
  const { publication } = item;
  const mayShare = item.canShare && item.status !== "archived" && publication?.status !== "hidden";
  const sharing = mayShare || publication !== undefined;
  const action = (
    name: "training-show" | "training-remove" | "training-copy" | "training-withdraw",
    label: string,
    primary = false,
  ) => (
    <ActionForm action={name}>
      <input type="hidden" name="clubId" value={clubId} />
      <input type="hidden" name="itemId" value={itemId} />
      <button
        type="submit"
        className={primary ? buttonClass : secondaryButtonClass}
        data-testid={name}
      >
        {label}
      </button>
    </ActionForm>
  );
  const operator = webConfig().OPERATOR_CONTACT_EMAIL;
  return (
    <article className="space-y-6" data-testid="training-item-page">
      <div className="space-y-1">
        <PageHeading helpTopic="training.item">{item.title}</PageHeading>
        <p className="text-sm text-muted">{trainingFacts(t, item)}</p>
        <p className="text-sm text-muted print:hidden" data-testid="training-status">
          {t(enumKey("training.statuses", item.status))}
          {item.status === "draft" ? `. ${t("training.draftHint")}` : null}
          {item.status === "archived" ? `. ${t("training.archivedHint")}` : null}
        </p>
      </div>
      <FormError code={query.error} />
      {query.saved ? <Notice>{t("training.saved")}</Notice> : null}
      {query.shared ? <Notice>{t("training.share.done")}</Notice> : null}
      <div className="flex flex-wrap items-start gap-2 print:hidden">
        {item.canEdit && item.status !== "archived" ? (
          <LinkButton href={`${path}/${itemId}/edit`} data-testid="training-edit">
            {t("training.edit")}
          </LinkButton>
        ) : null}
        {action("training-copy", t("training.copy"))}
        <PrintButton label={t("training.print")} className={secondaryButtonClass} />
        {item.canEdit && item.status === "draft"
          ? action("training-remove", t("training.delete"))
          : null}
        {item.canEdit && item.status === "club"
          ? action("training-remove", t("training.archive"))
          : null}
        {item.canEdit && item.status === "archived"
          ? action("training-show", t("training.restore"), true)
          : null}
      </div>
      {item.canEdit && item.status === "draft" ? (
        <div className="space-y-2 print:hidden">
          <p className="max-w-prose text-sm">
            {t(item.kind === "session" ? "training.showSessionHint" : "training.showHint")}
          </p>
          {action("training-show", t("training.show"), true)}
        </div>
      ) : null}
      {sharing ? (
        <section
          className="space-y-2 rounded-lg border border-border p-3 text-sm print:hidden"
          aria-label={t("training.share.title")}
          data-testid="training-publication"
        >
          {publication ? (
            <p data-testid="training-publication-status">
              {publication.status === "listed"
                ? t(publication.slug ? "training.share.statusPublic" : "training.share.status", {
                    date: formatDateTime(publication.sharedAt, {
                      locale,
                      timeZone,
                      dateStyle: "medium",
                    }),
                    licence: t(
                      enumKey("training.licences", trainingLicenceKey(publication.licence)),
                    ),
                  })
                : t(
                    publication.status === "hidden"
                      ? "training.share.hiddenStatus"
                      : "training.share.withdrawnStatus",
                  )}
            </p>
          ) : null}
          {publication?.slug ? (
            <p>
              <LinkButton href={`/training/${publication.slug}`} data-testid="training-public-link">
                {t("training.share.publicPage")}
              </LinkButton>
            </p>
          ) : null}
          {publication?.hidden ? (
            <div className="space-y-2" data-testid="training-hidden">
              <p>
                {t("training.share.hiddenWhy", {
                  ground: t(enumKey("training.report.reasons", publication.hidden.ground)),
                  date: formatDateTime(publication.hidden.at, {
                    locale,
                    timeZone,
                    dateStyle: "medium",
                  }),
                })}
              </p>
              <blockquote className="max-w-prose border-l-2 border-border pl-3 whitespace-pre-line">
                {publication.hidden.reason}
              </blockquote>
              <p className="max-w-prose">{t("training.share.hiddenObject")}</p>
              {operator ? (
                <LinkButton href={`mailto:${operator}`}>
                  {t("training.share.hiddenContact", { email: operator })}
                </LinkButton>
              ) : null}
            </div>
          ) : null}
          {publication?.status === "listed" && publication.versionId !== item.versionId ? (
            <p>{t("training.share.changedSince")}</p>
          ) : null}
          {mayShare ? (
            <div className="flex flex-wrap items-start gap-2">
              <LinkButton href={`${path}/${itemId}/share`} data-testid="training-share-open">
                {t(
                  publication?.status === "listed" ? "training.share.again" : "training.share.open",
                )}
              </LinkButton>
              {publication?.status === "listed"
                ? action("training-withdraw", t("training.share.withdraw"))
                : null}
            </div>
          ) : null}
          {mayShare && publication?.status === "listed" ? (
            <p className="max-w-prose text-muted">
              {t(
                item.kind === "session"
                  ? "training.share.withdrawSession"
                  : "training.share.withdrawHint",
              )}
            </p>
          ) : null}
        </section>
      ) : null}
      <TrainingVersionView version={item.version} />
      {item.usedIn.length > 0 ? (
        <section className="space-y-1 print:hidden" data-testid="training-used-in">
          <h2 className="text-lg font-semibold">{t("training.usedIn")}</h2>
          <ul className="list-disc pl-6">
            {item.usedIn.map((plan) => (
              <li key={plan.id}>
                <RowLink href={`${path}/${plan.id}`}>{plan.title}</RowLink>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <p className="text-sm text-muted">
        {item.author ? `${t("training.author", { name: personLabel(item.author) })} · ` : null}
        {t("training.updated", {
          date: formatDateTime(item.version.createdAt, { locale, timeZone, dateStyle: "medium" }),
        })}
      </p>
    </article>
  );
}
