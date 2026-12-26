// SPDX-License-Identifier: AGPL-3.0-only
// The editor of the training library (P3.13): one form with everything the
// item says. Each button in it saves the whole item in place (ADR 0055). If
// somebody else has saved meanwhile, nothing more is saved from here until
// the page is loaded again.
import {
  PICTURE_CONTENT_TYPES,
  PICTURE_MAX_BYTES,
  TRAINING_BLOCKS_MAX,
  TRAINING_MINUTES_MAX,
  TRAINING_PICTURES_MAX,
  trainingPicturesBeside,
} from "@laganda/shared";
import { BackLink, LinkButton } from "@laganda/ui/links";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../../components/action-form.tsx";
import { EnhancedForm } from "../../../../../../../components/enhanced-form.tsx";
import { FormError, Notice } from "../../../../../../../components/form-error.tsx";
import { type Query, stringOf } from "../../../../../../../components/history-filters.tsx";
import { LiveFilters } from "../../../../../../../components/live-filters.tsx";
import { LiveSearch, SubmitWithoutScript } from "../../../../../../../components/live-search.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import {
  plannedText,
  TrainingBlockFields,
  trainingFacts,
  TrainingFields,
  TrainingPictureFields,
} from "../../../../../../../components/training.tsx";
import { TrainingTexts } from "../../../../../../../components/training-texts.tsx";
import {
  getTrainingItem,
  getTrainingItems,
  requireSession,
} from "../../../../../../../server/data.ts";
import { NEW_BLOCK_MINUTES } from "../../../../../../../server/training-actions.ts";

type Props = {
  params: Promise<{ clubId: string; itemId: string }>;
  searchParams: Promise<Query>;
};
const FORM = "training-form";

export async function generateMetadata({ params }: Props) {
  const { clubId, itemId } = await params;
  return { title: (await getTrainingItem(clubId, itemId)).title };
}

