// SPDX-License-Identifier: AGPL-3.0-only
// Where a credit's link leads (P3.13 part C): what the club has shared, for
// everyone signed in. It belongs to no club of the reader's.
import { getTranslations } from "next-intl/server";

import { Notice } from "../../../../components/form-error.tsx";
import type { Query } from "../../../../components/history-filters.tsx";
import { SharedTrainingView } from "../../../../components/shared-training.tsx";
import { getSharedTrainingItem } from "../../../../server/data.ts";

type Props = { params: Promise<{ sharedItemId: string }>; searchParams: Promise<Query> };

export async function generateMetadata({ params }: Props) {
  return { title: (await getSharedTrainingItem((await params).sharedItemId)).title };
}

export default async function SharedTrainingLinkPage({ params, searchParams }: Props) {
  const [{ sharedItemId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const item = await getSharedTrainingItem(sharedItemId);
  return (
    <div className="space-y-4">
      {query.reported ? <Notice>{t("training.report.done")}</Notice> : null}
      <SharedTrainingView helpTopic="training.shared" item={item} />
    </div>
  );
}
