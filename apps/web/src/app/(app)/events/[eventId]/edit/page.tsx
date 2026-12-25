// SPDX-License-Identifier: AGPL-3.0-only
// Edit an event (P1.6): the organisers' form. Questions are added in the
// browser; without JavaScript "Add a question" returns with what was typed
// and one more row (P1.6b).
import { forbidden } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ActionForm, buttonClass } from "../../../../../components/action-form.tsx";
import { EventFields } from "../../../../../components/event-fields.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { formDraft, getEvent, getLocations } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ eventId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("events.editTitle") };
}

export default async function EditEventPage({ params, searchParams }: Props) {
  const [{ eventId }, query] = await Promise.all([params, searchParams]);
  const [t, event] = await Promise.all([getTranslations(), getEvent(eventId)]);
  if (!event.canManage) forbidden();
  const [locations, draft] = await Promise.all([
    getLocations(event.clubId),
    formDraft("update-event", query),
  ]);

  return (
    <div className="space-y-6">
      <p className="text-sm text-muted">
        <a href={`/events/${event.id}`} className="underline">
          {event.title}
        </a>
      </p>
      <PageHeading helpTopic="events.plan">{t("events.editTitle")}</PageHeading>
      <FormError code={query.error} />
      <ActionForm action="update-event" guard className="space-y-6" testId="edit-event-form">
        <input type="hidden" name="eventId" value={event.id} />
        <EventFields
          timeZone={event.timeZone}
          locations={locations}
          values={{ ...event, locationId: event.location?.id ?? null }}
          draft={draft}
          questionRows={query.qrows}
          error={query.error}
        />
        <button type="submit" className={buttonClass} data-testid="event-save">
          {t("events.save")}
        </button>
      </ActionForm>
    </div>
  );
}
