// SPDX-License-Identifier: AGPL-3.0-only
// What another club has shared (P3.13 part C), read and copied from the club's library.
import type { Query } from "../../../../../../../components/history-filters.tsx";
import { SharedTrainingView } from "../../../../../../../components/shared-training.tsx";
import { getSharedTrainingItem } from "../../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string; sharedItemId: string }>;
  searchParams: Promise<Query>;
};

export async function generateMetadata({ params }: Props) {
  return { title: (await getSharedTrainingItem((await params).sharedItemId)).title };
}

export default async function SharedTrainingItemPage({ params, searchParams }: Props) {
  const [{ clubId, sharedItemId }, query] = await Promise.all([params, searchParams]);
  const item = await getSharedTrainingItem(sharedItemId);
  return (
    <SharedTrainingView
      helpTopic="training.shared"
      item={item}
      clubId={clubId}
      error={query.error}
    />
  );
}
