// SPDX-License-Identifier: AGPL-3.0-only
// An exercise or a session as it is read (P3.13), with what the viewer may
// do with it. Printed without the buttons and the frame.
import { enumKey } from "@laganda/i18n";
import { formatDateTime, personLabel } from "@laganda/ui";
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
  const action = (
    name: "training-show" | "training-remove" | "training-copy",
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
  return (
    <article className="space-y-6" data-testid="training-item-page">
      <p className="text-sm print:hidden">
        <a href={path} className="text-accent underline">
          {t("training.back")}
        </a>
      </p>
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
      <div className="flex flex-wrap items-start gap-2 print:hidden">
        {item.canEdit && item.status !== "archived" ? (
          <a
            href={`${path}/${itemId}/edit`}
            className={secondaryButtonClass}
            data-testid="training-edit"
          >
            {t("training.edit")}
          </a>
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
      <TrainingVersionView version={item.version} />
      {item.usedIn.length > 0 ? (
        <section className="space-y-1 print:hidden" data-testid="training-used-in">
          <h2 className="text-lg font-semibold">{t("training.usedIn")}</h2>
          <ul className="list-disc pl-6">
            {item.usedIn.map((plan) => (
              <li key={plan.id}>
                <a href={`${path}/${plan.id}`} className="underline">
                  {plan.title}
                </a>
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
