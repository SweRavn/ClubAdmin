// SPDX-License-Identifier: AGPL-3.0-only
// "Lokaler" (P3.15, ADR 0079): when the club's bookable places are taken, a
// day with a column per space or a week, and asking for a time. Everyone in
// the club sees which group has a time, and otherwise only that it is let.
import { addDays, isoWeekday, isUuid, localDate } from "@laganda/shared";
import { getLocale, getTranslations } from "next-intl/server";

import { inputClass, secondaryButtonClass } from "../../../../../components/action-form.tsx";
import { clockOf } from "../../../../../components/booking-grid.ts";
import {
  AlsoPlanned,
  BookingForm,
  DayCalendar,
  mondayOf,
  WeekCalendar,
} from "../../../../../components/facilities.tsx";
import { FormError } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { getBookingCalendar, getBookingPlaces, getClub } from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ clubId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("facilities.title") };
}

const isDate = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value)) &&
  new Date(value).toISOString().startsWith(value);
const isTime = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
/** An hour and a half after a start, at the latest midnight. */
const endAfter = (start: string) => {
  const minutes = Math.min(Number(start.slice(0, 2)) * 60 + Number(start.slice(3)) + 90, 1440);
  return minutes === 1440 ? "00:00" : clockOf(minutes);
};

export default async function FacilitiesPage({ params, searchParams }: Props) {
  const [{ clubId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const [club, places] = await Promise.all([getClub(clubId), getBookingPlaces(clubId)]);
  const param = (name: string) => {
    const value = query[name];
    return typeof value === "string" ? value : "";
  };
  const place = places?.items.find((p) => p.id === param("placeId")) ?? places?.items[0];
  if (!places || !place) {
    return (
      <div className="space-y-4" data-testid="facilities">
        <PageHeading helpTopic="bookings.calendar">{t("facilities.title")}</PageHeading>
        <p className="text-muted">{places ? t("facilities.none") : t("facilities.off")}</p>
        {places?.canManage ? (
          <p>
            {t("facilities.noneManage")}{" "}
            <a href={`/clubs/${club.id}/locations`} className="underline">
              {t("facilities.toLocations")}
            </a>
          </p>
        ) : null}
      </div>
    );
  }
  const today = localDate(new Date(), places.timeZone);
  const date = isDate(param("date")) ? param("date") : today;
  const view = param("view") === "week" ? "week" : "day";
  const from = view === "week" ? mondayOf(date, isoWeekday(date)) : date;
  const to = view === "week" ? addDays(from, 6) : date;
  const calendar = await getBookingCalendar(club.id, place.id, from, to);
  const path = `/clubs/${club.id}/facilities`;
  const link = (values: Record<string, string>) =>
    `${path}?${new URLSearchParams({ placeId: place.id, view, date, ...values }).toString()}`;

  // Whom the viewer can book for here.
  const whos = [
    ...places.groups.map((g) => ({ value: `group:${g.id}`, label: g.name })),
    ...(place.membersMayRent ? [{ value: "me", label: t("facilities.whoMe") }] : []),
    ...(places.canDecide ? [{ value: "none", label: t("facilities.whoNone") }] : []),
  ];
  const asked = isUuid(param("groupId")) ? `group:${param("groupId")}` : param("who");
  const who = whos.find((w) => w.value === asked)?.value ?? whos[0]?.value ?? "";
  const start = isTime(param("start")) ? param("start") : "18:00";
  const wanted = {
    who,
    spaceId: place.spaces.find((s) => s.id === param("spaceId"))?.id ?? place.spaces[0]?.id ?? "",
    date,
    start,
    end: isTime(param("end")) ? param("end") : endAfter(start),
    until: isDate(param("until")) ? param("until") : "",
  };
  const step = view === "week" ? 7 : 1;
  const heading = new Intl.DateTimeFormat(locale, { dateStyle: "full", timeZone: "UTC" });

  return (
    <div className="space-y-6" data-testid="facilities">
      <div className="space-y-1">
        <PageHeading helpTopic="bookings.calendar">{t("facilities.title")}</PageHeading>
        <p className="max-w-prose text-sm text-muted">{t("facilities.intro")}</p>
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {places.canRead ? (
            <a href={`${path}/requests`} className="underline" data-testid="booking-requests-link">
              {places.waiting
                ? t("facilities.requestsWaiting", { count: places.waiting })
                : t("facilities.requests")}
            </a>
          ) : null}
          <a href="/me/bookings" className="underline">
            {t("facilities.mine")}
          </a>
          {places.canManage ? (
            <a
              href={`${path}/${place.locationId}/settings`}
              className="underline"
              data-testid="booking-settings-link"
            >
              {t("facilities.settings", { place: place.name })}
            </a>
          ) : null}
        </p>
      </div>
      {whos.length === 0 ? <FormError code={query.error} /> : null}

      {places.items.length > 1 ? (
        <nav aria-label={t("facilities.places")}>
          <ul className="flex flex-wrap gap-2">
            {places.items.map((p) => (
              <li key={p.id}>
                <a
                  href={link({ placeId: p.id })}
                  aria-current={p.id === place.id ? "page" : undefined}
                  className={`inline-block ${secondaryButtonClass} ${p.id === place.id ? "bg-accent-soft font-medium" : ""}`}
                >
                  {p.name}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      ) : null}

      <section aria-labelledby="calendar-title" className="space-y-3">
        <h2 id="calendar-title" className="text-lg font-semibold first-letter:uppercase">
          {view === "day"
            ? heading.format(new Date(`${date}T00:00:00Z`))
            : new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).formatRange(
                new Date(`${from}T00:00:00Z`),
                new Date(`${to}T00:00:00Z`),
              )}
        </h2>
        <div className="flex flex-wrap items-end gap-3 text-sm">
          <a href={link({ date: addDays(date, -step) })} className="underline">
            {view === "week" ? t("facilities.earlierWeek") : t("facilities.earlierDay")}
          </a>
          <a href={link({ date: addDays(date, step) })} className="underline">
            {view === "week" ? t("facilities.laterWeek") : t("facilities.laterDay")}
          </a>
          <a href={link({ view: view === "week" ? "day" : "week" })} className="underline">
            {view === "week" ? t("facilities.day") : t("facilities.week")}
          </a>
          <form method="get" className="flex items-end gap-2">
            <input type="hidden" name="placeId" value={place.id} />
            <input type="hidden" name="view" value={view} />
            <label className="block">
              <span className="sr-only">{t("facilities.date")}</span>
              <input type="date" name="date" defaultValue={date} className={inputClass} />
            </label>
            <button type="submit" className={secondaryButtonClass}>
              {t("facilities.show")}
            </button>
          </form>
        </div>
        {view === "week" ? (
          <WeekCalendar calendar={calendar} dayHref={(d) => link({ view: "day", date: d })} />
        ) : (
          <DayCalendar
            calendar={calendar}
            date={date}
            bookHref={
              whos.length > 0
                ? (spaceId, time) =>
                    `${link({ spaceId, who, start: time, end: endAfter(time) })}#book`
                : null
            }
          />
        )}
      </section>
      <AlsoPlanned calendar={calendar} />
      {whos.length > 0 && place.spaces.length > 0 ? (
        <BookingForm
          clubId={club.id}
          place={place}
          timeZone={calendar.timeZone}
          whos={whos}
          wanted={wanted}
          checked={query.check === "1"}
          view={view}
          error={query.error}
        />
      ) : null}
    </div>
  );
}
