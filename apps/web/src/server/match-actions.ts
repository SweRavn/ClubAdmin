// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of match documentation (P3.22, ADR 0072): the club's own
// sports, the club's and the teams' formations, the switches for the match
// tools, corrections in a finished match's timeline, and written notes. A
// formation's places are typed as percent of the pitch. The API checks the
// values.

import {
  atTimeOfDay,
  type CreateMatchFormatInput,
  isUuid,
  MATCH_NOTE_TEXT_MAX,
  MATCH_PERIOD_KINDS,
  MATCH_PITCHES,
  MATCH_RULE_NOTE_MAX,
  type MatchFormatReference,
  type MatchPosition,
  MAX_ON_PITCH,
  momentAt,
  parseClock,
  type RecordMatchEventsInput,
  uuidv7,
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
const list = (form: FormData) => `/clubs/${text(form, "clubId")}/match-formats`;
const saved = (form: FormData, fallback: string) => {
  const path = safeReturnTo(text(form, "back"), fallback);
  return `${path}${path.includes("?") ? "&" : "?"}saved=1`;
};
const whole = (form: FormData, name: string): number | null => {
  const value = text(form, name);
  return /^\d{1,4}$/.test(value) ? Number(value) : null;
};

/** A sport as typed, or what is wrong per field. */
export function formatOf(
  form: FormData,
): { format: CreateMatchFormatInput } | { fields: Record<string, string> } {
  const fields: Record<string, string> = {};
  const name = text(form, "name").slice(0, 60);
  if (!name) fields.name = "required";
  const periodKind = MATCH_PERIOD_KINDS.find((k) => k === text(form, "periodKind")) ?? "time";
  const periodCount = whole(form, "periodCount");
  if (periodCount === null) fields.periodCount = "required";
  const minutes = whole(form, "periodMinutes");
  if (periodKind === "time" && !minutes) fields.periodMinutes = "required";
  const playersOnPitch = whole(form, "playersOnPitch");
  if (playersOnPitch === null) fields.playersOnPitch = "required";
  const fewest = whole(form, "minOnPitch") ?? playersOnPitch;
  if (fewest !== null && playersOnPitch !== null && (fewest < 1 || fewest > playersOnPitch)) {
    fields.minOnPitch = "invalid";
  }
  const points = periodKind === "set" ? whole(form, "points") : null;
  const pitch = MATCH_PITCHES.find((p) => p === text(form, "pitch")) ?? "plain";
  if (periodCount === null || playersOnPitch === null || Object.keys(fields).length > 0) {
    return { fields };
  }
  return {
    format: {
      name,
      sport: text(form, "sport").slice(0, 50) || name.slice(0, 50),
      periodKind,
      periodCount,
      periodSeconds: periodKind === "time" ? (minutes ?? 0) * 60 : null,
      clockStops: form.get("clockStops") !== null,
      playersOnPitch,
      pitch,
      // Always there, so that the API knows that the points were asked for too.
      minOnPitch: fewest ?? playersOnPitch,
      ...(points
        ? {
            ways: [
              {
                key: "own",
                periodKind,
                periodCount,
                periodSeconds: null,
                points,
                lastPoints: whole(form, "lastPoints") ?? points,
                lead: whole(form, "lead") ?? 1,
                setsToWin: form.has("allSets") ? null : Math.floor(periodCount / 2) + 1,
              },
            ],
          }
        : {}),
    },
  };
}

/** The positions as typed: rows `p<n>-…`, with the goalkeeper's row in `goalkeeper`. */
export function positionsOf(
  form: FormData,
): { positions: MatchPosition[] } | { fields: Record<string, string> } {
  const fields: Record<string, string> = {};
  const positions: MatchPosition[] = [];
  const goalkeeper = text(form, "goalkeeper");
  for (let i = 0; i < MAX_ON_PITCH && form.has(`p${i}-id`); i++) {
    const label = text(form, `p${i}-label`).slice(0, 4);
    const name = text(form, `p${i}-name`).slice(0, 40);
    if (!label) fields[`p${i}-label`] = "required";
    if (!name) fields[`p${i}-name`] = "required";
    const place = (axis: "x" | "y") => {
      const value = whole(form, `p${i}-${axis}`);
      if (value === null || value > 100) {
        fields[`p${i}-${axis}`] = "invalid";
        return 0;
      }
      return value / 100;
    };
    positions.push({
      id: text(form, `p${i}-id`),
      label,
      name,
      x: place("x"),
      y: place("y"),
      goalkeeper: goalkeeper === String(i),
    });
  }
  return Object.keys(fields).length > 0 ? { fields } : { positions };
}

/** "key:football_7" or "id:<uuid>", as the pages write a sport in a link and a form. */
export function formatReference(value: string): MatchFormatReference | null {
  if (value.startsWith("id:") && isUuid(value.slice(3))) return { id: value.slice(3) };
  if (/^key:[a-z][a-z0-9_-]{1,59}$/.test(value)) return { key: value.slice(4) };
  return null;
}

/** Where a formation is kept: the team's own, or the club's. */
const formationsPath = (form: FormData): string | null => {
  const clubId = id(form, "clubId");
  const groupId = text(form, "groupId");
  if (!clubId || (groupId && !isUuid(groupId))) return null;
  return groupId
    ? `/api/v1/groups/${groupId}/match-formations`
    : `/api/v1/clubs/${clubId}/match-formations`;
};

/** The web as a device in the match's log: whoever corrects there keeps the tool from then on. */
export const WEB_DEVICE_ID = "0199a000-0000-7000-8000-0000000000fe";

const matchPage = (form: FormData) => `/activities/${text(form, "activityId")}/match`;
const flagged = (path: string, flag: string) => `${path}${path.includes("?") ? "&" : "?"}${flag}`;

/**
 * An event's corrected moment: a clock event by the time of day, between the
 * clock's events around it (`after`, `before`); another by the period clock,
 * from when the period ran (`runs`, pairs of epoch ms).
 */
export function correctedMoment(form: FormData): number | { fields: Record<string, string> } {
  const at = Number(text(form, "at"));
  const typed = text(form, "time");
  if (!Number.isSafeInteger(at) || at <= 0) return { fields: { time: "invalid" } };
  if (text(form, "tool") === "clock") {
    const moment = atTimeOfDay(at, text(form, "shown"), typed);
    if (moment === null) return { fields: { time: "invalid_time" } };
    const [after, before] = [Number(text(form, "after")), Number(text(form, "before"))];
    if ((after && moment < after) || (before && moment > before)) {
      return { fields: { time: "match_time_order" } };
    }
    return moment;
  }
  const ms = parseClock(typed);
  const runs = text(form, "runs")
    .split(",")
    .map((pair) => pair.split("-").map(Number))
    .flatMap(([from, to]) => (from && to ? [{ period: 1, from, to }] : []));
  const moment = ms === null ? null : momentAt({ runs }, 1, ms);
  return moment ?? { fields: { time: "match_time_invalid" } };
}

/** The payload of the event as the page showed it; the API checks it. */
const payloadOf = (form: FormData): Record<string, unknown> | null => {
  try {
    const value: unknown = JSON.parse(text(form, "payload") || "{}");
    return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

type NoteFields = { text: string; shared: boolean; occurredAt: string };
const noteCall = (form: FormData, noteId: string | null, note: NoteFields) => {
  const activityId = id(form, "activityId");
  if (!activityId || !noteId) return null;
  return {
    path: `/api/v1/activities/${activityId}/match/notes/${noteId}`,
    method: "PUT" as const,
    body: { ...note, text: note.text || null, sentAt: new Date().toISOString() },
  };
};

/** The forms of a team as the page has them: "key:volleyball id:<uuid>", in order. */
const formatReferences = (value: string): MatchFormatReference[] | null => {
  const all = value.split(" ").filter(Boolean).map(formatReference);
  return all.every((r) => r !== null) ? all : null;
};

export const MATCH_ACTIONS: Record<string, FormAction> = {
  // The team's forms with one more, one less, or another first (P3.24).
  "group-match-formats": {
    call: (form) => {
      const groupId = id(form, "groupId");
      const formats = formatReferences(text(form, "formats"));
      if (!groupId || !formats) return null;
      return {
        path: `/api/v1/groups/${groupId}/match-formats`,
        method: "PUT",
        body: { formats },
      };
    },
    done: (form) => saved(form, `/groups/${text(form, "groupId")}/rules`),
  },
  "group-match-formats-add": {
    call: (form) => {
      const groupId = id(form, "groupId");
      const formats = formatReferences(text(form, "formats"));
      const added = formatReference(text(form, "format"));
      if (!groupId || !formats || !added) return null;
      return {
        path: `/api/v1/groups/${groupId}/match-formats`,
        method: "PUT",
        body: { formats: [...formats, added] },
      };
    },
    done: (form) => saved(form, `/groups/${text(form, "groupId")}/rules`),
  },
  "match-rule-note": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const format = formatReference(text(form, "format"));
      if (!clubId || !format) return null;
      return {
        path: `/api/v1/clubs/${clubId}/match-formats/${"id" in format ? format.id : format.key}/rules`,
        method: "PUT",
        body: { note: text(form, "note").slice(0, MATCH_RULE_NOTE_MAX) || null },
      };
    },
    done: (form) => saved(form, list(form)),
  },
  // A new time, or `remove`: a new event in the log that replaces the old one.
  "match-event-correct": {
    call: (form) => {
      const activityId = id(form, "activityId");
      const eventId = id(form, "eventId");
      const payload = payloadOf(form);
      const tool = text(form, "tool");
      if (!activityId || !eventId || !payload || !tool) return null;
      const remove = form.has("remove");
      const moment = remove ? Number(text(form, "at")) : correctedMoment(form);
      if (typeof moment !== "number") return { invalid: "invalid_input", fields: moment.fields };
      const now = Date.now();
      const events: RecordMatchEventsInput["events"] = [];
      if (text(form, "claim") === "true") {
        events.push({
          id: uuidv7(now),
          tool,
          type: "keeper_claimed",
          payload: { takeover: true },
          occurredAt: new Date(now).toISOString(),
        });
      }
      events.push({
        id: uuidv7(now + 1),
        tool,
        type: remove ? "voided" : text(form, "type"),
        payload: remove ? {} : payload,
        occurredAt: new Date(moment).toISOString(),
        replacesEventId: eventId,
      });
      return {
        path: `/api/v1/activities/${activityId}/match/events`,
        method: "POST",
        body: { deviceId: WEB_DEVICE_ID, sentAt: new Date(now).toISOString(), events },
      };
    },
    done: (form, result) => {
      const results = (result as { results?: { status: string }[] } | null)?.results ?? [];
      const refused = results.some((r) => r.status === "refused");
      return flagged(matchPage(form), refused ? "error=match_event_refused" : "saved=1");
    },
  },
  "match-note-add": {
    call: (form) => {
      const written = text(form, "text").slice(0, MATCH_NOTE_TEXT_MAX);
      if (!written) return { invalid: "invalid_input", fields: { text: "required" } };
      return noteCall(form, uuidv7(), {
        text: written,
        shared: form.has("shared"),
        occurredAt: new Date().toISOString(),
      });
    },
    done: matchPage,
  },
  // The text as typed, or as it is with sharing turned on or off.
  "match-note-update": {
    call: (form) =>
      noteCall(form, id(form, "noteId"), {
        text: text(form, "text").slice(0, MATCH_NOTE_TEXT_MAX),
        shared: text(form, "shared") === "true",
        occurredAt: text(form, "occurredAt"),
      }),
    done: matchPage,
  },
  "match-note-delete": {
    call: (form) => {
      const activityId = id(form, "activityId");
      const noteId = id(form, "noteId");
      if (!activityId || !noteId) return null;
      return {
        path: `/api/v1/activities/${activityId}/match/notes/${noteId}`,
        method: "DELETE",
      };
    },
    done: matchPage,
  },
  "update-club-match-settings": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const name = (["matchPlayingTime", "matchScore", "matchNotes"] as const).find((n) =>
        form.has(n),
      );
      const value = name ? text(form, name) : "";
      if (!clubId || !name || (value !== "true" && value !== "false")) return null;
      return {
        path: `/api/v1/clubs/${clubId}/settings`,
        method: "PATCH",
        body: { [name]: value === "true" },
      };
    },
    done: (form) => {
      const path = safeReturnTo(text(form, "back"), `/clubs/${text(form, "clubId")}/settings`);
      return `${path}${path.includes("?") ? "&" : "?"}updated=1`;
    },
  },
  "match-format-create": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const typed = formatOf(form);
      if (!clubId) return null;
      if ("fields" in typed) return { invalid: "invalid_input", fields: typed.fields };
      return {
        path: `/api/v1/clubs/${clubId}/match-formats`,
        method: "POST",
        body: typed.format,
      };
    },
    done: (form) => saved(form, list(form)),
    apiFields: { periodSeconds: "periodMinutes" },
  },
  "match-format-update": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const formatId = id(form, "formatId");
      const typed = formatOf(form);
      if (!clubId || !formatId) return null;
      if ("fields" in typed) return { invalid: "invalid_input", fields: typed.fields };
      return {
        path: `/api/v1/clubs/${clubId}/match-formats/${formatId}`,
        method: "PATCH",
        body: { format: typed.format },
      };
    },
    done: (form) => saved(form, list(form)),
    apiFields: { periodSeconds: "periodMinutes" },
  },
  "match-format-archive": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const formatId = id(form, "formatId");
      if (!clubId || !formatId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/match-formats/${formatId}`,
        method: "PATCH",
        body: { archived: text(form, "archived") === "true" },
      };
    },
    done: (form) => saved(form, list(form)),
  },
  // Leads back to the list, where the new formation is (ADR 0055).
  "match-formation-create": {
    call: (form) => {
      const path = formationsPath(form);
      const format = formatReference(text(form, "format"));
      const name = text(form, "name").slice(0, 60);
      const typed = positionsOf(form);
      if (!path || !format) return null;
      const fields = {
        ...(name ? {} : { name: "required" }),
        ...("fields" in typed ? typed.fields : {}),
      };
      if (!name || "fields" in typed) return { invalid: "invalid_input", fields };
      return { path, method: "POST", body: { format, name, positions: typed.positions } };
    },
    done: (form) => `${list(form)}?saved=1`,
  },
  "match-formation-update": {
    call: (form) => {
      const path = formationsPath(form);
      const formationId = id(form, "formationId");
      const name = text(form, "name").slice(0, 60);
      const typed = positionsOf(form);
      if (!path || !formationId) return null;
      const fields = {
        ...(name ? {} : { name: "required" }),
        ...("fields" in typed ? typed.fields : {}),
      };
      if (!name || "fields" in typed) return { invalid: "invalid_input", fields };
      return {
        path: `${path}/${formationId}`,
        method: "PATCH",
        body: { name, positions: typed.positions },
      };
    },
    done: (form) => `${list(form)}?saved=1`,
  },
  "match-formation-archive": {
    call: (form) => {
      const path = formationsPath(form);
      const formationId = id(form, "formationId");
      if (!path || !formationId) return null;
      return {
        path: `${path}/${formationId}`,
        method: "PATCH",
        body: { archived: text(form, "archived") === "true" },
      };
    },
    done: (form) => saved(form, list(form)),
  },
};
