// SPDX-License-Identifier: AGPL-3.0-only
// A new exercise or session (P3.13): saved as a draft that only its author
// sees, then opened in the editor, where pictures and blocks are added.
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass } from "../../../../../../components/action-form.tsx";
import { FormError } from "../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { TrainingFields } from "../../../../../../components/training.tsx";
import { TrainingTexts } from "../../../../../../components/training-texts.tsx";
import { getTrainingItems } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata({ searchParams }: Props) {
  const [t, query] = await Promise.all([getTranslations(), searchParams]);
  return { title: t(query.kind === "session" ? "training.new_session" : "training.new_exercise") };
}

export default async function NewTrainingItemPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  // Whoever may not read the library gets no form.
  await getTrainingItems(clubId, "limit=1");
  const kind = query.kind === "session" ? "session" : "exercise";
  return (
    <div className="max-w-2xl space-y-6">
      <PageHeading helpTopic="training.write">{t(`training.new_${kind}`)}</PageHeading>
      <FormError code={query.error} />
      <ActionForm
        action="training-create"
        className="space-y-4"
        testId="training-create-form"
        draft={`training-${kind}`}
      >
        <input type="hidden" name="clubId" value={clubId} />
        <TrainingFields kind={kind} texts={<TrainingTexts clubId={clubId} kind={kind} />} />
        <p className="text-sm text-muted">
          {`${t("training.draftHint")} ${t(kind === "session" ? "training.createSessionHint" : "training.createHint")}`}
        </p>
        <button type="submit" className={buttonClass} data-testid="training-create">
          {t("training.create")}
        </button>
      </ActionForm>
    </div>
  );
}
