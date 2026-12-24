// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of facility booking (P3.15, ADR 0079): a place's setup,
// asking for a time, deciding and cancelling. The API checks the values and
// the rules.

import {
  BOOKING_LIMITS,
  BOOKING_PURPOSES,
  isUuid,
  type UpdateBookingSetupInput,
} from "@laganda/shared";

import type { FormAction } from "./form-action.ts";
import { safeReturnTo } from "./return-to.ts";

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};
const id = (form: FormData, name: string): string | null => {
  const value = text(form, name);
  return isUuid(value) ? value : null;
};
const all = (form: FormData, name: string): string[] =>
  form.getAll(name).filter((v): v is string => typeof v === "string" && v !== "");
const numbers = (form: FormData, name: string): number[] =>
  all(form, name).map(Number).filter(Number.isInteger);
const count = (form: FormData, name: string): number => Number(text(form, name) || "0");
/** Midnight at the end of a day, which a time field writes 00:00. */
export const endTimeOf = (value: string): string => (value === "00:00" ? "24:00" : value);
const flagged = (path: string, flag: string) => `${path}${path.includes("?") ? "&" : "?"}${flag}`;
const saved = (form: FormData, fallback: string, what: string) =>
  flagged(safeReturnTo(text(form, "back"), fallback), `saved=${what}`);

/**
 * A place's setup as typed: spaces `s<n>.…`, opening hours `w<weekday>.…`,
 * dates that differ `d<n>.…`. Rows without a name or a date are left out.
 */
export function bookingSetupOf(
  form: FormData,
): { setup: UpdateBookingSetupInput } | { fields: Record<string, string> } {
  const wrong: Record<string, string> = {};
  const names = new Set<string>();
  const spaces: UpdateBookingSetupInput["spaces"] = [];
  for (let i = 0; i < BOOKING_LIMITS.spaces; i++) {
    const name = text(form, `s${i}.name`).slice(0, 60);
    if (!name) continue;
    const spaceId = id(form, `s${i}.id`);
    const units = numbers(form, `s${i}.unit`);
    if (units.length === 0) wrong[`s${i}.unit`] = "booking_units";
    if (names.has(name.toLowerCase())) wrong[`s${i}.name`] = "booking_space_name";
    names.add(name.toLowerCase());
    spaces.push({ ...(spaceId ? { id: spaceId } : {}), name, units });
  }
  if (spaces.length === 0) wrong["s0.name"] = "required";
  const range = (row: string) => {
    const opens = text(form, `${row}.opens`);
    const closes = endTimeOf(text(form, `${row}.closes`));
    if (!opens && !closes) return null;
    if (!opens) wrong[`${row}.opens`] = "required";
    else if (!closes) wrong[`${row}.closes`] = "required";
    else if (closes <= opens) wrong[`${row}.closes`] = "booking_hours";
    return { opens, closes };
  };
  const weekly: UpdateBookingSetupInput["hours"]["weekly"] = [];
  for (let weekday = 1; weekday <= 7; weekday++) {
    const open = range(`w${weekday}`);
    if (open) weekly.push({ weekday, ...open });
  }
  const dates: UpdateBookingSetupInput["hours"]["dates"] = [];
  for (let i = 0; i < BOOKING_LIMITS.dates; i++) {
    const date = text(form, `d${i}.date`);
    if (!date) continue;
    dates.push({ date, ...(range(`d${i}`) ?? { opens: null, closes: null }) });
  }
  if (Object.keys(wrong).length > 0) return { fields: wrong };
  return {
    setup: {
      active: form.has("active"),
      unitCount: count(form, "unitCount"),
      slotMinutes: text(form, "slotMinutes") === "15" ? 15 : 30,
      maxDaysAhead: count(form, "maxDaysAhead"),
      minHoursBefore: count(form, "minHoursBefore"),
      bufferMinutes: count(form, "bufferMinutes"),
      freeCancelDays: count(form, "freeCancelDays"),
      directFor: form.has("direct") ? "groups" : "none",
      directWeekdays: numbers(form, "directWeekday"),
      membersMayRent: form.has("membersMayRent"),
      spaces,
      hours: { weekly, dates },
      confirm: text(form, "confirm") === "1",
    },
  };
}

