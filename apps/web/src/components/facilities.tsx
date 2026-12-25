// SPDX-License-Identifier: AGPL-3.0-only
// Parts of the facility booking pages (P3.15, ADR 0079): the day and the
// week of a place, the form that first checks a time and then asks for it,
// and lists of requests. The calendar never names a person.
import { enumKey, type MessageKey } from "@laganda/i18n";
import {
  addDays,
  BOOKING_PURPOSES,
  type BookingCalendar,
  type BookingCheckInput,
  type BookingPlace,
  type BookingRequestPage,
  type BookingTakenBy,
  localDate,
} from "@laganda/shared";
import { formatDateTime, PersonName } from "@laganda/ui";
import { getLocale, getTranslations } from "next-intl/server";

import { endTimeOf } from "../server/booking-actions.ts";
import { checkBooking } from "../server/data.ts";
import { ActionForm, buttonClass, inputClass, secondaryButtonClass } from "./action-form.tsx";
import { dayGrid, minutesOnDay } from "./booking-grid.ts";
import { FormError } from "./form-error.tsx";

/** The group's name, or that a time is let or blocked. */
export const takenByKey = (takenBy: BookingTakenBy): { name: string } | { key: MessageKey } =>
  takenBy.groupName !== null
    ? { name: takenBy.groupName }
    : { key: takenBy.kind === "none" ? "facilities.blocked" : "facilities.rented" };

type Item = BookingCalendar["items"][number];

/** "18:00–19:30", with the date when the end is on another day. */
export const timeSpan = (
  item: { startsAt: string; endsAt: string },
  locale: string,
  timeZone: string,
): string => {
  const at = (value: string) => formatDateTime(value, { locale, timeZone, timeStyle: "short" });
  return `${at(item.startsAt)}–${at(item.endsAt)}`;
};
export const dateAndSpan = (
  item: { startsAt: string; endsAt: string },
  locale: string,
  timeZone: string,
): string => {
  const date = new Intl.DateTimeFormat(locale, {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(item.startsAt));
  return `${date} ${timeSpan(item, locale, timeZone)}`;
};

async function TakenItem({
  item,
  timeZone,
  withSpace,
}: {
  item: Item;
  timeZone: string;
  withSpace: boolean;
}) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const who = takenByKey(item.takenBy);
  const label = "name" in who ? who.name : t(who.key);
  return (
    <div data-testid="booking-item">
      <p className="font-medium">
        {item.requestId ? (
          <a href={`/booking-requests/${item.requestId}`} className="underline">
            {label}
          </a>
        ) : (
          label
        )}
      </p>
      <p className="text-xs">
        {timeSpan(item, locale, timeZone)}
        {withSpace ? ` · ${item.space.name}` : ""}
        {item.purpose === "private" ? "" : ` · ${t(enumKey("facilities.purposes", item.purpose))}`}
      </p>
    </div>
  );
}

