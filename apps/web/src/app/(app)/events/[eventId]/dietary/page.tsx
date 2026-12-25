// SPDX-License-Identifier: AGPL-3.0-only
// "Kost" (P3.4, ADR 0062): the kitchen list of an event that serves food,
// for its organisers: the counts over everyone with a place, then who by
// name, and the CSV export (needs two-factor sign-in).
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { DietaryListView } from "../../../../../components/dietary.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getEvent, getEventDietary } from "../../../../../server/data.ts";

type Props = { params: Promise<{ eventId: string }> };

export async function generateMetadata() {
  return { title: (await getTranslations())("dietary.eventTitle") };
}

export default async function EventDietaryPage({ params }: Props) {
  const { eventId } = await params;
  const [t, event, list] = await Promise.all([
    getTranslations(),
    getEvent(eventId),
    getEventDietary(eventId),
  ]);
  if (!list) notFound();
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted">
        <a href={`/events/${event.id}`} className="underline">
          {event.title}
        </a>
      </p>
      <PageHeading helpTopic="dietary.kitchen">{t("dietary.eventTitle")}</PageHeading>
      <p className="max-w-prose text-sm text-muted">{t("dietary.eventIntro")}</p>
      <DietaryListView list={list} exportHref={`/api/v1/events/${event.id}/dietary/export`} />
    </div>
  );
}