const setupPath = (form: FormData) =>
  `/clubs/${text(form, "clubId")}/facilities/${text(form, "locationId")}/settings`;
const requestPath = (form: FormData) => `/booking-requests/${text(form, "requestId")}`;

interface SetupResult {
  saved?: boolean;
  effects?: { activities?: number; spaces?: { upcoming?: number }[] };
}

export const BOOKING_ACTIONS: Record<string, FormAction> = {
  "booking-setup": {
    call(form) {
      const clubId = id(form, "clubId");
      const locationId = id(form, "locationId");
      if (!clubId || !locationId) return null;
      const read = bookingSetupOf(form);
      if ("fields" in read) return { invalid: "invalid_input", fields: read.fields };
      return {
        path: `/api/v1/clubs/${clubId}/locations/${locationId}/booking-setup`,
        method: "PUT",
        body: read.setup,
      };
    },
    // Something planned is affected: nothing is saved until it is confirmed.
    unfinished: (result) => (result as SetupResult | null)?.saved === false,
    done(form, result) {
      const { saved: done, effects } = (result ?? {}) as SetupResult;
      if (done !== false) return `${setupPath(form)}?saved=1`;
      const spaces = effects?.spaces ?? [];
      const times = spaces.reduce((sum, s) => sum + (s.upcoming ?? 0), 0);
      return `${setupPath(form)}?draft=1&affected=${effects?.activities ?? 0}-${spaces.length}-${times}&units=${count(form, "unitCount")}`;
    },
  },
  // For a group, for oneself, or a blocked time (`who`), after the check.
  "booking-request": {
    call(form) {
      const clubId = id(form, "clubId");
      const spaceId = id(form, "spaceId");
      const who = text(form, "who");
      const groupId = who.startsWith("group:") ? who.slice(6) : null;
      if (!clubId || !spaceId || (groupId ? !isUuid(groupId) : who !== "me" && who !== "none")) {
        return null;
      }
      const purpose = BOOKING_PURPOSES.find((p) => p === text(form, "purpose"));
      if (!purpose) return { invalid: "invalid_input", fields: { purpose: "required" } };
      const skipDates = text(form, "only") === "free" ? all(form, "taken") : [];
      const body = {
        spaceId,
        purpose,
        note: text(form, "note") || null,
        date: text(form, "date"),
        startTime: text(form, "start"),
        endTime: endTimeOf(text(form, "end")),
        repeatUntil: text(form, "until") || null,
        ...(skipDates.length > 0 ? { skipDates } : {}),
      };
      return groupId
        ? { path: `/api/v1/groups/${groupId}/booking-requests`, method: "POST", body }
        : {
            path: `/api/v1/clubs/${clubId}/booking-requests`,
            method: "POST",
            body: { ...body, renter: who },
          };
    },
    done(form, result) {
      const request = result as { id?: string; status?: string } | null;
      return isUuid(request?.id ?? "")
        ? `/booking-requests/${request!.id}?saved=${request!.status === "approved" ? "booked" : "created"}`
        : `/clubs/${text(form, "clubId")}/facilities`;
    },
    apiFields: { startTime: "start", endTime: "end", repeatUntil: "until" },
  },
  "booking-decide": {
    call(form) {
      const requestId = id(form, "requestId");
      const decision = text(form, "decision");
      if (!requestId || !decision) return null;
      const reason = text(form, "reason");
      if (decision === "decline" && !reason) {
        return { invalid: "invalid_input", fields: { reason: "required" } };
      }
      return {
        path: `/api/v1/booking-requests/${requestId}/decision`,
        method: "POST",
        body: { decision, reason: reason || null },
      };
    },
    done: (form) => saved(form, requestPath(form), "answered"),
  },
  // One time (`bookingId`), or everything that is left of the request.
  "booking-cancel": {
    call(form) {
      const requestId = id(form, "requestId");
      const bookingId = id(form, "bookingId");
      if (!requestId) return null;
      return {
        path: bookingId
          ? `/api/v1/bookings/${bookingId}/cancellation`
          : `/api/v1/booking-requests/${requestId}/cancellation`,
        method: "POST",
        body: {},
      };
    },
    done: (form) => saved(form, requestPath(form), "cancelled"),
  },
};
