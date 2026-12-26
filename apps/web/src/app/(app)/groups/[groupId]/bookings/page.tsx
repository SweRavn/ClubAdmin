// SPDX-License-Identifier: AGPL-3.0-only
// What a group has asked for and booked (P3.15): for those who plan its
// activities.
import { isUuid } from "@laganda/shared";
import { LinkButton } from "@laganda/ui/links";
import { getTranslations } from "next-intl/server";

import { BookingRequestList } from "../../../../../components/facilities.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getGroup, getGroupBookingRequests } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("facilities.groupTitle") };
}

export default async function GroupBookingsPage({ params, searchParams }: Props) {
  const [{ groupId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  const cursor = typeof query.cursor === "string" && isUuid(query.cursor) ? query.cursor : null;
  const [group, page] = await Promise.all([
    getGroup(groupId),
    getGroupBookingRequests(groupId, cursor ? `?cursor=${cursor}` : ""),
  ]);
  return (
    <div className="space-y-4">
      <PageHeading helpTopic="bookings.group">{t("facilities.groupTitle")}</PageHeading>
      {group.archived ? null : (
        <p>
          <LinkButton
            href={`/clubs/${group.clubId}/facilities?groupId=${group.id}`}
            data-testid="group-book-link"
          >
            {t("facilities.bookForGroup")}
          </LinkButton>
        </p>
      )}
      <BookingRequestList
        page={page}
        emptyText={t("facilities.groupNone")}
        moreHref={(next) => `/groups/${group.id}/bookings?cursor=${next}`}
      />
    </div>
  );
}
