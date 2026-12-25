// SPDX-License-Identifier: AGPL-3.0-only
// The training library (P3.13, ADR 0078): an exercise as it is read, alone
// and in a session, and the editor's fields. Films are links that open
// elsewhere: nothing of them is loaded by our pages.
import { enumKey, profileName } from "@laganda/i18n";
import {
  SHIPPED_PROFILES,
  TRAINING_LANGUAGES,
  TRAINING_MINUTES_MAX,
  TRAINING_TAGS,
  TRAINING_VIDEOS_MAX,
  type TrainingBlock,
  type TrainingContent,
  type TrainingCredit,
  type TrainingItemKind,
  trainingLicenceKey,
  trainingLicenceUrl,
  type TrainingPicture,
  type TrainingVersion,
  videoHost,
} from "@laganda/shared";
import { getLocale, getTranslations } from "next-intl/server";

import { inputClass, secondaryButtonClass } from "./action-form.tsx";
import { DragRows } from "./drag-rows.tsx";
import { Markdown } from "./markdown.tsx";

type T = Awaited<ReturnType<typeof getTranslations<never>>>;

type Facts = Pick<
  TrainingContent,
  "profileKey" | "ageFrom" | "ageTo" | "playersFrom" | "playersTo" | "minutes"
> & { tags: readonly string[] };

const rangeOf = (t: T, unit: "years" | "people", from: number | null, to: number | null) => {
  if (from !== null && to !== null) return t(`training.${unit}.range`, { from, to });
  if (from !== null) return t(`training.${unit}.from`, { from });
  return to !== null ? t(`training.${unit}.to`, { to }) : null;
};

/** "Volleyboll · 8–10 år · 3–18 deltagare · 15 min · Teknik" */
export const trainingFacts = (t: T, item: Facts): string =>
  [
    item.profileKey ? profileName(t, { key: item.profileKey, name: item.profileKey }) : null,
    rangeOf(t, "years", item.ageFrom, item.ageTo),
    rangeOf(t, "people", item.playersFrom, item.playersTo),
    item.minutes ? t("training.minutesShort", { minutes: item.minutes }) : null,
    ...item.tags.map((tag) => t(enumKey("training.tags", tag))),
  ]
    .filter(Boolean)
    .join(" · ");

/** The languages by name, the reader's own first. */
export async function trainingLanguages(): Promise<{ value: string; label: string }[]> {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const own = locale.split("-")[0];
  return TRAINING_LANGUAGES.map((value) => ({
    value,
    label: t(enumKey("training.languages", value)),
  })).sort(
    (a, b) =>
      Number(b.value === own) - Number(a.value === own) || a.label.localeCompare(b.label, locale),
  );
}
export async function trainingProfiles(): Promise<{ value: string; label: string }[]> {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  return SHIPPED_PROFILES.map((p) => ({
    value: p.key,
    label: profileName(t, { key: p.key, name: p.key }),
  })).sort((a, b) => a.label.localeCompare(b.label, locale));
}

// --- Reading ------------------------------------------------------------------

