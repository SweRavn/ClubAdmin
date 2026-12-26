// SPDX-License-Identifier: AGPL-3.0-only
// How a place is booked (P3.15, ADR 0079): its parts, the spaces that are
// booked as boxes over the parts, how they collide, opening hours and rules.
// Saving says first what it does to what is already planned.
import { addDays, BOOKING_LIMITS, type BookingSetup } from "@laganda/shared";
import { getLocale, getTranslations } from "next-intl/server";
import { Fragment, type ReactNode } from "react";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../../../components/action-form.tsx";
import { collisionsOf } from "../../../../../../../components/booking-grid.ts";
import { FormError, Notice } from "../../../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../../../components/page-heading.tsx";
import { RowList } from "../../../../../../../components/row-list.tsx";
import { formDraft, getBookingSetup, getClub } from "../../../../../../../server/data.ts";
import type { FormDraft } from "../../../../../../../server/form-drafts.ts";

type Props = {
  params: Promise<{ clubId: string; locationId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("facilities.setUp") };
}

interface SpaceRow {
  id: string;
  name: string;
  units: number[];
  upcoming: number;
}
interface HoursRow {
  opens: string;
  closes: string;
}
interface Values {
  active: boolean;
  slotMinutes: number;
  maxDaysAhead: string;
  minHoursBefore: string;
  bufferMinutes: string;
  freeCancelDays: string;
  direct: boolean;
  directWeekdays: number[];
  membersMayRent: boolean;
  spaces: SpaceRow[];
  weekly: HoursRow[];
  dates: (HoursRow & { date: string })[];
}

const WEEKDAYS = [1, 2, 3, 4, 5, 6, 7] as const;
/** A time field has no 24:00: midnight at the end of the day is 00:00. */
const shownEnd = (time: string) => (time === "24:00" ? "00:00" : time);

function savedValues(setup: BookingSetup, suggested: SpaceRow[]): Values {
  const isNew = setup.placeId === null;
  return {
    active: isNew || setup.active,
    slotMinutes: setup.slotMinutes,
    maxDaysAhead: String(setup.maxDaysAhead),
    minHoursBefore: String(setup.minHoursBefore),
    bufferMinutes: String(setup.bufferMinutes),
    freeCancelDays: String(setup.freeCancelDays),
    direct: setup.directFor === "groups",
    directWeekdays: setup.directWeekdays,
    membersMayRent: setup.membersMayRent,
    spaces: isNew ? suggested : setup.spaces,
    weekly: WEEKDAYS.map((weekday) => {
      const h = setup.hours.weekly.find((x) => x.weekday === weekday);
      if (h) return { opens: h.opens, closes: shownEnd(h.closes) };
      return isNew ? { opens: "08:00", closes: "22:00" } : { opens: "", closes: "" };
    }),
    dates: setup.hours.dates.map((d) => ({
      date: d.date,
      opens: d.opens ?? "",
      closes: shownEnd(d.closes ?? ""),
    })),
  };
}

/** What was typed, row by row where it stood. */
function draftValues(draft: FormDraft, setup: BookingSetup): Values {
  const text = (name: string) => draft.get(name)?.[0] ?? "";
  const numbers = (name: string) => (draft.get(name) ?? []).map(Number);
  const rows = (prefix: string, field: string, max: number) => {
    let last = -1;
    for (let i = 0; i < max; i++) if (text(`${prefix}${i}.${field}`)) last = i;
    return Array.from({ length: last + 1 }, (_, i) => i);
  };
  return {
    active: draft.has("active"),
    slotMinutes: Number(text("slotMinutes")),
    maxDaysAhead: text("maxDaysAhead"),
    minHoursBefore: text("minHoursBefore"),
    bufferMinutes: text("bufferMinutes"),
    freeCancelDays: text("freeCancelDays"),
    direct: draft.has("direct"),
    directWeekdays: numbers("directWeekday"),
    membersMayRent: draft.has("membersMayRent"),
    spaces: rows("s", "name", BOOKING_LIMITS.spaces).map((i) => ({
      id: text(`s${i}.id`),
      name: text(`s${i}.name`),
      units: numbers(`s${i}.unit`),
      upcoming: setup.spaces.find((s) => s.id === text(`s${i}.id`))?.upcoming ?? 0,
    })),
    weekly: WEEKDAYS.map((w) => ({ opens: text(`w${w}.opens`), closes: text(`w${w}.closes`) })),
    dates: rows("d", "date", BOOKING_LIMITS.dates).map((i) => ({
      date: text(`d${i}.date`),
      opens: text(`d${i}.opens`),
      closes: text(`d${i}.closes`),
    })),
  };
}

