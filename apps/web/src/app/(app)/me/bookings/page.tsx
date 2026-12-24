// SPDX-License-Identifier: AGPL-3.0-only
// The times the viewer has asked for themselves, in every club (P3.15).
import { isUuid } from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { BookingRequestList } from "../../../../components/facilities.tsx";
import { PageHeading } from "../../../../components/page-heading.tsx";
import { getMyBookingRequests } from "../../../../server/data.ts";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export async function generateMetadata() {
  return { title: (await getTranslations())("facilities.mine") };
}

export default async function MyBookingsPage({ searchParams }: Props) {
  const [query, t] = await Promise.all([searchParams, getTranslations()]);
  const cursor = typeof query.cursor === "string" && isUuid(query.cursor) ? query.cursor : null;
  const page = await getMyBookingRequests(cursor ? `?cursor=${cursor}` : "");
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <PageHeading helpTopic="bookings.mine">{t("facilities.mine")}</PageHeading>
        <p className="text-sm text-muted">{t("facilities.mineIntro")}</p>
      </div>
      <BookingRequestList
        page={page}
        emptyText={t("facilities.mineNone")}
        moreHref={(next) => `/me/bookings?cursor=${next}`}
      />
    </div>
  );
}