function Pictures({ pictures, t }: { pictures: readonly TrainingPicture[]; t: T }) {
  if (pictures.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-3">
      {pictures.map((p) => (
        <li key={p.id} data-testid="training-picture">
          {p.images ? (
            <a
              href={p.images.large}
              target="_blank"
              rel="noopener noreferrer"
              title={t("training.openPicture")}
            >
              <img
                src={p.images.large}
                srcSet={`${p.images.small} 480w, ${p.images.large} 1600w`}
                sizes="(min-width: 640px) 28rem, 100vw"
                width={p.width ?? undefined}
                height={p.height ?? undefined}
                alt={p.alt ?? t("training.altMissing")}
                loading="lazy"
                className="h-auto max-h-96 w-auto max-w-full rounded-lg border border-border bg-raised"
              />
            </a>
          ) : (
            <p className="text-sm text-muted">
              {t(p.status === "failed" ? "training.pictureFailed" : "training.pictureProcessing")}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

export const licenceShort = (t: T, licence: string): string =>
  t(enumKey("training.licenceShort", trainingLicenceKey(licence)));

/** Where a copy comes from (ADR 0078 decision 6); of a `shared` one, also whose it is. */
export function TrainingCredits({
  credits,
  shared = false,
  t,
}: {
  credits: readonly TrainingCredit[];
  shared?: boolean;
  t: T;
}) {
  if (credits.length === 0) return null;
  return (
    <div className="text-sm" data-testid="training-credits">
      <p className="font-medium">{t(shared ? "training.source" : "training.credits")}</p>
      <ul>
        {credits.map((c) => {
          const line = t("training.creditLine", {
            title: c.title,
            credit: c.credit,
            licence: licenceShort(t, c.licence),
          });
          const terms = trainingLicenceUrl(c.licence);
          return (
            <li key={c.sharedVersionId}>
              {c.url ? (
                <a href={c.url} className="underline">
                  {line}
                </a>
              ) : (
                line
              )}
              {c.changed ? `, ${t("training.creditChanged")}` : null}
              {terms ? (
                <>
                  {" · "}
                  <a
                    href={terms}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-muted underline print:hidden"
                  >
                    {t("training.openLicence")}
                  </a>
                </>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** An exercise's text, pictures and films; `level` is the heading above it. */
function ExerciseBody({
  content,
  pictures,
  t,
}: {
  content: TrainingContent;
  pictures: readonly TrainingPicture[];
  t: T;
}) {
  const texts = (["instructions", "variations", "coachingPoints"] as const).filter(
    (name) => content[name],
  );
  return (
    <div className="space-y-4">
      {content.purpose ? <p className="max-w-prose">{content.purpose}</p> : null}
      <Pictures pictures={pictures} t={t} />
      {texts.map((name) => (
        <div key={name} className="max-w-prose space-y-1">
          <p className="font-semibold">{t(`training.fields.${name}`)}</p>
          <Markdown source={content[name]!} />
        </div>
      ))}
      {content.equipment || content.area ? (
        <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-sm">
          {(["equipment", "area"] as const).map((name) =>
            content[name] ? (
              <div key={name} className="contents">
                <dt className="text-muted">{t(`training.fields.${name}`)}</dt>
                <dd>{content[name]}</dd>
              </div>
            ) : null,
          )}
        </dl>
      ) : null}
      {content.videos.length > 0 ? (
        <ul className="space-y-1 text-sm">
          {content.videos.map((video, i) => (
            <li key={i}>
              <a
                href={video.url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-accent underline"
                data-testid="training-video"
              >
                {t("training.video", { host: videoHost(video.url) })}
              </a>
              {video.caption ? ` ${video.caption}` : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export const plannedMinutes = (blocks: readonly Pick<TrainingBlock, "minutes">[]): number =>
  blocks.reduce((sum, b) => sum + b.minutes, 0);
export const plannedText = (t: T, version: TrainingVersion): string => {
  const minutes = plannedMinutes(version.blocks);
  const length = version.content.minutes;
  return length ? t("training.plannedOf", { minutes, length }) : t("training.planned", { minutes });
};

/** A part's name: its exercise's, also when that is gone. */
const partTitle = (t: T, block: TrainingBlock): string =>
  block.exercise?.content.title ??
  t(block.goneVersionId ? "training.gonePart" : "training.freeBlock");

/** A version whole: an exercise, or a session with its exercises in order. */
export async function TrainingVersionView({
  version,
  nested = false,
}: {
  version: TrainingVersion;
  /** Under a heading of its own: the headings here are one level down. */
  nested?: boolean;
}) {
  const t = await getTranslations();
  const [Parts, Part] = nested ? (["h3", "h4"] as const) : (["h2", "h3"] as const);
  return (
    <div className="space-y-6" data-testid="training-version">
      <ExerciseBody content={version.content} pictures={version.pictures} t={t} />
      {version.kind === "session" ? (
        <section className="space-y-3">
          <Parts className="flex flex-wrap items-baseline gap-2 text-lg font-semibold">
            {t("training.blocks")}
            <span className="text-sm font-normal text-muted" data-testid="training-planned">
              {plannedText(t, version)}
            </span>
          </Parts>
          {version.blocks.length === 0 ? (
            <p className="text-muted">{t("training.noBlocks")}</p>
          ) : (
            <ol className="divide-y divide-border rounded-lg border border-border bg-raised">
              {version.blocks.map((block, i) => (
                <li key={i} className="space-y-2 px-3 py-3" data-testid="training-block">
                  <Part className="font-semibold">
                    {`${i + 1}. ${partTitle(t, block)} `}
                    <span className="text-sm font-normal text-muted">
                      {t("training.minutesShort", { minutes: block.minutes })}
                    </span>
                  </Part>
                  {block.text ? (
                    <p className="max-w-prose whitespace-pre-line">{block.text}</p>
                  ) : null}
                  {block.goneVersionId ? (
                    <p className="text-sm text-muted">{t("training.goneHint")}</p>
                  ) : null}
                  {block.exercise ? (
                    <>
                      <ExerciseBody
                        content={block.exercise.content}
                        pictures={block.exercise.pictures}
                        t={t}
                      />
                      <TrainingCredits
                        credits={block.exercise.credits}
                        shared={Boolean(block.exercise.shared)}
                        t={t}
                      />
                    </>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
        </section>
      ) : null}
      <TrainingCredits credits={version.credits} shared={Boolean(version.shared)} t={t} />
    </div>
  );
}

// --- The editor ---------------------------------------------------------------

/** What an exercise and a session say; pictures and blocks are beside it. */
export async function TrainingFields({
  kind,
  content,
}: {
  kind: TrainingItemKind;
  content?: TrainingContent;
}) {
  const [t, locale, languages, profiles] = await Promise.all([
    getTranslations(),
    getLocale(),
    trainingLanguages(),
    trainingProfiles(),
  ]);
  const exercise = kind === "exercise";
  const area = (
    name: "purpose" | "instructions" | "variations" | "coachingPoints",
    rows: number,
    max: number,
  ) => (
    <label className="block text-sm">
      {t(`training.fields.${name}`)}
      <textarea
        name={name}
        rows={rows}
        maxLength={max}
        defaultValue={content?.[name] ?? ""}
        className={inputClass}
      />
    </label>
  );
  const number = (
    name: "ageFrom" | "ageTo" | "playersFrom" | "playersTo" | "minutes",
    min: number,
    max: number,
    label = t(`training.fields.${name}`),
  ) => (
    <label className="block text-sm">
      {label}
      <input
        name={name}
        type="number"
        min={min}
        max={max}
        defaultValue={content?.[name] ?? ""}
        className={inputClass}
      />
    </label>
  );
  const videos = content?.videos ?? [];
  return (
    <>
      <input type="hidden" name="kind" value={kind} />
      <label className="block text-sm">
        {t("training.fields.title")}
        <input
          name="title"
          required
          maxLength={120}
          defaultValue={content?.title}
          className={inputClass}
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">
          {t("training.fields.profile")}
          <select name="profileKey" defaultValue={content?.profileKey ?? ""} className={inputClass}>
            <option value="">{t("training.fields.anyProfile")}</option>
            {profiles.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block text-sm">
          {t("training.fields.language")}
          <select
            name="language"
            defaultValue={content?.language ?? locale.split("-")[0]}
            className={inputClass}
          >
            {languages.map((l) => (
              <option key={l.value} value={l.value}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
      </div>
      {area("purpose", 2, 2000)}
      {exercise ? (
        <>
          {area("instructions", 8, 5000)}
          {area("variations", 4, 3000)}
          {area("coachingPoints", 4, 3000)}
          <p className="text-xs text-muted">{t("training.markdownHint")}</p>
        </>
      ) : null}
      <p className="text-sm" data-testid="training-no-names">
        {t("training.noNames")}
      </p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {number("ageFrom", 0, 120)}
        {number("ageTo", 0, 120)}
        {number("playersFrom", 1, 200)}
        {number("playersTo", 1, 200)}
        {number(
          "minutes",
          1,
          TRAINING_MINUTES_MAX,
          t(exercise ? "training.fields.minutes" : "training.fields.plannedMinutes"),
        )}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {(["equipment", "area"] as const).map((name) => (
          <label key={name} className="block text-sm">
            {t(`training.fields.${name}`)}
            <input
              name={name}
              maxLength={300}
              defaultValue={content?.[name] ?? ""}
              className={inputClass}
            />
          </label>
        ))}
      </div>
      <fieldset className="text-sm">
        <legend>{t("training.fields.tags")}</legend>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
          {TRAINING_TAGS.map((tag) => (
            <label key={tag} className="flex items-center gap-2">
              <input
                type="checkbox"
                name="tag"
                value={tag}
                defaultChecked={content?.tags.includes(tag) ?? false}
              />
              {t(enumKey("training.tags", tag))}
            </label>
          ))}
        </div>
      </fieldset>
      {exercise ? (
        <fieldset className="space-y-2 text-sm">
          <legend className="font-medium">{t("training.videos")}</legend>
          <p className="text-xs text-muted">{t("training.videoHint")}</p>
          {/* Those there are, and an empty row for the next. */}
          {[...videos, null].slice(0, TRAINING_VIDEOS_MAX).map((video, i) => (
            <div key={`${i}.${video?.url ?? ""}`} className="grid gap-3 sm:grid-cols-2">
              <label className="block">
                {t("training.videoUrl")}
                <input
                  name={`video.${i}.url`}
                  type="url"
                  inputMode="url"
                  maxLength={500}
                  defaultValue={video?.url ?? ""}
                  className={inputClass}
                />
              </label>
              <label className="block">
                {t("training.videoCaption")}
                <input
                  name={`video.${i}.caption`}
                  maxLength={200}
                  defaultValue={video?.caption ?? ""}
                  className={inputClass}
                />
              </label>
            </div>
          ))}
        </fieldset>
      ) : null}
    </>
  );
}

/** The exercise's pictures in the editor: their descriptions, and a button to take one out. */
export async function TrainingPictureFields({
  pictures,
}: {
  pictures: readonly TrainingPicture[];
}) {
  const t = await getTranslations();
  if (pictures.length === 0) return null;
  return (
    <ul className="space-y-3">
      {pictures.map((p, i) => (
        <li key={p.id} className="flex flex-wrap items-start gap-3" data-testid="picture-row">
          <input type="hidden" name="picture" value={p.id} />
          {p.images ? (
            <img
              src={p.images.small}
              alt={p.alt ?? t("training.pictureNumber", { number: i + 1 })}
              className="h-24 w-32 rounded border border-border bg-raised object-contain"
            />
          ) : (
            <p className="w-32 text-sm text-muted">
              {t(p.status === "failed" ? "training.pictureFailed" : "training.pictureProcessing")}
            </p>
          )}
          <label className="block min-w-48 flex-1 text-sm">
            {t("training.alt")}
            <input
              name={`alt.${p.id}`}
              maxLength={300}
              defaultValue={p.alt ?? ""}
              className={inputClass}
            />
          </label>
          <button
            type="submit"
            name="removePicture"
            value={p.id}
            className={secondaryButtonClass}
            aria-label={t("training.pictureRemove", { number: i + 1 })}
          >
            <span aria-hidden="true">×</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** A row's buttons, in the same place in every row: up, down and out. */
export function RowButtons({
  index,
  last,
  labels,
  testId,
}: {
  index: number;
  last: boolean;
  labels: Record<"up" | "down" | "remove", string>;
  testId: string;
}) {
  const button = (name: "up" | "down" | "remove", sign: string, hidden = false) => (
    <button
      type="submit"
      name={name}
      value={index}
      disabled={hidden}
      className={hidden ? `${secondaryButtonClass} invisible` : secondaryButtonClass}
      aria-label={labels[name]}
      data-testid={hidden ? undefined : `${testId}-${name}`}
    >
      <span aria-hidden="true">{sign}</span>
    </button>
  );
  return (
    <span className="ml-auto flex gap-1">
      {index === 0 && last ? null : button("up", "↑", index === 0)}
      {index === 0 && last ? null : button("down", "↓", last)}
      {button("remove", "×")}
    </span>
  );
}

/** The session's blocks in the editor; every button saves the whole session (ADR 0055). */
export async function TrainingBlockFields({ blocks }: { blocks: readonly TrainingBlock[] }) {
  const t = await getTranslations();
  return (
    <DragRows>
      {blocks.map((block, i) => (
        <BlockRow
          // A moved row takes its values along.
          key={`${block.exercise?.versionId ?? block.goneVersionId ?? block.text ?? ""}.${i}`}
          block={block}
          index={i}
          last={i === blocks.length - 1}
          t={t}
        />
      ))}
    </DragRows>
  );
}

function BlockRow({
  block,
  index,
  last,
  t,
}: {
  block: TrainingBlock;
  index: number;
  last: boolean;
  t: T;
}) {
  const { exercise } = block;
  const title = partTitle(t, block);
  const versionId = exercise?.versionId ?? block.goneVersionId;
  return (
    <li
      draggable
      className="flex flex-wrap items-start gap-3 bg-raised px-3 py-2"
      data-testid="training-block-row"
    >
      <input type="hidden" name={`exercise.${index}`} value={versionId ?? ""} />
      <span className="w-6 shrink-0 text-right tabular-nums text-muted">{index + 1}</span>
      <div className="min-w-48 flex-1 space-y-1">
        <p className="font-medium">{title}</p>
        <textarea
          name={`text.${index}`}
          rows={versionId ? 1 : 2}
          maxLength={2000}
          required={!versionId}
          defaultValue={block.text ?? ""}
          aria-label={t("training.blockText", { title })}
          placeholder={versionId ? t("training.note") : undefined}
          className={inputClass}
        />
        {block.goneVersionId ? (
          <p className="text-sm" data-testid="block-gone">
            {t("training.goneHint")}
          </p>
        ) : null}
        {exercise?.newerVersionId ? (
          <p className="flex flex-wrap items-center gap-2 text-sm" data-testid="block-newer">
            {t("training.newer")}
            <input type="hidden" name={`newer.${index}`} value={exercise.newerVersionId} />
            <button
              type="submit"
              name="useNewer"
              value={index}
              className="text-accent underline"
              data-testid="block-use-newer"
            >
              {t("training.useNewer")}
            </button>
          </p>
        ) : null}
      </div>
      <label className="text-sm">
        <span className="sr-only">{t("training.blockMinutes", { title })}</span>
        <span className="flex items-center gap-1">
          <input
            name={`minutes.${index}`}
            type="number"
            required
            min={1}
            max={TRAINING_MINUTES_MAX}
            defaultValue={block.minutes}
            className={`${inputClass} w-20`}
          />
          <span aria-hidden="true">{t("training.minutesUnit")}</span>
        </span>
      </label>
      <RowButtons
        index={index}
        last={last}
        labels={{
          up: t("training.up", { title }),
          down: t("training.down", { title }),
          remove: t("training.remove", { title }),
        }}
        testId="block"
      />
    </li>
  );
}
