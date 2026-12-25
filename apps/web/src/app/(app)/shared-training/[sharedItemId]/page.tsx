// SPDX-License-Identifier: AGPL-3.0-only
// Where a credit's link leads (P3.13 part C): what the club has shared, for
// everyone signed in. It belongs to no club of the reader's.
import { SharedTrainingView } from "../../../../components/shared-training.tsx";
import { getSharedTrainingItem } from "../../../../server/data.ts";

type Props = { params: Promise<{ sharedItemId: string }> };

export async function generateMetadata({ params }: Props) {
  return { title: (await getSharedTrainingItem((await params).sharedItemId)).title };
}

export default async function SharedTrainingLinkPage({ params }: Props) {
  const item = await getSharedTrainingItem((await params).sharedItemId);
  return <SharedTrainingView helpTopic="training.shared" item={item} />;
}