export default async function BookingSetupPage({ params, searchParams }: Props) {
  const [{ clubId, locationId }, query, t, locale] = await Promise.all([
    params,
    searchParams,
    getTranslations(),
    getLocale(),
  ]);
  const [club, setup, draft] = await Promise.all([
    getClub(clubId),
    getBookingSetup(clubId, locationId),
    formDraft("booking-setup", query),
  ]);
  const wantedUnits = Number(draft?.get("unitCount")?.[0] ?? query.units ?? setup.unitCount);
  const unitCount =
    Number.isInteger(wantedUnits) && wantedUnits >= 1 && wantedUnits <= BOOKING_LIMITS.units
      ? wantedUnits
      : setup.unitCount;
  const unitList = Array.from({ length: unitCount }, (_, i) => i + 1);
  // A new place: the whole, halves when it divides evenly, and each part.
  const blank = { id: "", upcoming: 0 };
  const suggested: SpaceRow[] = [
    { ...blank, name: t("facilities.setup.whole"), units: unitList },
    ...(unitCount >= 4 && unitCount % 2 === 0
      ? [1, 2].map((half) => ({
          ...blank,
          name: t("facilities.setup.half", { number: half }),
          units: unitList.filter((u) => (half === 1 ? u <= unitCount / 2 : u > unitCount / 2)),
        }))
      : []),
    ...(unitCount > 1
      ? unitList.map((u) => ({
          ...blank,
          name: t("facilities.setup.unit", { number: u }),
          units: [u],
        }))
      : []),
  ];
  const values = draft ? draftValues(draft, setup) : savedValues(setup, suggested);
  const spaces = values.spaces.map((s) => ({
    ...s,
    units: s.units.filter((u) => u <= unitCount),
  }));
  const affected = /^(\d+)-(\d+)-(\d+)$/.exec(
    typeof query.affected === "string" ? query.affected : "",
  );
  const [activities, gone, times] = affected ? affected.slice(1).map(Number) : [0, 0, 0];
  const path = `/clubs/${club.id}/facilities/${locationId}/settings`;
  // 2024-01-01 was a Monday.
  const weekday = (day: number, style: "long" | "short") =>
    new Intl.DateTimeFormat(locale, { weekday: style, timeZone: "UTC" }).format(
      new Date(`${addDays("2024-01-01", day - 1)}T00:00:00Z`),
    );
  const moreRows = (name: string) =>
    typeof query[name] === "string" && Number.isInteger(Number(query[name]))
      ? Number(query[name])
      : 0;
  const number = (name: keyof Values, label: string, min: number, max: number) => (
    <label className="block text-sm">
      {label}
      <input
        type="number"
        name={name}
        required
        min={min}
        max={max}
        defaultValue={values[name] as string}
        className={inputClass}
      />
    </label>
  );
  const time = (name: string, label: string, value: string, visible: boolean) => (
    <label className="block text-sm">
      <span className={visible ? "" : "sr-only"}>{label}</span>
      <input type="time" name={name} defaultValue={value} className={inputClass} />
    </label>
  );

  const spaceRow = (i: number): ReactNode => {
    const s = spaces[i];
    const locked = (s?.upcoming ?? 0) > 0;
    return (
      <div className="space-y-2 rounded-lg border border-border bg-raised p-3">
        {s?.id ? <input type="hidden" name={`s${i}.id`} value={s.id} /> : null}
        <label className="block text-sm">
          {t("facilities.setup.spaceName")}
          <input
            name={`s${i}.name`}
            maxLength={60}
            defaultValue={s?.name ?? ""}
            className={inputClass}
          />
        </label>
        <div
          role="group"
          aria-label={t("facilities.setup.parts")}
          className="grid grid-cols-6 gap-1 sm:grid-cols-12"
        >
          {unitList.map((u) => (
            <label
              key={u}
              className="flex items-center justify-center gap-1 rounded border border-border px-1 py-2 text-xs has-checked:bg-accent-soft"
            >
              <input
                type="checkbox"
                name={locked ? undefined : `s${i}.unit`}
                value={u}
                defaultChecked={s?.units.includes(u) ?? false}
                disabled={locked}
                aria-label={t("facilities.setup.unit", { number: u })}
              />
              {u}
            </label>
          ))}
        </div>
        {locked ? (
          <>
            {s!.units.map((u) => (
              <input key={u} type="hidden" name={`s${i}.unit`} value={u} />
            ))}
            <p className="text-xs text-muted">
              {t("facilities.setup.upcoming", { count: s!.upcoming })}
            </p>
          </>
        ) : null}
      </div>
    );
  };
  const dateRow = (i: number): ReactNode => {
    const d = values.dates[i];
    return (
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block text-sm">
          {t("facilities.date")}
          <input
            type="date"
            name={`d${i}.date`}
            defaultValue={d?.date ?? ""}
            className={inputClass}
          />
        </label>
        {time(`d${i}.opens`, t("facilities.setup.opens"), d?.opens ?? "", true)}
        {time(`d${i}.closes`, t("facilities.setup.closes"), d?.closes ?? "", true)}
      </div>
    );
  };
  const listOf = (count: number, max: number, row: (i: number) => ReactNode) =>
    Array.from({ length: Math.min(count + 12, max) }, (_, i) => (
      <Fragment key={i}>{row(i)}</Fragment>
    ));
  const named = spaces.filter((s) => s.name && s.units.length > 0);
  const names = new Intl.ListFormat(locale, { type: "conjunction" });

  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-1">
        <PageHeading helpTopic="bookings.setup">
          {t("facilities.setup.title", { place: setup.location.name })}
        </PageHeading>
        <p className="text-sm text-muted">{t("facilities.setup.intro")}</p>
        <p className="text-sm">
          <a href={`/clubs/${club.id}/facilities`} className="underline">
            {t("facilities.title")}
          </a>
        </p>
      </div>
      {query.saved ? <Notice>{t("facilities.setup.saved")}</Notice> : null}
      <FormError code={query.error} />

      <form method="get" action={path} className="flex flex-wrap items-end gap-3">
        <label className="block text-sm">
          {t("facilities.setup.unitCount")}
          <input
            type="number"
            name="units"
            min={1}
            max={BOOKING_LIMITS.units}
            defaultValue={unitCount}
            aria-describedby="parts-hint"
            className={`${inputClass} w-28`}
            data-testid="booking-unit-count"
          />
        </label>
        <button type="submit" className={secondaryButtonClass} data-testid="booking-change-units">
          {t("facilities.setup.changeUnits")}
        </button>
        <p id="parts-hint" className="basis-full text-sm text-muted">
          {t("facilities.setup.partsHint")}
        </p>
      </form>

      <ActionForm
        action="booking-setup"
        back={`${path}?units=${unitCount}`}
        className="space-y-6"
        testId="booking-setup-form"
        guard
      >
        <input type="hidden" name="clubId" value={club.id} />
        <input type="hidden" name="locationId" value={locationId} />
        <input type="hidden" name="unitCount" value={unitCount} />
        <label className="flex items-center gap-2 font-medium">
          <input
            type="checkbox"
            name="active"
            defaultChecked={values.active}
            data-testid="booking-active"
          />
          {t("facilities.setup.active")}
        </label>

        <fieldset className="space-y-3">
          <legend className="text-lg font-semibold">{t("facilities.setup.spaces")}</legend>
          <p className="text-sm text-muted">{t("facilities.setup.spacesHint")}</p>
          <RowList
            // The rows are what the server has: shown again when that changes.
            key={JSON.stringify([unitCount, spaces])}
            rows={listOf(spaces.length, BOOKING_LIMITS.spaces, spaceRow)}
            initial={Math.max(spaces.length, moreRows("sprows"), 1)}
            countName="sprows"
            texts={{
              add: t("facilities.setup.addSpace"),
              remove: t("facilities.setup.removeSpace"),
            }}
            testId="booking-spaces"
            fallback={
              <button type="submit" name="more" value="sprows" className={secondaryButtonClass}>
                {t("facilities.setup.addSpace")}
              </button>
            }
          />
          {named.length > 1 ? (
            <div className="space-y-1 text-sm" data-testid="booking-examples">
              <p className="font-medium">{t("facilities.setup.examples")}</p>
              <ul className="list-inside list-disc">
                {collisionsOf(named).map(({ space, others }, i) => (
                  <li key={i}>
                    {others.length > 0
                      ? t("facilities.setup.example", {
                          space: space.name,
                          others: names.format(others.map((o) => o.name)),
                        })
                      : t("facilities.setup.exampleNone", { space: space.name })}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="text-lg font-semibold">{t("facilities.setup.hours")}</legend>
          <p className="text-sm text-muted">{t("facilities.setup.hoursHint")}</p>
          <div className="space-y-2">
            {WEEKDAYS.map((w) => {
              const day = weekday(w, "long");
              const h = values.weekly[w - 1]!;
              return (
                <div
                  key={w}
                  className="grid grid-cols-2 items-center gap-x-3 gap-y-1 sm:grid-cols-[7rem_1fr_1fr]"
                >
                  <span className="col-span-2 text-sm first-letter:uppercase sm:col-span-1">
                    {day}
                  </span>
                  {time(`w${w}.opens`, t("facilities.setup.opensOn", { day }), h.opens, false)}
                  {time(`w${w}.closes`, t("facilities.setup.closesOn", { day }), h.closes, false)}
                </div>
              );
            })}
          </div>
          <p className="font-medium">{t("facilities.setup.dates")}</p>
          <p className="text-sm text-muted">{t("facilities.setup.datesHint")}</p>
          <RowList
            key={JSON.stringify(values.dates)}
            rows={listOf(values.dates.length, BOOKING_LIMITS.dates, dateRow)}
            initial={Math.max(values.dates.length, moreRows("dtrows"), 1)}
            countName="dtrows"
            texts={{
              add: t("facilities.setup.addDate"),
              remove: t("facilities.setup.removeDate"),
            }}
            testId="booking-dates"
            fallback={
              <button type="submit" name="more" value="dtrows" className={secondaryButtonClass}>
                {t("facilities.setup.addDate")}
              </button>
            }
          />
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="text-lg font-semibold">{t("facilities.setup.rules")}</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block text-sm">
              {t("facilities.setup.slotMinutes")}
              <select
                name="slotMinutes"
                defaultValue={String(values.slotMinutes)}
                className={inputClass}
              >
                {[15, 30].map((m) => (
                  <option key={m} value={m}>
                    {t("facilities.setup.minutes", { count: m })}
                  </option>
                ))}
              </select>
            </label>
            {number("maxDaysAhead", t("facilities.setup.maxDaysAhead"), 1, 800)}
            {number("minHoursBefore", t("facilities.setup.minHoursBefore"), 0, 2160)}
            {number("bufferMinutes", t("facilities.setup.bufferMinutes"), 0, 240)}
            {number("freeCancelDays", t("facilities.setup.freeCancelDays"), 0, 365)}
          </div>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="direct" defaultChecked={values.direct} />
            {t("facilities.setup.direct")}
          </label>
          <fieldset className="pl-6">
            <legend className="text-sm">{t("facilities.setup.directDays")}</legend>
            <div className="flex flex-wrap gap-3">
              {WEEKDAYS.map((w) => (
                <label key={w} className="flex items-center gap-1 text-sm">
                  <input
                    type="checkbox"
                    name="directWeekday"
                    value={w}
                    defaultChecked={values.directWeekdays.includes(w)}
                    aria-label={weekday(w, "long")}
                  />
                  {weekday(w, "short")}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="flex items-center gap-2">
            <input type="checkbox" name="membersMayRent" defaultChecked={values.membersMayRent} />
            {t("facilities.setup.membersMayRent")}
          </label>
        </fieldset>

        {affected ? (
          <div
            role="alert"
            className="space-y-1 rounded-md bg-protected-soft px-3 py-2 text-sm"
            data-testid="booking-setup-effects"
          >
            <p className="font-medium">{t("facilities.setup.effects")}</p>
            {activities! > 0 ? (
              <p>{t("facilities.setup.effectActivities", { count: activities! })}</p>
            ) : null}
            {gone! > 0 ? (
              <p>{t("facilities.setup.effectSpaces", { count: gone!, times: times! })}</p>
            ) : null}
            <input type="hidden" name="confirm" value="1" />
          </div>
        ) : null}
        <button type="submit" className={buttonClass} data-testid="booking-setup-save">
          {affected ? t("facilities.setup.saveAnyway") : t("facilities.setup.save")}
        </button>
      </ActionForm>
    </div>
  );
}
