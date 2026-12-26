// SPDX-License-Identifier: AGPL-3.0-only
// The formatted texts of an exercise or a session (P3.28, ADR 0088), for
// `TrainingFields`. A file of its own: only pages for writing load the editor.
import {
  TRAINING_PICTURES_MAX,
  type TrainingContent,
  type TrainingItemKind,
  type TrainingPicture,
} from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { inputClass } from "./action-form.tsx";
import { EditorTexts } from "./editor/editor-texts.tsx";
import { TextEditor } from "./editor/text-editor.tsx";

const EXERCISE_TEXTS = [
  { name: "purpose", rows: 2, max: 2000 },
  { name: "instructions", rows: 8, max: 5000 },
  { name: "variations", rows: 4, max: 3000 },
  { name: "coachingPoints", rows: 4, max: 3000 },
] as const;

export async function TrainingTexts({
  clubId,
  kind,
  content,
  pictures = [],
}: {
  clubId: string;
  kind: TrainingItemKind;
  content?: TrainingContent;
  /** The exercise's, which its texts can show. */
  pictures?: readonly TrainingPicture[];
}) {
  const t = await getTranslations();
  const exercise = kind === "exercise";
  return (
    <EditorTexts
      {...(exercise
        ? {
            pictures: {
              upload: `/clubs/${clubId}/training/pictures`,
              max: TRAINING_PICTURES_MAX,
              rule: t("training.pictureRule"),
              known: pictures.map((p) => ({ id: p.id, alt: p.alt, src: p.images?.small ?? null })),
            },
          }
        : {})}
    >
      {(exercise ? EXERCISE_TEXTS : EXERCISE_TEXTS.slice(0, 1)).map(({ name, rows, max }) => (
        <TextEditor
          key={name}
          name={name}
          label={t(`training.fields.${name}`)}
          rows={rows}
          maxLength={max}
          defaultValue={content?.[name] ?? ""}
          headings={name === "instructions"}
          pictures={exercise}
          className={inputClass}
        />
      ))}
    </EditorTexts>
  );
}
