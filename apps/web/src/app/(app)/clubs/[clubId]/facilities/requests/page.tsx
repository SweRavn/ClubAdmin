// SPDX-License-Identifier: AGPL-3.0-only
// Requests for the club's bookable places (P3.15), those that wait first in
// mind: for those who decide, and those who read the club's activities.
import { BOOKING_REQUEST_STATUSES, isUuid } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { inputClass, secondaryButtonClass } from "../../../../../../components/action-form.tsx";
import { BookingRequestList } from "../../../../../../components/facilities.tsx";
import { PageHeading } from "../../../../../../components/page-heading.tsx";
import { getClub, getClubBookingRequests } from "../../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("facilities.requests") };
}

export default async function BookingRequestsPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t] = await Promise.all([params, searchParams, getTranslations()]);
  // What waits is shown first; "all" is a choice.
  const status =
    query.status === undefined
      ? "requested"
      : BOOKING_REQUEST_STATUSES.find((s) => s === query.status);
  const cursor = typeof query.cursor === "string" && isUuid(query.cursor) ? query.cursor : null;
  const search = new URLSearchParams({
    ...(status ? { status } : {}),
    ...(cursor ? { cursor } : {}),
  }).toString();
  const [club, page] = await Promise.all([
    getClub(clubId),
    getClubBookingRequests(clubId, search ? `?${search}` : ""),
  ]);
  const path = `/clubs/${club.id}/facilities/requests`;
  return (
    <div className="space-y-4">
      <PageHeading helpTopic="bookings.requests">{t("facilities.requests")}</PageHeading>
      <form method="get" className="flex flex-wrap items-end gap-3">
        <label className="block text-sm">
          {t("facilities.status")}
          <select name="status" defaultValue={status ?? ""} className={inputClass}>
            <option value="">{t("facilities.allStatuses")}</option>
            {BOOKING_REQUEST_STATUSES.map((s) => (
              <option key={s} value={s}>
                {t(`facilities.statuses.${s}`)}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className={secondaryButtonClass}>
          {t("facilities.show")}
        </button>
      </form>
      <BookingRequestList
        page={page}
        emptyText={t("facilities.noRequests")}
        moreHref={(next) => `${path}?status=${status ?? ""}&cursor=${next}`}
      />
    </div>
  );
}