/** A day with a column per space: what is taken, and a link to book what is free. */
export async function DayCalendar({
  calendar,
  date,
  bookHref,
}: {
  calendar: BookingCalendar;
  date: string;
  /** Where a free time leads; null when the viewer books nothing here. */
  bookHref: ((spaceId: string, time: string) => string) | null;
}) {
  const t = await getTranslations();
  const { place, timeZone } = calendar;
  const day = calendar.days.find((d) => d.date === date);
  const confirmed = calendar.items.filter((i) => i.status === "confirmed");
  const grid = dayGrid({
    date,
    timeZone,
    opens: day?.opens ?? null,
    closes: day?.closes ?? null,
    spaces: place.spaces,
    items: confirmed,
  });
  if (grid.rows.length === 0) {
    return (
      <p className="text-muted" data-testid="booking-closed">
        {t("facilities.closed")}
      </p>
    );
  }
  const now = Date.now();
  return (
    <div className="overflow-x-auto rounded-lg border border-border" data-testid="booking-day">
      <table className="w-full border-collapse text-sm">
        <thead>
          <tr className="bg-raised text-left">
            <th scope="col" className="w-16 px-2 py-2">
              {t("facilities.time")}
            </th>
            {place.spaces.map((s) => (
              <th key={s.id} scope="col" className="min-w-32 border-l border-border px-2 py-2">
                {s.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {grid.rows.map((row, i) => {
            // Passed when the whole day has, or today's row has (local minutes).
            const past = isPast(date, row.minutes, timeZone, now);
            return (
              <tr key={row.minutes} className="border-t border-border align-top">
                <th scope="row" className="px-2 py-1 text-left font-normal text-muted">
                  {row.time}
                </th>
                {place.spaces.map((space, column) => {
                  const cell = grid.columns[column]![i]!;
                  if (cell.kind === "covered") return null;
                  if (cell.kind === "taken") {
                    return (
                      <td
                        key={space.id}
                        rowSpan={cell.rows}
                        className="space-y-1 border-l border-border bg-accent-soft px-2 py-1"
                      >
                        {cell.items.map((item) => (
                          <TakenItem
                            key={item.bookingId}
                            item={item}
                            timeZone={timeZone}
                            withSpace={item.space.id !== space.id}
                          />
                        ))}
                      </td>
                    );
                  }
                  return (
                    <td
                      key={space.id}
                      className={`border-l border-border px-2 py-1 text-muted ${cell.kind === "closed" ? "bg-surface" : ""}`}
                    >
                      {cell.kind === "closed" ? (
                        <span className="sr-only">{t("facilities.closed")}</span>
                      ) : bookHref && !past ? (
                        <a
                          href={bookHref(space.id, row.time)}
                          className="block hover:underline"
                          aria-label={t("facilities.bookAt", { space: space.name, time: row.time })}
                        >
                          {t("facilities.free")}
                        </a>
                      ) : (
                        <span className="sr-only">{t("facilities.free")}</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function isPast(date: string, minutes: number, timeZone: string, now: number): boolean {
  const today = localDate(new Date(now), timeZone);
  if (date !== today) return date < today;
  const span = minutesOnDay(
    { startsAt: new Date(now).toISOString(), endsAt: new Date(now + 60_000).toISOString() },
    date,
    timeZone,
  );
  return span !== null && minutes <= span.from;
}

/** A week of a place: each day's opening hours and bookings. */
export async function WeekCalendar({
  calendar,
  dayHref,
}: {
  calendar: BookingCalendar;
  dayHref: (date: string) => string;
}) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const { timeZone } = calendar;
  const label = new Intl.DateTimeFormat(locale, {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  return (
    <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" data-testid="booking-week">
      {calendar.days.map((day) => {
        const items = calendar.items.filter(
          (i) => i.status === "confirmed" && minutesOnDay(i, day.date, timeZone) !== null,
        );
        return (
          <li
            key={day.date}
            className="space-y-2 rounded-lg border border-border bg-raised p-3 text-sm"
          >
            <h3 className="font-semibold">
              <a href={dayHref(day.date)} className="underline">
                {label.format(new Date(`${day.date}T00:00:00Z`))}
              </a>
            </h3>
            <p className="text-xs text-muted">
              {day.opens !== null && day.closes !== null
                ? t("facilities.open", { opens: day.opens, closes: day.closes })
                : t("facilities.closed")}
            </p>
            {items.length === 0 ? (
              <p className="text-muted">{t("facilities.nothingBooked")}</p>
            ) : (
              items.map((item) => (
                <TakenItem key={item.bookingId} item={item} timeZone={timeZone} withSpace />
              ))
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** What is asked for but not answered, and activities that hold no time, of the days shown. */
export async function AlsoPlanned({ calendar }: { calendar: BookingCalendar }) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const { timeZone } = calendar;
  const waiting = calendar.items.filter((i) => i.status === "requested");
  return (
    <>
      {waiting.length > 0 ? (
        <section className="space-y-2" data-testid="booking-waiting">
          <h2 className="text-lg font-semibold">{t("facilities.waitingTitle")}</h2>
          <ul className="space-y-2 text-sm">
            {waiting.map((item) => {
              const who = takenByKey(item.takenBy);
              const text = `${dateAndSpan(item, locale, timeZone)} · ${item.space.name} · ${"name" in who ? who.name : t(who.key)}`;
              return (
                <li key={item.bookingId}>
                  {item.requestId ? (
                    <a href={`/booking-requests/${item.requestId}`} className="underline">
                      {text}
                    </a>
                  ) : (
                    text
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
      {calendar.unbooked.length > 0 ? (
        <section className="space-y-2" data-testid="booking-unbooked">
          <h2 className="text-lg font-semibold">{t("facilities.unbookedTitle")}</h2>
          <p className="max-w-prose text-sm text-muted">{t("facilities.unbookedHint")}</p>
          <ul className="space-y-1 text-sm">
            {calendar.unbooked.map((a, i) => (
              <li key={a.activityId ?? i}>
                {a.activityId ? (
                  <a href={`/activities/${a.activityId}`} className="underline">
                    {dateAndSpan(a, locale, timeZone)}
                  </a>
                ) : (
                  `${dateAndSpan(a, locale, timeZone)} · ${t("facilities.activity")}`
                )}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

/** What the viewer has chosen in the form (from the page's address). */
export interface WantedTime {
  who: string;
  spaceId: string;
  date: string;
  start: string;
  end: string;
  until: string;
}

/**
 * Asking for a time in two steps, also without JavaScript: the first form
 * only looks (GET), the second sends. The dates that are taken can be left out.
 */
export async function BookingForm({
  clubId,
  place,
  timeZone,
  whos,
  wanted,
  checked,
  view,
  error,
}: {
  clubId: string;
  place: BookingPlace;
  timeZone: string;
  /** Whom the viewer can book for: `group:<id>`, `me` or `none`. */
  whos: { value: string; label: string }[];
  wanted: WantedTime;
  /** The first form was sent: show what the check says. */
  checked: boolean;
  view: string;
  error: string | string[] | undefined;
}) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  const path = `/clubs/${clubId}/facilities`;
  const renter = wanted.who === "me" ? "person" : wanted.who === "none" ? "none" : "group";
  const input: BookingCheckInput = {
    spaceId: wanted.spaceId,
    date: wanted.date,
    startTime: wanted.start,
    endTime: endTimeOf(wanted.end),
    repeatUntil: wanted.until || null,
    renter,
  };
  const result = checked ? await checkBooking(clubId, input) : null;
  const check = result && "check" in result ? result.check : null;
  const problem = result && "error" in result ? result.error : (check?.problem ?? null);
  const taken = check?.times.filter((x) => !x.free) ?? [];
  const free = (check?.times.length ?? 0) - taken.length;
  const dayName = new Intl.DateTimeFormat(locale, {
    timeZone: "UTC",
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  const query = (values: Record<string, string>) =>
    `${path}?${new URLSearchParams({ placeId: place.id, view, ...values }).toString()}#book`;
  return (
    <section id="book" aria-labelledby="book-title" className="max-w-2xl space-y-4">
      <div className="space-y-1">
        <h2 id="book-title" className="text-lg font-semibold">
          {t("facilities.book")}
        </h2>
        <p className="text-sm text-muted">{t("facilities.bookHint")}</p>
      </div>
      <form
        method="get"
        action={`${path}#book`}
        className="space-y-3 rounded-lg border border-border bg-raised p-4"
        data-testid="booking-check-form"
      >
        <input type="hidden" name="placeId" value={place.id} />
        <input type="hidden" name="view" value={view} />
        <input type="hidden" name="check" value="1" />
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block text-sm">
            {t("facilities.who")}
            <select name="who" defaultValue={wanted.who} className={inputClass}>
              {whos.map((w) => (
                <option key={w.value} value={w.value}>
                  {w.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            {t("facilities.space")}
            <select name="spaceId" defaultValue={wanted.spaceId} className={inputClass}>
              {place.spaces.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <label className="block text-sm">
            {t("facilities.date")}
            <input
              type="date"
              name="date"
              required
              defaultValue={wanted.date}
              className={inputClass}
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label className="block text-sm">
              {t("facilities.start")}
              <input
                type="time"
                name="start"
                required
                step={place.slotMinutes * 60}
                defaultValue={wanted.start}
                className={inputClass}
              />
            </label>
            <label className="block text-sm">
              {t("facilities.end")}
              <input
                type="time"
                name="end"
                required
                step={place.slotMinutes * 60}
                defaultValue={wanted.end}
                aria-describedby="booking-end-hint"
                className={inputClass}
              />
            </label>
          </div>
          <label className="block text-sm">
            {t("facilities.until")}
            <input type="date" name="until" defaultValue={wanted.until} className={inputClass} />
          </label>
        </div>
        <p id="booking-end-hint" className="text-xs text-muted">
          {t("facilities.endHint")}
        </p>
        <button type="submit" className={secondaryButtonClass} data-testid="booking-check">
          {t("facilities.check")}
        </button>
      </form>

      {problem ? <FormError code={problem} /> : <FormError code={error} />}

      {check && !problem ? (
        <div className="space-y-3" data-testid="booking-check-result">
          <p role="status" className="font-medium">
            {taken.length === 0
              ? t("facilities.allFree", { count: check.times.length })
              : t("facilities.someTaken", { taken: taken.length, count: check.times.length })}
          </p>
          {taken.length > 0 ? (
            <ul className="space-y-1 text-sm" data-testid="booking-taken">
              {taken.map((x) => (
                <li key={x.startsAt}>
                  {dateAndSpan(x, locale, timeZone)}:{" "}
                  {x.collisions
                    .map((c) => {
                      const who = takenByKey(c.takenBy);
                      return t("facilities.takenBy", {
                        who: "name" in who ? who.name : t(who.key),
                        space: c.spaceName,
                      });
                    })
                    .join(", ")}
                </li>
              ))}
            </ul>
          ) : null}
          {check.suggestions.length > 0 ? (
            <div className="space-y-1 text-sm" data-testid="booking-suggestions">
              <p>{t("facilities.suggestions")}</p>
              <ul className="flex flex-wrap gap-2">
                {check.suggestions.map((s) => (
                  <li key={s.spaceId}>
                    <a
                      href={query({
                        ...wanted,
                        check: "1",
                        spaceId: s.spaceId,
                        date: wanted.until ? wanted.date : s.date,
                        start: s.startTime,
                        end: s.endTime === "24:00" ? "00:00" : s.endTime,
                      })}
                      className={`inline-block ${secondaryButtonClass}`}
                    >
                      {`${wanted.until ? "" : `${dayName.format(new Date(`${s.date}T00:00:00Z`))} · `}${t(
                        "facilities.suggestion",
                        { space: s.spaceName, start: s.startTime, end: s.endTime },
                      )}`}
                    </a>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {/* A blocked time does not wait for an answer: it is free or not. */}
          {renter === "none" && taken.length > 0 && free === 0 ? null : (
            <ActionForm
              action="booking-request"
              className="space-y-3 rounded-lg border border-border bg-raised p-4"
              testId="booking-request-form"
            >
              <input type="hidden" name="clubId" value={clubId} />
              {(["who", "spaceId", "date", "start", "end", "until"] as const).map((name) => (
                <input key={name} type="hidden" name={name} value={wanted[name]} />
              ))}
              {taken.map((x) => (
                <input key={x.date} type="hidden" name="taken" value={x.date} />
              ))}
              <label className="block text-sm">
                {t("facilities.purpose")}
                <select
                  name="purpose"
                  defaultValue={renter === "group" ? "training" : "other"}
                  aria-describedby="booking-purpose-hint"
                  className={inputClass}
                >
                  {BOOKING_PURPOSES.map((p) => (
                    <option key={p} value={p}>
                      {t(`facilities.purposes.${p}`)}
                    </option>
                  ))}
                </select>
              </label>
              <p id="booking-purpose-hint" className="text-xs text-muted">
                {t(
                  renter === "group" || renter === "none"
                    ? "facilities.purposeHint"
                    : "facilities.purposeHintOwn",
                )}
              </p>
              <label className="block text-sm">
                {t("facilities.note")}
                <textarea
                  name="note"
                  maxLength={500}
                  rows={2}
                  aria-describedby="booking-note-hint"
                  className={inputClass}
                />
              </label>
              <p id="booking-note-hint" className="text-xs text-muted">
                {t("facilities.noteHint")}
              </p>
              {taken.length > 0 && free > 0 ? (
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="only" value="free" defaultChecked />
                  {t("facilities.onlyFree")}
                </label>
              ) : null}
              <div className="flex flex-wrap items-center gap-3">
                <button type="submit" className={buttonClass} data-testid="booking-send">
                  {renter === "none"
                    ? t("facilities.blockNow")
                    : check.direct && taken.length === 0
                      ? t("facilities.bookNow")
                      : t("facilities.send")}
                </button>
                <span className="text-sm text-muted">
                  {check.direct && taken.length === 0
                    ? t("facilities.directHint")
                    : renter === "none"
                      ? null
                      : t("facilities.sendHint")}
                </span>
              </div>
            </ActionForm>
          )}
        </div>
      ) : null}
    </section>
  );
}

/** Requests, newest first: place, first time, for whom and what became of them. */
export async function BookingRequestList({
  page,
  emptyText,
  moreHref,
}: {
  page: BookingRequestPage;
  emptyText: string;
  moreHref: (cursor: string) => string;
}) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  if (page.items.length === 0) {
    return (
      <p className="text-muted" data-testid="booking-requests-empty">
        {emptyText}
      </p>
    );
  }
  return (
    <>
      <ul
        className="divide-y divide-border rounded-lg border border-border bg-raised"
        data-testid="booking-requests"
      >
        {page.items.map((r) => {
          const who = takenByKey(r.takenBy);
          return (
            <li key={r.id} className="space-y-0.5 px-3 py-2 text-sm" data-testid="booking-request">
              <p>
                <a href={`/booking-requests/${r.id}`} className="font-medium underline">
                  {`${r.place.name} · ${r.space.name}`}
                </a>{" "}
                <span className="rounded bg-accent-soft px-1.5 py-0.5 text-xs">
                  {t(enumKey("facilities.statuses", r.status))}
                </span>
              </p>
              <p>
                {formatDateTime(r.firstStartsAt, {
                  locale,
                  timeZone: r.timeZone,
                  dateStyle: "medium",
                  timeStyle: "short",
                })}
                {r.times > 1 ? ` · ${t("facilities.times", { count: r.times })}` : ""}
              </p>
              <p className="text-muted">
                {r.renter ? (
                  <PersonName
                    avatar="xs"
                    person={r.renter}
                    protectedLabel={t("protected.tooltip")}
                  />
                ) : "name" in who ? (
                  who.name
                ) : (
                  t(who.key)
                )}
                {` · ${t(enumKey("facilities.purposes", r.purpose))}`}
              </p>
            </li>
          );
        })}
      </ul>
      {page.nextCursor ? (
        <a href={moreHref(page.nextCursor)} className="text-sm underline">
          {t("facilities.more")}
        </a>
      ) : null}
    </>
  );
}

/** Monday of the week a date is in. */
export const mondayOf = (date: string, isoWeekday: number): string => addDays(date, 1 - isoWeekday);