export default async function EditTrainingItemPage({ params, searchParams }: Props) {
  const [{ clubId, itemId }, query, t, session] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    requireSession(),
  ]);
  const item = await getTrainingItem(clubId, itemId);
  const path = `/clubs/${clubId}/training/${itemId}`;
  if (!item.canEdit || item.status === "archived") redirect(path);
  const { version } = item;
  const q = stringOf(query.q);
  const found =
    item.kind === "session" && version.blocks.length < TRAINING_BLOCKS_MAX
      ? await getTrainingItems(
          clubId,
          new URLSearchParams({
            kind: "exercise",
            limit: "10",
            ...(q.length >= 2 ? { q } : {}),
          }).toString(),
        )
      : null;
  const changed = query.error === "item_changed";
  return (
    <div className="max-w-3xl space-y-6" data-testid="training-editor">
      <p className="text-sm">
        <BackLink href={path} data-testid="training-read">
          {t("training.read")}
        </BackLink>
      </p>
      <PageHeading helpTopic="training.write">{item.title}</PageHeading>
      <FormError code={query.error} />
      {changed ? (
        <LinkButton href={`${path}/edit`} data-testid="training-reload">
          {t("training.reload")}
        </LinkButton>
      ) : null}
      {query.saved ? <Notice>{t("training.saved")}</Notice> : null}
      <ActionForm action="training-save" id={FORM} className="space-y-4" testId={FORM} guard>
        <input type="hidden" name="clubId" value={clubId} />
        <input type="hidden" name="itemId" value={itemId} />
        <input type="hidden" name="ifVersion" value={changed ? "" : item.versionId} />
        {/* What Enter in a field does: save, never the first button below. */}
        <button type="submit" className="sr-only" tabIndex={-1} aria-hidden="true">
          {t("training.save")}
        </button>
        <TrainingFields
          kind={item.kind}
          content={version.content}
          texts={
            <TrainingTexts
              clubId={clubId}
              kind={item.kind}
              content={version.content}
              pictures={version.pictures}
            />
          }
        />
        {item.kind === "exercise" ? (
          <TrainingPictureFields
            pictures={trainingPicturesBeside(version.content, version.pictures)}
          />
        ) : (
          <section className="space-y-3">
            <h2 className="flex flex-wrap items-baseline gap-2 text-lg font-semibold">
              {t("training.blocks")}
              <span className="text-sm font-normal text-muted" data-testid="training-planned">
                {plannedText(t, version)}
              </span>
            </h2>
            {version.blocks.length === 0 ? (
              <p className="text-sm text-muted">{t("training.noBlocks")}</p>
            ) : null}
            <TrainingBlockFields blocks={version.blocks} />
            {found ? (
              // Empty again when the part has been added.
              <fieldset key={version.blocks.length} className="flex flex-wrap items-end gap-2">
                <legend className="text-sm font-medium">{t("training.addText")}</legend>
                <label className="block min-w-48 flex-1 text-sm">
                  {t("training.newText")}
                  <input name="newText" maxLength={2000} className={inputClass} />
                </label>
                <label className="block text-sm">
                  {t("training.newMinutes")}
                  <input
                    name="newMinutes"
                    type="number"
                    min={1}
                    max={TRAINING_MINUTES_MAX}
                    defaultValue={NEW_BLOCK_MINUTES}
                    className={`${inputClass} w-20`}
                  />
                </label>
                <button
                  type="submit"
                  className={secondaryButtonClass}
                  data-testid="training-add-text"
                >
                  {t("training.add")}
                </button>
              </fieldset>
            ) : (
              <p className="text-sm text-muted">
                {t("training.blocksFull", { max: TRAINING_BLOCKS_MAX })}
              </p>
            )}
          </section>
        )}
        <button type="submit" className={buttonClass} data-testid="training-save">
          {t("training.save")}
        </button>
      </ActionForm>
      {found ? (
        <section className="space-y-3" data-testid="training-add-exercise">
          <h2 className="text-lg font-semibold">{t("training.addExercise")}</h2>
          <LiveFilters>
            <LiveSearch
              name="q"
              defaultValue={q}
              label={t("training.findExercise")}
              resultsId="training-exercises"
              testId="training-exercise-search"
              className={inputClass}
            />
            <SubmitWithoutScript>
              <button type="submit" className={secondaryButtonClass}>
                {t("training.filter")}
              </button>
            </SubmitWithoutScript>
          </LiveFilters>
          <ul
            id="training-exercises"
            className="divide-y divide-border rounded-lg border border-border bg-raised"
          >
            {found.items.map((exercise) => (
              <li
                key={exercise.id}
                className="flex flex-wrap items-center gap-3 px-3 py-2"
                data-testid="training-exercise-choice"
              >
                <span className="min-w-48 flex-1">
                  {exercise.title}
                  <span className="block text-sm text-muted">{trainingFacts(t, exercise)}</span>
                </span>
                <button
                  type="submit"
                  form={FORM}
                  name="add"
                  value={`${exercise.versionId}:${exercise.minutes ?? NEW_BLOCK_MINUTES}`}
                  className={secondaryButtonClass}
                  aria-label={t("training.addNamed", { title: exercise.title })}
                >
                  {t("training.add")}
                </button>
              </li>
            ))}
            {found.items.length === 0 ? (
              <li className="px-3 py-2 text-sm text-muted">{t("training.noExercises")}</li>
            ) : null}
          </ul>
        </section>
      ) : null}
      {item.kind === "exercise" ? (
        <section className="space-y-2">
          <h2 className="text-lg font-semibold">{t("training.picturesBeside")}</h2>
          <p className="text-sm text-muted">{t("training.picturesBesideHint")}</p>
          {version.pictures.length < TRAINING_PICTURES_MAX ? (
            <EnhancedForm
              action={`${path}/pictures`}
              multipart
              className="space-y-2"
              testId="training-picture-form"
              savedText={t("forms.done")}
            >
              <input type="hidden" name="csrf" value={session.record.csrf} />
              <input type="hidden" name="ifVersion" value={changed ? "" : item.versionId} />
              <label className="block text-sm">
                {t("training.pictureChoose")}
                <input
                  // Empty again when the picture has been added.
                  key={version.pictures.length}
                  type="file"
                  name="file"
                  required
                  accept={PICTURE_CONTENT_TYPES.join(",")}
                  className="mt-1 block text-sm"
                  data-testid="training-picture-file"
                />
              </label>
              <label className="block text-sm">
                {t("training.alt")}
                <input
                  key={version.pictures.length}
                  name="alt"
                  maxLength={300}
                  className={inputClass}
                />
              </label>
              <p className="text-xs text-muted">
                {t("training.pictureHelp", { mb: PICTURE_MAX_BYTES / (1024 * 1024) })}
              </p>
              <button
                type="submit"
                className={secondaryButtonClass}
                data-testid="training-picture-upload"
              >
                {t("training.pictureUpload")}
              </button>
            </EnhancedForm>
          ) : (
            <p className="text-sm text-muted">
              {t("training.picturesFull", { max: TRAINING_PICTURES_MAX })}
            </p>
          )}
        </section>
      ) : null}
    </div>
  );
}
