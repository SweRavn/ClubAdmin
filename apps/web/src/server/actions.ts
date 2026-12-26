// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of the joining pages (P1.1): each turns a posted form into one
// API call and a redirect (success or `?error=<detail>` back to the form), so
// the pages work without client JavaScript. The route handler
// (app/actions/[action]/route.ts) checks the session and the CSRF token.

import {
  ACTIVITY_KINDS,
  addChildInput,
  addMemberFormInput,
  ADMISSION_MODES,
  AGENDA_ITEM_KEYS,
  ANNOUNCEMENT_CHANNELS,
  ATTENDANCE_ROLES,
  ATTENDANCE_STATUSES,
  BOARD_SETTING_KEYS,
  CHAT_PUSH_SETTINGS,
  CHAT_REPORT_OUTCOMES,
  CHAT_REPORT_REASONS,
  CLUB_ADMINISTRATORS_MAX,
  CLUB_PHONE_NUMBERS_MAX,
  CLUB_SETTINGS,
  type ClubSettingDefinition,
  CONSENT_PURPOSES,
  DUTY_CHILD_CONTACTS,
  DUTY_SWAP_KINDS,
  DUTY_VISIBILITIES,
  EMAIL_MODES,
  EVENT_ACTIVITIES_MAX,
  EVENT_QUESTIONS_MAX,
  type EventQuestion,
  GENDER_CATEGORIES,
  GROUP_FUNCTIONS,
  GROUP_KINDS,
  GUARDIANSHIP_KINDS,
  GUARDIANSHIP_RIGHTS,
  type GuardianshipRight,
  HOME_AWAY,
  isLinkedGuardianshipKind,
  isUuid,
  linkedPersonInput,
  type MatchFormatReference,
  MEMBER_EXPORT_COLUMNS,
  type MemberExportColumn,
  MEMBERSHIP_TYPES,
  MyPrivacyCaseSchema,
  NOTIFICATION_CATEGORIES,
  parseEmailList,
  PICTURE_REMOVAL_REASONS,
  PRIVACY_CASE_KINDS,
  PRIVACY_CASE_OUTCOMES,
  PRIVACY_CASE_TEXT_MAX,
  type ProfileReference,
  QUESTION_TYPES,
  RegisterFilterSchema,
  RESPONSE_MODES,
  RESPONSE_STATUSES,
  TASK_ASSIGNMENT_STATUSES,
  TRANSPORT_MODES,
  WAITLIST_MODES,
  WAITLIST_PRIORITY_REASONS,
  WAITLIST_REMOVAL_REASONS,
  zonedTime,
} from "@laganda/shared";

import { ACCOUNTING_ACTIONS, parseAmount } from "./accounting-actions.ts";
import { AUTOMATION_ACTIONS_MAP } from "./automation-actions.ts";
import { BOOKING_ACTIONS } from "./booking-actions.ts";
import { BUDGET_ACTIONS } from "./budget-actions.ts";
import { CASH_DESK_ACTIONS } from "./cash-desk-actions.ts";
import { CLUB_LOOK_ACTIONS } from "./club-look-actions.ts";
import { collectionInputOf } from "./collection-form.ts";
import { FEE_ACTIONS } from "./fee-actions.ts";
import { HOSTING_ACTIONS } from "./hosting-actions.ts";
import { formatReference, MATCH_ACTIONS } from "./match-actions.ts";
import { clubNote, OPS_ACTIONS } from "./ops-actions.ts";
import { PAYMENT_ACTIONS } from "./payment-actions.ts";
import { PAYOUT_ACTIONS } from "./payout-actions.ts";
import { detailsOf, PROFILE_ACTIONS, profileReference } from "./profile-actions.ts";
import { PUBLIC_POST_ACTIONS } from "./public-post-actions.ts";
import { PUBLIC_SITE_ACTIONS } from "./public-site-actions.ts";
import { safeReturnTo } from "./return-to.ts";
import { recurrenceFrom, requestLeadFrom } from "./series-form.ts";
import { SETUP_ACTIONS } from "./setup-actions.ts";
import { SUPPORT_ACTIONS } from "./support-actions.ts";
import { TRAINING_ACTIONS } from "./training-actions.ts";
import { WATCH_ACTIONS } from "./watch-actions.ts";

export type { ApiCall, FormAction, InvalidForm } from "./form-action.ts";
import type { ApiCall, FormAction, InvalidForm } from "./form-action.ts";

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};
const id = (form: FormData, name: string): string | null => {
  const value = text(form, name);
  return isUuid(value) ? value : null;
};
const optional = (value: string) => (value === "" ? undefined : value);
/** A person's name from a form, or null when a part is missing. */
const nameFields = (form: FormData): Record<string, string> | null => {
  const fields = ["givenName", "familyName"].map((field) => [field, text(form, field)] as const);
  return fields.every(([, value]) => value !== "") ? Object.fromEntries(fields) : null;
};
const back = (form: FormData, fallback = "/") => safeReturnTo(text(form, "back"), fallback);
const withParam = (path: string, key: string, value: string) =>
  `${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;

/** A role's names from the form (nameSv, nameEn, nameNb); null without any. */
function roleNames(form: FormData): Record<string, string> | null {
  const names: Record<string, string> = {};
  for (const [key, field] of [
    ["sv", "nameSv"],
    ["en", "nameEn"],
    ["nb", "nameNb"],
  ] as const) {
    const value = text(form, field).slice(0, 60);
    if (value) names[key] = value;
  }
  return Object.keys(names).length > 0 ? names : null;
}

/** A club type's or template role's names: all three languages, or null. */
function typeNames(form: FormData): { sv: string; en: string; nb: string } | null {
  const sv = text(form, "nameSv").slice(0, 60);
  const en = text(form, "nameEn").slice(0, 60);
  const nb = text(form, "nameNb").slice(0, 60);
  return sv && en && nb ? { sv, en, nb } : null;
}

/** A club type's one sentence per language (any of them), or undefined. */
function typeDescriptions(form: FormData): Record<string, string> | undefined {
  const texts: Record<string, string> = {};
  for (const [key, field] of [
    ["sv", "descriptionSv"],
    ["en", "descriptionEn"],
    ["nb", "descriptionNb"],
  ] as const) {
    const value = text(form, field).slice(0, 300);
    if (value) texts[key] = value;
  }
  return Object.keys(texts).length > 0 ? texts : undefined;
}

/** The ticked permissions of a role form. */
const permissionsOf = (form: FormData): string[] =>
  form
    .getAll("permission")
    .filter((v): v is string => typeof v === "string" && /^[a-z_.]{3,60}$/.test(v));

/** The register filter carried by the export form (hidden fields, as in the list's URL). */
function exportFilter(form: FormData): Record<string, unknown> {
  const raw: Record<string, unknown> = {};
  for (const key of Object.keys(RegisterFilterSchema.shape)) {
    const value = text(form, `filter.${key}`);
    if (!value) continue;
    raw[key] =
      key === "status" || key === "type"
        ? value.split(",")
        : key === "bornFrom" || key === "bornTo"
          ? Number(value)
          : value;
  }
  const parsed = RegisterFilterSchema.safeParse(raw);
  return parsed.success ? parsed.data : {};
}

/** Checked rights of a relative or contact person (checkboxes named "right"). */
const rightsOf = (form: FormData): GuardianshipRight[] =>
  form
    .getAll("right")
    .filter((r): r is GuardianshipRight => (GUARDIANSHIP_RIGHTS as readonly unknown[]).includes(r));
const kindOf = (form: FormData) => {
  const kind = text(form, "kind");
  return (GUARDIANSHIP_KINDS as readonly string[]).includes(kind) ? kind : null;
};
const isLinked = isLinkedGuardianshipKind;
/** A person without login (name, phone) from the form's person fields. */
const newPerson = (form: FormData) => linkedPersonInput((name) => text(form, name));

/** Families (P1.3). */
const FAMILY_ACTIONS: Record<string, FormAction> = {
  "add-child": {
    call: (form) => {
      const country = text(form, "pinCountry");
      const pin = text(form, "personalIdentityNumber");
      return {
        path: "/api/v1/me/wards",
        method: "POST",
        body: addChildInput((name) => text(form, name), {
          kind: text(form, "kind") === "legal_guardian" ? "legal_guardian" : "parent",
          ...(pin ? { personalIdentityNumber: { country: country || "SE", value: pin } } : {}),
          // P1.12: created protected; the guardian is asked to protect themselves too.
          ...(text(form, "protectedIdentity") === "1" ? { protectedIdentity: true } : {}),
        }),
      };
    },
    done: (form) => {
      const path = withParam(back(form, "/me/family"), "added", "1");
      return text(form, "protectedIdentity") === "1"
        ? withParam(path, "protectedChild", "1")
        : path;
    },
  },
  "invite-guardian": {
    call: (form) => {
      const wardId = id(form, "wardId");
      const kind = kindOf(form);
      if (!wardId || !kind) return null;
      return {
        path:
          wardId === text(form, "selfId")
            ? "/api/v1/me/trusted-people"
            : `/api/v1/me/wards/${wardId}/guardian-invitations`,
        method: "POST",
        body: {
          email: text(form, "email"),
          kind,
          ...(isLinked(kind) ? { rights: rightsOf(form) } : {}),
        },
      };
    },
    done: (form) => withParam(back(form, "/me/family"), "invited", "1"),
  },
  "add-linked-person": {
    call: (form) => {
      const wardId = id(form, "wardId");
      const kind = kindOf(form);
      if (!wardId || !kind || !isLinked(kind)) return null;
      return {
        path:
          wardId === text(form, "selfId")
            ? "/api/v1/me/trusted-people"
            : `/api/v1/me/wards/${wardId}/guardians`,
        method: "POST",
        body: { person: newPerson(form), kind, rights: rightsOf(form) },
      };
    },
    done: (form) => withParam(back(form, "/me/family"), "linked", "1"),
  },
  "resend-guardian-invitation": {
    call: (form) => {
      const invitationId = id(form, "invitationId");
      return invitationId
        ? { path: `/api/v1/guardian-invitations/${invitationId}/resend`, method: "POST" }
        : null;
    },
    done: (form) => withParam(back(form, "/me/family"), "resent", "1"),
  },
  "revoke-guardian-invitation": {
    call: (form) => {
      const invitationId = id(form, "invitationId");
      return invitationId
        ? { path: `/api/v1/guardian-invitations/${invitationId}/revoke`, method: "POST" }
        : null;
    },
    done: (form) => back(form, "/me/family"),
  },
  "update-guardian-rights": {
    call: (form) => {
      const guardianshipId = id(form, "guardianshipId");
      return guardianshipId
        ? {
            path: `/api/v1/guardianships/${guardianshipId}`,
            method: "PATCH",
            body: { rights: rightsOf(form) },
          }
        : null;
    },
    done: (form) => withParam(back(form, "/me/family"), "updated", "1"),
  },
  "end-guardianship": {
    call: (form) => {
      const guardianshipId = id(form, "guardianshipId");
      if (!guardianshipId || text(form, "confirm") !== "on") return null;
      return { path: `/api/v1/guardianships/${guardianshipId}/end`, method: "POST" };
    },
    done: (form) => withParam(back(form, "/me/family"), "ended", "1"),
  },
  "accept-guardian-invitation": {
    call: (form) => {
      const token = text(form, "token");
      return token
        ? { path: "/api/v1/guardian-invitations/accept", method: "POST", body: { token } }
        : null;
    },
    done: (_form, result) =>
      (result as { suggestProtection?: boolean } | null)?.suggestProtection
        ? "/me/family?accepted=protected"
        : "/me/family?accepted=1",
  },
  "give-own-login": {
    call: (form) => {
      const personId = id(form, "personId");
      return personId
        ? {
            path: `/api/v1/people/${personId}/own-login-invitations`,
            method: "POST",
            body: { email: text(form, "email") },
          }
        : null;
    },
    done: (form) => withParam(back(form, "/me/family"), "ownLogin", "1"),
  },
  "merge-people": {
    call: (form) => {
      const personId = id(form, "personId");
      const duplicateId = id(form, "duplicatePersonId");
      const clubId = id(form, "clubId");
      if (!personId || !duplicateId) return null;
      return {
        path: `/api/v1/people/${personId}/merge${clubId ? `?clubId=${clubId}` : ""}`,
        method: "POST",
        body: { duplicatePersonId: duplicateId },
      };
    },
    done: (form) => withParam(back(form, "/me/family"), "merged", "1"),
  },
  "undo-merge": {
    call: (form) => {
      const mergeId = id(form, "mergeId");
      const clubId = id(form, "clubId");
      return mergeId
        ? {
            path: `/api/v1/people/merges/${mergeId}/undo${clubId ? `?clubId=${clubId}` : ""}`,
            method: "POST",
          }
        : null;
    },
    done: (form) => withParam(back(form, "/me/family"), "undone", "1"),
  },
  "adult-decision": {
    call: (form) => {
      const guardianshipId = id(form, "guardianshipId");
      const decision = text(form, "decision");
      if (!guardianshipId || (decision !== "keep" && decision !== "end")) return null;
      return {
        path: `/api/v1/me/adult-guardians/${guardianshipId}/decision`,
        method: "POST",
        body: { decision },
      };
    },
    done: (form) => withParam(back(form, "/me/family/adult"), "decided", "1"),
  },
  "club-add-guardian": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const personId = id(form, "personId");
      const kind = kindOf(form);
      if (!clubId || !personId || !kind) return null;
      const existing = id(form, "guardianPersonId");
      return {
        path: `/api/v1/clubs/${clubId}/members/${personId}/guardians`,
        method: "POST",
        body: {
          guardian: existing ? { personId: existing } : { person: newPerson(form) },
          kind,
          ...(isLinked(kind)
            ? { rights: rightsOf(form), consentNote: optional(text(form, "consentNote")) }
            : {}),
        },
      };
    },
    done: (form) => withParam(back(form), "updated", "1"),
  },
  "club-end-guardianship": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const guardianshipId = id(form, "guardianshipId");
      if (!clubId || !guardianshipId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/guardianships/${guardianshipId}/end`,
        method: "POST",
        body: { reason: optional(text(form, "reason")) },
      };
    },
    done: (form) => withParam(back(form), "updated", "1"),
  },
};

// Activities (P1.4). Times are entered in the club's time zone (hidden field
// timeZone) and sent as UTC instants.
const oneOf = <T extends string>(values: readonly T[], value: string): T | null =>
  (values as readonly string[]).includes(value) ? (value as T) : null;
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
const isTime = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
/** The instant of the form's local date and time, null if missing or not a real local time. */
function instant(form: FormData, date: string, time: string): string | null {
  const day = text(form, date);
  const clock = text(form, time);
  const zone = text(form, "timeZone");
  if (!isDate(day) || !isTime(clock) || !zone) return null;
  return zonedTime(day, clock, zone)?.toISOString() ?? null;
}
/** Text fields that are cleared when empty (PATCH) or left out (POST). */
function clearable(
  form: FormData,
  names: readonly string[],
  clear: boolean,
): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const name of names) {
    const value = text(form, name);
    if (value) out[name] = value;
    else if (clear) out[name] = null;
  }
  return out;
}
/** A club location, or a free-text place, or neither. */
const placeOf = (form: FormData, clear: boolean) => {
  const locationId = id(form, "locationId");
  // In a list with "another place", a text is only meant when that is chosen (P3.33).
  const meant = text(form, "placeChoice") !== "1" || text(form, "locationId") === "other";
  const locationText = meant ? text(form, "locationText") : "";
  if (locationId) return { locationId, ...(clear ? { locationText: null } : {}) };
  if (locationText) return { locationText, ...(clear ? { locationId: null } : {}) };
  return clear ? { locationId: null, locationText: null } : {};
};
const datesOf = (value: string) => value.split(/[\s,;]+/).filter(isDate);
/** Hours before the start (0–336) from the deadline field, null if empty, undefined if invalid. */
function deadlineHours(form: FormData): number | null | undefined {
  const value = text(form, "respondByHours");
  if (value === "") return null;
  const hours = Number(value.replace(",", "."));
  return Number.isFinite(hours) && hours >= 0 && hours <= 336 ? hours : undefined;
}
/** The series fields of the create, change and split forms. */
function seriesFields(form: FormData, clear: boolean) {
  const get = (name: string) => text(form, name);
  const recurrence = recurrenceFrom(get);
  if (recurrence === null) return null;
  const requestLead = requestLeadFrom(get);
  if (requestLead === undefined) return null;
  const title = text(form, "title");
  const transportMode = oneOf(TRANSPORT_MODES, text(form, "transportMode"));
  const responseMode = oneOf(RESPONSE_MODES, text(form, "responseMode"));
  const hours = deadlineHours(form);
  if (hours === undefined) return null;
  return {
    ...(responseMode ? { responseMode } : {}),
    ...(hours !== null
      ? { respondByMinutes: Math.round(hours * 60) }
      : clear
        ? { respondByMinutes: null }
        : {}),
    ...(title ? { title } : {}),
    ...clearable(form, ["notes", "leaderNotes"], clear),
    ...placeOf(form, clear),
    rule: recurrence.rule,
    ...(recurrence.rule.freq !== "weekly" || recurrence.slots.length > 0
      ? { slots: recurrence.slots }
      : {}),
    ...(recurrence.endsOn === undefined ? {} : { endsOn: recurrence.endsOn }),
    ...(requestLead || clear ? { requestLead } : {}),
    skipDates: datesOf(text(form, "skipDates")),
    ...(transportMode ? { transportMode } : clear ? { transportMode: null } : {}),
    skipPublicHolidays: text(form, "skipPublicHolidays") === "on",
  };
}
/** The activity fields of the create and edit forms, or why they are not valid. */
function activityFields(
  form: FormData,
  clear: boolean,
): ReturnType<typeof activityFieldsOf> | InvalidForm {
  const fields = activityFieldsOf(form, clear);
  // The answer deadline is never after the start (P2.7b).
  const respondBy = fields && "respondBy" in fields ? fields.respondBy : null;
  if (fields && respondBy && respondBy > fields.startsAt) {
    return {
      invalid: "respond_by_after_start",
      fields: { respondByDate: "respond_by_after_start" },
    };
  }
  return fields;
}

function activityFieldsOf(form: FormData, clear: boolean) {
  const startsAt = instant(form, "date", "startTime");
  const endsAt = instant(form, "date", "endTime");
  if (!startsAt || !endsAt) return null;
  const meetAt = text(form, "meetTime") ? instant(form, "date", "meetTime") : null;
  // A match's own fields are hidden for the other kinds, but still sent
  // (P3.33); an activity that has them already shows and keeps them.
  const match =
    !["training", "meeting", "other"].includes(text(form, "kind")) ||
    text(form, "matchFields") === "1";
  const homeAway = match ? oneOf(HOME_AWAY, text(form, "homeAway")) : null;
  const transportMode = oneOf(TRANSPORT_MODES, text(form, "transportMode"));
  const responseMode = oneOf(RESPONSE_MODES, text(form, "responseMode"));
  // The answer deadline (P2.7b): a date and time in the club's time zone; a date
  // alone ends that day; empty: until the start; never after the start.
  const respondBy = optionalInstant(form, "respondByDate", "respondByTime");
  if (respondBy === null) return null;
  const requestLead = requestLeadFrom((name) => text(form, name));
  if (requestLead === undefined) return null;
  return {
    ...(responseMode ? { responseMode } : {}),
    ...(respondBy ? { respondBy } : clear ? { respondBy: null } : {}),
    ...(requestLead || clear ? { requestLead } : {}),
    title: titleOf(form),
    startsAt,
    endsAt,
    ...(meetAt ? { meetAt } : clear ? { meetAt: null } : {}),
    ...(homeAway ? { homeAway } : clear ? { homeAway: null } : {}),
    ...returnMinutesOf(form, clear),
    ...(transportMode ? { transportMode } : clear ? { transportMode: null } : {}),
    ...clearable(form, ["notes", "leaderNotes", "meetPlace"], clear),
    ...(match
      ? clearable(form, ["opponent", "competition"], clear)
      : clear
        ? { opponent: null, competition: null }
        : {}),
    ...placeOf(form, clear),
  };
}
/** The way home's minutes after the end (P2.7f); empty: none (cleared on edit). */
function returnMinutesOf(form: FormData, clear: boolean, field = "carpoolReturnMinutes") {
  if (!form.has(field)) return {};
  const value = text(form, field);
  const minutes = Number(value);
  if (value === "" || !Number.isInteger(minutes) || minutes < 0 || minutes > 240) {
    return clear ? { carpoolReturnMinutes: null } : {};
  }
  return { carpoolReturnMinutes: minutes };
}

/** Those offered in the call-up list but not ticked (P2.7e). */
function leftOut(form: FormData): string[] {
  const ticked = new Set(form.getAll("callUp"));
  return [
    ...new Set(
      form
        .getAll("callUpCandidate")
        .filter((p): p is string => typeof p === "string" && isUuid(p) && !ticked.has(p)),
    ),
  ];
}

/**
 * The title, or the kind's name when it is left empty (P2.7e): what "Other"
 * is called, else the form's `kindTitle.<kind>` (the kind's translated name).
 */
function titleOf(form: FormData): string {
  const title = text(form, "title");
  if (title) return title;
  const kind = text(form, "kind");
  return (kind === "other" && text(form, "kindLabel")) || text(form, `kindTitle.${kind}`);
}

/** What an "other" activity is (P1.6b); cleared on edit when empty or another kind. */
function kindLabelOf(form: FormData, kind: string, clear: boolean) {
  const label = kind === "other" ? text(form, "kindLabel") : "";
  return label ? { kindLabel: label } : clear ? { kindLabel: null } : {};
}
/**
 * What the activity is: a kind of the group's profile (`profile.<key>` in the
 * list of kinds, P3.23), or one of the usual ones.
 */
function activityKindOf(form: FormData, clear: boolean) {
  const value = text(form, "kind");
  const own = /^profile\.([a-z][a-z0-9_]{1,39})$/.exec(value)?.[1];
  // Its base kind and its name come from the profile.
  if (own) return { ...(clear ? {} : { kind: "other" as const }), profileKind: own };
  const kind = oneOf(ACTIVITY_KINDS, value);
  return (
    kind && {
      kind,
      ...(clear ? { profileKind: null } : {}),
      ...kindLabelOf(form, kind, clear),
    }
  );
}
/** A series' kind: nothing is written for "other" (P1.4). */
function seriesKindOf(form: FormData, clear: boolean) {
  const kind = activityKindOf(form, clear) ?? {};
  return "kindLabel" in kind ? { ...kind, kindLabel: undefined } : kind;
}
/** The profile's details about the activity or the group; null: one is not valid. */
function detailFields(form: FormData, clear: boolean) {
  const fields = detailsOf(form, clear);
  return fields && (Object.keys(fields).length > 0 ? { fields } : {});
}
const resultId = (result: unknown): string | null => {
  const value = (result as { id?: unknown } | null)?.id;
  return typeof value === "string" && isUuid(value) ? value : null;
};
const seriesIdOf = (result: unknown): string | null =>
  resultId((result as { series?: unknown } | null)?.series ?? null);

const ACTIVITY_ACTIONS: Record<string, FormAction> = {
  "create-activity": {
    call: (form) => {
      const groupId = id(form, "groupId");
      const kind = activityKindOf(form, false);
      const details = detailFields(form, false);
      const fields = activityFields(form, false);
      if (fields && "invalid" in fields) return fields;
      if (!groupId || !kind || !fields || !details) return null;
      const groupIds = form
        .getAll("otherGroupId")
        .filter((g): g is string => typeof g === "string" && isUuid(g) && g !== groupId);
      const notCalledUp = leftOut(form);
      return {
        path: `/api/v1/groups/${groupId}/activities`,
        method: "POST",
        body: {
          ...kind,
          ...details,
          ...fields,
          groupIds,
          ...(notCalledUp.length > 0 ? { notCalledUp } : {}),
        },
      };
    },
    done: (form, result) => {
      const created = resultId(result);
      return created ? `/activities/${created}?saved=1` : back(form);
    },
  },
  "update-activity": {
    call: (form) => {
      const activityId = id(form, "activityId");
      const kind = activityKindOf(form, true);
      const details = detailFields(form, true);
      const fields = activityFields(form, true);
      if (fields && "invalid" in fields) return fields;
      if (!activityId || !kind || !fields || !details) return null;
      return {
        path: `/api/v1/activities/${activityId}`,
        method: "PATCH",
        body: { ...kind, ...details, ...fields },
      };
    },
    // The page without its form (`?edit=1`).
    done: (form) => `/activities/${id(form, "activityId") ?? ""}?updated=1`,
  },
  "cancel-activity": {
    call: (form) => {
      const activityId = id(form, "activityId");
      if (!activityId) return null;
      const reason = optional(text(form, "reason"));
      return {
        path: `/api/v1/activities/${activityId}/cancel`,
        method: "POST",
        body: reason ? { reason } : {},
      };
    },
    done: (form) => withParam(back(form), "updated", "1"),
  },
  "restore-activity": {
    call: (form) => {
      const activityId = id(form, "activityId");
      return activityId
        ? { path: `/api/v1/activities/${activityId}/restore`, method: "POST" }
        : null;
    },
    done: (form) => withParam(back(form), "updated", "1"),
  },
  "delete-activity": {
    call: (form) => {
      const activityId = id(form, "activityId");
      return activityId ? { path: `/api/v1/activities/${activityId}`, method: "DELETE" } : null;
    },
    done: (form) => {
      // From a series' list of sessions (P2.7d): stay on the series.
      if (text(form, "stay") === "1") return withParam(back(form), "deleted", "1");
      const groupId = id(form, "groupId");
      return groupId ? `/groups/${groupId}?deleted=1` : "/";
    },
  },
  "create-series": {
    call: (form) => {
      const groupId = id(form, "groupId");
      const kind = { kind: "training", ...seriesKindOf(form, false) };
      const fields = seriesFields(form, false);
      const startsOn = text(form, "startsOn");
      if (!groupId || !fields || !isDate(startsOn) || fields.endsOn === undefined) return null;
      return {
        path: `/api/v1/groups/${groupId}/activity-series`,
        method: "POST",
        body: { ...kind, ...fields, startsOn },
      };
    },
    done: (form, result) => {
      const created = seriesIdOf(result);
      return created ? `/activity-series/${created}?saved=1` : back(form);
    },
  },
  "update-series": {
    call: (form) => {
      const seriesId = id(form, "seriesId");
      const fields = seriesFields(form, true);
      if (!seriesId || !fields) return null;
      const from = text(form, "from");
      return {
        path: `/api/v1/activity-series/${seriesId}`,
        method: "PATCH",
        body: {
          ...(form.has("kind") ? seriesKindOf(form, true) : {}),
          ...fields,
          ...(isDate(from) ? { from } : {}),
        },
      };
    },
    done: (form) => withParam(back(form), "updated", "1"),
  },
  "split-series": {
    call: (form) => {
      const seriesId = id(form, "seriesId");
      const activityId = id(form, "activityId");
      const fields = seriesFields(form, true);
      if (!seriesId || !activityId || !fields) return null;
      return {
        path: `/api/v1/activity-series/${seriesId}/split`,
        method: "POST",
        body: { ...(form.has("kind") ? seriesKindOf(form, true) : {}), ...fields, activityId },
      };
    },
    done: (form, result) => {
      const created = seriesIdOf(result);
      return created ? `/activity-series/${created}?saved=1` : back(form);
    },
  },
  // Removed dates of a series (P1.14): a date or a range, and bringing one back.
  "skip-series-dates": {
    call: (form) => {
      const seriesId = id(form, "seriesId");
      const from = text(form, "from");
      const to = text(form, "to");
      if (!seriesId || !isDate(from) || (to !== "" && !isDate(to))) return null;
      return {
        path: `/api/v1/activity-series/${seriesId}/skipped-dates`,
        method: "POST",
        body: { from, ...(to ? { to } : {}) },
      };
    },
    done: (form) => withParam(back(form), "removed", "1"),
  },
  "restore-series-date": {
    call: (form) => {
      const seriesId = id(form, "seriesId");
      const date = text(form, "date");
      if (!seriesId || !isDate(date)) return null;
      return {
        path: `/api/v1/activity-series/${seriesId}/skipped-dates/${date}`,
        method: "DELETE",
      };
    },
    done: (form) => withParam(back(form), "restored", "1"),
  },
  // Responses and attendance (P1.5).
  respond: {
    call: (form) => {
      const activityId = id(form, "activityId");
      const personId = id(form, "personId");
      const status = oneOf(RESPONSE_STATUSES, text(form, "status"));
      if (!activityId || !personId || !status) return null;
      // With the note field (the activity page) the note is set, or cleared
      // when emptied; without it (buttons) it stays as it is (P1.6b).
      const note = text(form, "note");
      const withNote = text(form, "noteField") === "1";
      return {
        path: `/api/v1/activities/${activityId}/responses/${personId}`,
        method: "PUT",
        body: { status, ...(withNote ? { note: note || null } : {}) },
      };
    },
    done: (form) => withParam(back(form), "answered", "1"),
  },
  // "Kommer" with a seat in a car (P2.7c): the answer, then the seat; when
  // the seat fails (full meanwhile), the answer stays and the error shows.
  "respond-ride": {
    call: (form) => {
      const activityId = id(form, "activityId");
      const personId = id(form, "personId");
      const offerId = id(form, "offerId");
      if (!activityId || !personId || !offerId) return null;
      return [
        {
          path: `/api/v1/activities/${activityId}/responses/${personId}`,
          method: "PUT",
          body: { status: "attending" },
        },
        {
          path: `/api/v1/activities/${activityId}/carpool/offers/${offerId}/bookings`,
          method: "POST",
          // The way home in the same car too, when it drives home with a seat (P2.7d).
          body: { passengerPersonId: personId, alsoReturn: true, confirmAlone: false },
        },
      ];
    },
    done: (form) => withParam(back(form), "answered", "1"),
  },
  "withdraw-response": {
    call: (form) => {
      const activityId = id(form, "activityId");
      const personId = id(form, "personId");
      return activityId && personId
        ? { path: `/api/v1/activities/${activityId}/responses/${personId}`, method: "DELETE" }
        : null;
    },
    done: (form) => withParam(back(form), "answered", "1"),
  },
  "record-attendance": {
    call: (form) => {
      const activityId = id(form, "activityId");
      if (!activityId) return null;
      const marks: { personId: string; status: string; role: string }[] = [];
      for (const [key, value] of form.entries()) {
        if (!key.startsWith("mark.") || typeof value !== "string") continue;
        const personId = key.slice(5);
        const status = oneOf(ATTENDANCE_STATUSES, value);
        const role = oneOf(ATTENDANCE_ROLES, text(form, `role.${personId}`)) ?? "participant";
        if (isUuid(personId) && status) marks.push({ personId, status, role });
      }
      // "Everyone who answered yes is here" without JavaScript (P3.33): those
      // who said so and have no mark, neither saved nor chosen in the form.
      if (text(form, "everyone") === "1") {
        for (const personId of form.getAll("saidYes")) {
          if (typeof personId !== "string" || !isUuid(personId)) continue;
          if (marks.some((m) => m.personId === personId)) continue;
          const role = oneOf(ATTENDANCE_ROLES, text(form, `role.${personId}`)) ?? "participant";
          marks.push({ personId, status: "present", role });
        }
      }
      const guestId = id(form, "guestId");
      if (guestId) marks.push({ personId: guestId, status: "present", role: "participant" });
      const correctedReason = text(form, "correctedReason");
      const record: ApiCall = {
        path: `/api/v1/activities/${activityId}/attendance`,
        method: "PUT",
        body: { marks, ...(correctedReason ? { correctedReason } : {}) },
      };
      // "Done" (P3.33): the marks in the form first, without JavaScript.
      if (text(form, "done") === "1") {
        const done: ApiCall = {
          path: `/api/v1/activities/${activityId}/attendance/done`,
          method: "POST",
        };
        return marks.length > 0 ? [record, done] : done;
      }
      return marks.length === 0 ? null : record;
    },
    done: (form, result) => {
      if (text(form, "done") === "1") {
        const { told, arrived } = (result ?? {}) as { told?: number; arrived?: number };
        const path = withParam(back(form), "told", String(told ?? 0));
        return arrived ? withParam(path, "arrived", String(arrived)) : path;
      }
      const stale = (result as { stale?: unknown[] } | null)?.stale?.length ?? 0;
      const path = withParam(back(form), "saved", "1");
      return stale > 0 ? withParam(path, "stale", String(stale)) : path;
    },
  },
  "set-invitees": {
    call: (form) => {
      const activityId = id(form, "activityId");
      if (!activityId) return null;
      const inviteesOnly = text(form, "inviteesOnly") === "selected";
      const personIds = inviteesOnly
        ? form.getAll("invite").filter((v): v is string => typeof v === "string" && isUuid(v))
        : [];
      // After the call-up went out, removing someone needs a reason (P2.10).
      const reason = text(form, "revocationReason").trim();
      return {
        path: `/api/v1/activities/${activityId}/invitees`,
        method: "PUT",
        body: { inviteesOnly, personIds, ...(reason ? { revocationReason: reason } : {}) },
      };
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
  // One person (P2.10): call up someone from elsewhere, or take one call-up
  // back (a series session: an exception to the series' call-up).
  "set-invitee": {
    call: (form) => {
      const activityId = id(form, "activityId");
      const personId = id(form, "personId");
      if (!activityId || !personId) return null;
      const reason = text(form, "revocationReason").trim();
      return {
        path: `/api/v1/activities/${activityId}/invitees/${personId}`,
        method: "PUT",
        body: {
          calledUp: text(form, "calledUp") === "true",
          ...(reason ? { revocationReason: reason } : {}),
        },
      };
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
  // Clothing sizes (P2.11): one person's three sizes (empty: none); confirming them.
  "set-sizes": {
    call: (form) => {
      const personId = id(form, "personId");
      if (!personId) return null;
      const one = (name: string) => {
        const v = text(form, name).trim();
        return v === "" ? null : v;
      };
      return {
        path: `/api/v1/me/sizes/${personId}`,
        method: "PUT",
        body: { top: one("top"), bottom: one("bottom"), shoe: one("shoe") },
      };
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
  // Dietary needs (P3.4): saved with the consent ticked; withdrawing deletes them.
  "set-dietary": {
    call: (form) => {
      const personId = id(form, "personId");
      if (!personId) return null;
      const strings = (name: string) => [
        ...new Set(form.getAll(name).filter((v): v is string => typeof v === "string")),
      ];
      const choices = strings("choice");
      const note = text(form, "note").trim();
      return {
        path: `/api/v1/me/dietary/${personId}`,
        method: "PUT",
        // A severe box without its allergy ticked means nothing.
        body: {
          choices,
          severe: strings("severe").filter((c) => choices.includes(c)),
          note: note === "" ? null : note,
          consent: text(form, "consent") === "true",
        },
      };
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
  "withdraw-dietary": {
    call: (form) => {
      const personId = id(form, "personId");
      return personId ? { path: `/api/v1/me/dietary/${personId}`, method: "DELETE" } : null;
    },
    done: (form) => withParam(back(form), "withdrawn", "1"),
  },
  "confirm-sizes": {
    call: (form) => {
      const personId = id(form, "personId");
      return personId
        ? { path: `/api/v1/me/sizes/${personId}/confirm`, method: "POST", body: {} }
        : null;
    },
    done: (form) => withParam(back(form), "confirmed", "1"),
  },
  // The club's sizes' question (P2.11): months (empty: the country's) and the child's age.
  "set-size-check": {
    call: (form) => {
      const clubId = id(form, "clubId");
      if (!clubId) return null;
      const months = form
        .getAll("month")
        .map((m) => Number(m))
        .filter((m) => Number.isInteger(m) && m >= 1 && m <= 12)
        .slice(0, 2);
      const age = text(form, "childAge").trim();
      return {
        path: `/api/v1/clubs/${clubId}/settings`,
        method: "PATCH",
        body: {
          sizeCheckMonths: months.length > 0 ? months : null,
          sizeCheckChildAge: age === "" ? null : Number(age),
        },
      };
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
  // A team member's jersey number (P2.11): empty clears it.
  "set-jersey-number": {
    call: (form) => {
      const groupId = id(form, "groupId");
      const membershipId = id(form, "membershipId");
      if (!groupId || !membershipId) return null;
      const raw = text(form, "jerseyNumber").trim();
      const n = raw === "" ? null : Number(raw);
      if (n !== null && (!Number.isInteger(n) || n < 0 || n > 99)) return null;
      return {
        path: `/api/v1/groups/${groupId}/memberships/${membershipId}`,
        method: "PATCH",
        body: { jerseyNumber: n },
      };
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
  // A series' call-up (P2.10): its list, or the whole groups again.
  "set-series-invitees": {
    call: (form) => {
      const seriesId = id(form, "seriesId");
      if (!seriesId) return null;
      const inviteesOnly = text(form, "inviteesOnly") === "selected";
      const personIds = inviteesOnly
        ? form.getAll("invite").filter((v): v is string => typeof v === "string" && isUuid(v))
        : [];
      const reason = text(form, "revocationReason").trim();
      return {
        path: `/api/v1/activity-series/${seriesId}/invitees`,
        method: "PUT",
        body: { inviteesOnly, personIds, ...(reason ? { revocationReason: reason } : {}) },
      };
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
  "create-location": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const body = locationFields(form, false);
      return clubId && body
        ? { path: `/api/v1/clubs/${clubId}/locations`, method: "POST", body }
        : null;
    },
    done: (form) => withParam(back(form), "added", "1"),
  },
  "update-location": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const locationId = id(form, "locationId");
      const archive = text(form, "archive");
      if (!clubId || !locationId) return null;
      const path = `/api/v1/clubs/${clubId}/locations/${locationId}`;
      if (archive === "archive" || archive === "restore") {
        return { path, method: "PATCH", body: { archived: archive === "archive" } };
      }
      const body = locationFields(form, true);
      return body ? { path, method: "PATCH", body } : null;
    },
    done: (form) => withParam(back(form), "updated", "1"),
  },
  // P2.7c: an unused place is deleted; one in use answers location_in_use.
  "delete-location": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const locationId = id(form, "locationId");
      if (!clubId || !locationId) return null;
      return { path: `/api/v1/clubs/${clubId}/locations/${locationId}`, method: "DELETE" };
    },
    done: (form) => withParam(back(form), "removed", "1"),
  },
};

/** A location's fields; coordinates as decimal degrees (both or neither). */
function locationFields(form: FormData, clear: boolean) {
  const name = text(form, "name");
  if (!name) return null;
  const lat = text(form, "latitude").replace(",", ".");
  const lon = text(form, "longitude").replace(",", ".");
  const coordinates =
    lat && lon
      ? { latitude: Number(lat), longitude: Number(lon) }
      : clear
        ? { latitude: null, longitude: null }
        : {};
  if (Number.isNaN(coordinates.latitude) || Number.isNaN(coordinates.longitude)) return null;
  // The distance by car from the club's starting place (P2.5).
  const km = text(form, "distanceKm").replace(",", ".");
  const distanceKm = km === "" ? null : Number(km);
  if (distanceKm !== null && !(distanceKm >= 0 && distanceKm <= 5000)) return null;
  return {
    name,
    ...clearable(form, ["street", "postalCode", "city", "directions"], clear),
    ...coordinates,
    ...(distanceKm !== null ? { distanceKm } : clear ? { distanceKm: null } : {}),
  };
}

// Events with sign-up (P1.6). Local times in the club's time zone, as for
// activities; the questions and sessions come as numbered rows (q.0.label,
// q.0.type, ...; a.0.title, ...), empty rows are left out. Only the title
// and the start date are required (P1.6b): a date without a time is the
// start of the day (start) or its end (deadlines); the API fills the end
// and the sign-up deadline.
const EVENT_ROWS = EVENT_QUESTIONS_MAX;
const SESSION_ROWS = EVENT_ACTIVITIES_MAX;

/**
 * An instant from a date field and an optional time field (`missingTime`
 * when empty); undefined when both are empty, null when invalid.
 */
function optionalInstant(
  form: FormData,
  date: string,
  time: string,
  missingTime = "23:59",
): string | null | undefined {
  const day = text(form, date);
  const clock = text(form, time);
  const zone = text(form, "timeZone");
  if (!day && !clock) return undefined;
  if (!isDate(day) || (clock && !isTime(clock)) || !zone) return null;
  return zonedTime(day, clock || missingTime, zone)?.toISOString() ?? null;
}

function questionsOf(form: FormData): EventQuestion[] | null {
  const rows: { order: number; question: EventQuestion }[] = [];
  const used = new Set<string>();
  for (let i = 0; i < EVENT_ROWS; i++) {
    const label = text(form, `q.${i}.label`);
    if (!label || text(form, `q.${i}.remove`) === "on") continue;
    const type = oneOf(QUESTION_TYPES, text(form, `q.${i}.type`));
    if (!type) return null;
    let questionId = text(form, `q.${i}.id`);
    if (!/^[a-z0-9_-]{1,20}$/.test(questionId) || used.has(questionId)) {
      let n = i + 1;
      while (used.has(`q${n}`)) n++;
      questionId = `q${n}`;
    }
    used.add(questionId);
    const choice = type === "choice" || type === "choices";
    const options = text(form, `q.${i}.options`)
      .split(/\r?\n/)
      .map((o) => o.trim())
      .filter((o) => o !== "");
    const order = Number(text(form, `q.${i}.order`) || i + 1);
    rows.push({
      order: Number.isFinite(order) ? order : i + 1,
      question: {
        id: questionId,
        type,
        label,
        required: text(form, `q.${i}.required`) === "on",
        sensitive: text(form, `q.${i}.sensitive`) === "on",
        ...(choice ? { options } : {}),
      },
    });
  }
  return rows.sort((a, b) => a.order - b.order).map((r) => r.question);
}

function eventFields(
  form: FormData,
  clear: boolean,
): ReturnType<typeof eventFieldsOf> | InvalidForm {
  const wrong = eventFieldErrors(form, clear);
  if (Object.keys(wrong).length > 0) {
    const only = Object.values(wrong);
    return {
      // One period error alone keeps its own message at the top.
      invalid:
        only.length === 1 && only[0] === "event_period_invalid"
          ? "event_period_invalid"
          : "invalid_input",
      fields: wrong,
    };
  }
  const fields = eventFieldsOf(form, clear);
  if (fields?.endsAt && fields.startsAt && fields.endsAt <= fields.startsAt) {
    return { invalid: "event_period_invalid", fields: { endDate: "event_period_invalid" } };
  }
  return fields;
}

/**
 * What is wrong in an event form, per field (P2.7c): the title, the dates
 * and times (a date's time without its date is checked as the API would
 * see it), the capacity and the questions.
 */
function eventFieldErrors(form: FormData, clear: boolean): Record<string, string> {
  const wrong: Record<string, string> = {};
  if (!text(form, "title") && (!clear || form.has("title"))) wrong["title"] = "required";
  const day = (name: string, required = false) => {
    const value = text(form, name);
    if (value === "" ? required : !isDate(value)) {
      wrong[name] = value === "" ? "required" : "invalid_date";
    }
  };
  const clock = (name: string) => {
    const value = text(form, name);
    if (value !== "" && !isTime(value)) wrong[name] = "invalid_time";
  };
  day("startDate", !clear || form.has("startDate"));
  clock("startTime");
  for (const name of ["endDate", "closesDate", "opensDate", "cancelDate"]) day(name);
  for (const name of ["endTime", "closesTime", "opensTime", "cancelTime"]) clock(name);
  const capacity = text(form, "capacity");
  if (capacity !== "" && !(Number.isInteger(Number(capacity)) && Number(capacity) > 0)) {
    wrong["capacity"] = "invalid_number";
  }
  if (Object.keys(wrong).length === 0 && questionsOf(form) === null) {
    // The first question whose type or options are wrong.
    for (let i = 0; i < EVENT_ROWS; i++) {
      const label = text(form, `q.${i}.label`);
      if (!label || text(form, `q.${i}.remove`) === "on") continue;
      const type = oneOf(QUESTION_TYPES, text(form, `q.${i}.type`));
      const options = text(form, `q.${i}.options`)
        .split(/\r?\n/)
        .filter((o) => o.trim());
      if (!type || ((type === "choice" || type === "choices") && options.length < 2)) {
        wrong[type ? `q.${i}.options` : `q.${i}.type`] = "questions_invalid";
        break;
      }
    }
  }
  if (Object.keys(wrong).length === 0) {
    const fields = eventFieldsOf(form, clear);
    if (fields?.endsAt && fields.startsAt && fields.endsAt <= fields.startsAt) {
      wrong[text(form, "endDate") ? "endDate" : "endTime"] = "event_period_invalid";
    }
  }
  return wrong;
}

/** The event form's fields of the API's request fields (P2.7c). */
const EVENT_API_FIELDS: Record<string, string> = {
  groupIds: "groupId",
  // The sessions' rows (`*` is the row; P2.7d).
  "activities.*.title": "a.*.title",
  "activities.*.kind": "a.*.kind",
  "activities.*.kindLabel": "a.*.kindLabel",
  "activities.*.startsAt": "a.*.startTime",
  "activities.*.endsAt": "a.*.endTime",
  "questions.*.label": "q.*.label",
  "questions.*.type": "q.*.type",
  "questions.*.options": "q.*.options",
  startsAt: "startDate",
  endsAt: "endDate",
  registrationClosesAt: "closesDate",
  registrationOpensAt: "opensDate",
  cancellationClosesAt: "cancelDate",
};

function eventFieldsOf(form: FormData, clear: boolean) {
  const startsAt = optionalInstant(form, "startDate", "startTime", "00:00");
  // An end time without an end date ends on the start date (P2.7b).
  const endsAt =
    !text(form, "endDate") && text(form, "endTime")
      ? optionalInstant(form, "startDate", "endTime")
      : optionalInstant(form, "endDate", "endTime");
  const registrationClosesAt = optionalInstant(form, "closesDate", "closesTime");
  const registrationOpensAt = optionalInstant(form, "opensDate", "opensTime", "00:00");
  const cancellationClosesAt = optionalInstant(form, "cancelDate", "cancelTime");
  const questions = questionsOf(form);
  if (!startsAt || endsAt === null || registrationClosesAt === null || questions === null) {
    return null;
  }
  if (registrationOpensAt === null || cancellationClosesAt === null) return null;
  const capacityText = text(form, "capacity");
  const capacity = capacityText === "" ? null : Number(capacityText);
  if (capacity !== null && !(Number.isInteger(capacity) && capacity > 0)) return null;
  const waitlistMode = oneOf(WAITLIST_MODES, text(form, "waitlistMode"));
  const hours = Number(text(form, "offerReplyHours") || "24");
  // The fee per place (P3.6): empty is free.
  const priceMinor = parseAmount(text(form, "price"));
  if (priceMinor === null || priceMinor < 0) return null;
  return {
    title: text(form, "title"),
    ...clearable(form, ["description", "priceText"], clear),
    startsAt,
    // Left empty: the API's default on create; unchanged on edit.
    ...(endsAt ? { endsAt } : {}),
    ...placeOf(form, clear),
    ...(registrationClosesAt ? { registrationClosesAt } : {}),
    ...(registrationOpensAt ? { registrationOpensAt } : clear ? { registrationOpensAt: null } : {}),
    ...(cancellationClosesAt
      ? { cancellationClosesAt }
      : clear
        ? { cancellationClosesAt: null }
        : {}),
    ...(capacity !== null ? { capacity } : clear ? { capacity: null } : {}),
    ...(waitlistMode ? { waitlistMode } : {}),
    ...(Number.isInteger(hours) && hours >= 1 && hours <= 168 ? { offerReplyHours: hours } : {}),
    servesFood: text(form, "servesFood") === "on",
    ...(priceMinor > 0 ? { priceMinor } : clear ? { priceMinor: null } : {}),
    questions,
  };
}

/**
 * Sessions created with a group event (rows a.N; empty rows are left out),
 * or what is wrong in them, per field (P2.7d: each wrong field is marked).
 */
function sessionsOf(form: FormData) {
  const sessions = [];
  const wrong: Record<string, string> = {};
  for (let i = 0; i < SESSION_ROWS; i++) {
    const title = text(form, `a.${i}.title`);
    if (!title) continue;
    const kind = oneOf(ACTIVITY_KINDS, text(form, `a.${i}.kind`));
    const startsAt = instant(form, `a.${i}.date`, `a.${i}.startTime`);
    const endsAt = instant(form, `a.${i}.date`, `a.${i}.endTime`);
    if (!kind) wrong[`a.${i}.kind`] = "required";
    if (!isDate(text(form, `a.${i}.date`))) {
      wrong[`a.${i}.date`] = text(form, `a.${i}.date`) ? "invalid_date" : "required";
    }
    for (const name of [`a.${i}.startTime`, `a.${i}.endTime`]) {
      if (!isTime(text(form, name))) wrong[name] = text(form, name) ? "invalid_time" : "required";
    }
    if (startsAt && endsAt && endsAt <= startsAt) wrong[`a.${i}.endTime`] = "event_period_invalid";
    if (!kind || !startsAt || !endsAt || endsAt <= startsAt) continue;
    const kindLabel = kind === "other" ? text(form, `a.${i}.kindLabel`) : "";
    sessions.push({ kind, title, startsAt, endsAt, ...(kindLabel ? { kindLabel } : {}) });
  }
  return Object.keys(wrong).length > 0 ? { invalid: "invalid_input", fields: wrong } : sessions;
}

/** Answers from the sign-up form: fields named answer.<questionId>. */
function answersOf(form: FormData): Record<string, unknown> {
  const answers: Record<string, unknown> = {};
  for (const key of new Set(form.keys())) {
    if (!key.startsWith("answer.")) continue;
    const questionId = key.slice("answer.".length);
    const type = text(form, `type.${questionId}`);
    const values = form.getAll(key).filter((v): v is string => typeof v === "string");
    const value = (values[0] ?? "").trim();
    if (type === "choices") answers[questionId] = values.filter((v) => v !== "");
    else if (type === "number") answers[questionId] = value === "" ? "" : Number(value);
    else if (type === "yes_no") answers[questionId] = value === "" ? "" : value === "yes";
    else answers[questionId] = value;
  }
  return answers;
}

const registration = (form: FormData, suffix = "") => {
  const eventId = id(form, "eventId");
  const personId = id(form, "personId");
  return eventId && personId
    ? `/api/v1/events/${eventId}/registrations/${personId}${suffix}`
    : null;
};

const EVENT_ACTIONS: Record<string, FormAction> = {
  "create-event": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const fields = eventFields(form, false);
      const activities = sessionsOf(form);
      if (fields && "invalid" in fields) return fields;
      if (!Array.isArray(activities)) return activities;
      if (!clubId || !fields) return null;
      const audience = text(form, "audience") === "club" ? "club" : "groups";
      const groupIds = form
        .getAll("groupId")
        .filter((g): g is string => typeof g === "string" && isUuid(g));
      // Those unticked in the list are not invited (P2.7e).
      const notInvited = audience === "groups" ? leftOut(form) : [];
      return {
        path: `/api/v1/clubs/${clubId}/events`,
        method: "POST",
        body: {
          ...fields,
          audience,
          groupIds: audience === "club" ? [] : groupIds,
          activities: audience === "club" ? [] : activities,
          publish: text(form, "publish") === "on",
          ...(notInvited.length > 0 ? { notInvited } : {}),
        },
      };
    },
    apiFields: EVENT_API_FIELDS,
    done: (form, result) => {
      const created = resultId(result);
      if (!created) return back(form);
      // A draft: the notice says where drafts are found.
      return `/events/${created}?${text(form, "publish") === "on" ? "saved=1" : "drafted=1"}`;
    },
  },
  "update-event": {
    call: (form) => {
      const eventId = id(form, "eventId");
      const fields = eventFields(form, true);
      if (fields && "invalid" in fields) return fields;
      if (!eventId || !fields) return null;
      return { path: `/api/v1/events/${eventId}`, method: "PATCH", body: fields };
    },
    apiFields: EVENT_API_FIELDS,
    done: (form) => `/events/${text(form, "eventId")}?updated=1`,
  },
  "publish-event": {
    call: (form) => {
      const eventId = id(form, "eventId");
      return eventId ? { path: `/api/v1/events/${eventId}/publish`, method: "POST" } : null;
    },
    done: (form) => withParam(back(form), "updated", "1"),
  },
  "cancel-event": {
    call: (form) => {
      const eventId = id(form, "eventId");
      if (!eventId) return null;
      return {
        path: `/api/v1/events/${eventId}/cancel`,
        method: "POST",
        body: { reason: optional(text(form, "reason")) },
      };
    },
    done: (form) => withParam(back(form), "updated", "1"),
  },
  "delete-event": {
    call: (form) => {
      const eventId = id(form, "eventId");
      return eventId ? { path: `/api/v1/events/${eventId}`, method: "DELETE" } : null;
    },
    done: (form) => `/clubs/${text(form, "clubId")}/events?deleted=1`,
  },
  register: {
    call: (form) => {
      const path = registration(form);
      return path ? { path, method: "PUT", body: { answers: answersOf(form) } } : null;
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
  "cancel-registration": {
    call: (form) => {
      const path = registration(form);
      return path ? { path, method: "DELETE" } : null;
    },
    done: (form) => withParam(back(form), "updated", "1"),
  },
  "answer-offer": {
    call: (form) => {
      const answer = text(form, "answer");
      if (answer !== "accept" && answer !== "decline") return null;
      const path = registration(form, `/${answer}`);
      return path ? { path, method: "POST" } : null;
    },
    done: (form) => withParam(back(form), "updated", "1"),
  },
  "decide-registration": {
    call: (form) => {
      const decision = text(form, "decision");
      const reason = text(form, "reason");
      if ((decision !== "confirm" && decision !== "remove") || !reason) return null;
      const path = registration(form, `/${decision}`);
      return path ? { path, method: "POST", body: { reason } } : null;
    },
    done: (form) => withParam(back(form), "updated", "1"),
  },
};

// Groups (P1.6b): created by club managers and owners (under their groups),
// changed, archived, restored and, while unused, deleted.
const intOrNull = (form: FormData, name: string): number | null | undefined => {
  const value = text(form, name);
  if (value === "") return null;
  const n = Number(value);
  return Number.isInteger(n) ? n : undefined;
};

function groupFields(form: FormData) {
  const name = text(form, "name");
  const kind = oneOf(GROUP_KINDS, text(form, "kind"));
  if (!name || !kind) return null;
  const numbers = {
    birthYearFrom: intOrNull(form, "birthYearFrom"),
    birthYearTo: intOrNull(form, "birthYearTo"),
    capacity: intOrNull(form, "capacity"),
  };
  if (Object.values(numbers).some((n) => n === undefined)) return null;
  const days = Number(text(form, "offerReplyDays") || "7");
  const admissionMode = oneOf(ADMISSION_MODES, text(form, "admissionMode"));
  return {
    name,
    kind,
    parentGroupId: id(form, "parentGroupId"),
    level: text(form, "level") || null,
    genderCategory: oneOf(GENDER_CATEGORIES, text(form, "genderCategory")),
    ...numbers,
    ...(admissionMode ? { admissionMode } : {}),
    ...(Number.isInteger(days) && days >= 1 && days <= 60 ? { offerReplyDays: days } : {}),
    // Checkboxes send nothing when off: the marker says the form had them (P1.10b).
    ...(text(form, "waitlistFields") === "1"
      ? {
          waitlistVisiblePublicly: form.get("waitlistVisiblePublicly") === "on",
          waitlistAutoOffer: form.get("waitlistAutoOffer") === "on",
        }
      : {}),
  };
}

/** What a new group does, as `ActivitySelect` writes it: a profile, and maybe a form of it. */
export function groupActivity(
  value: string,
): { profile: ProfileReference | null; form: MatchFormatReference | null } | null {
  if (!value) return { profile: null, form: null };
  const [first = "", second, ...rest] = value.split(" ");
  const profile = profileReference(first);
  const form = second ? formatReference(second) : null;
  return profile && (form || !second) && rest.length === 0 ? { profile, form } : null;
}

/** After the group is made: without its form it is still there, so the page to choose on follows. */
const formOfNewGroup = (form: MatchFormatReference): ApiCall => ({
  path: "",
  pathFrom: (group) => {
    const groupId = resultId(group);
    return groupId && `/api/v1/groups/${groupId}/match-formats`;
  },
  method: "PUT",
  body: { formats: [form] },
  failedAt: (group) => `/groups/${resultId(group) ?? ""}/profile`,
});

const GROUP_ACTIONS: Record<string, FormAction> = {
  "create-group": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const fields = groupFields(form);
      const activity = groupActivity(text(form, "activity"));
      if (!clubId || !fields || !activity) return null;
      const created: ApiCall = {
        path: `/api/v1/clubs/${clubId}/groups`,
        method: "POST",
        body: { ...fields, ...(activity.profile ? { profile: activity.profile } : {}) },
      };
      return activity.form ? [created, formOfNewGroup(activity.form)] : created;
    },
    done: (form, _result, answers) => {
      const created = resultId(answers?.[0]);
      if (!created) return back(form);
      // The guide for new clubs adds several, one after the other.
      if (text(form, "stay") === "1") return withParam(back(form), "added", "1");
      // A new collection goes on to its groups (P3.20).
      return text(form, "kind") === "collection"
        ? `/groups/${created}/collection?saved=1`
        : `/groups/${created}?saved=1`;
    },
  },
  // Sections and collections (P3.20): move a group, a collection's groups.
  "move-group": {
    call: (form) => {
      const groupId = id(form, "groupId");
      const raw = text(form, "parentGroupId");
      const parentGroupId = raw === "" ? null : id(form, "parentGroupId");
      if (!groupId || (raw !== "" && !parentGroupId)) return null;
      return { path: `/api/v1/groups/${groupId}/move`, method: "POST", body: { parentGroupId } };
    },
    done: (form) => `/groups/${text(form, "groupId")}?moved=1`,
  },
  "put-collection": {
    call: (form) => {
      const groupId = id(form, "groupId");
      const input = collectionInputOf((name) =>
        form.getAll(name).filter((v): v is string => typeof v === "string"),
      );
      if (!groupId || !input) return null;
      return { path: `/api/v1/groups/${groupId}/collection`, method: "PUT", body: input };
    },
    done: (form) => `/groups/${text(form, "groupId")}/collection?updated=1`,
  },
  "update-group": {
    call: (form) => {
      const groupId = id(form, "groupId");
      const fields = groupFields(form);
      const details = detailFields(form, true);
      return groupId && fields && details
        ? {
            path: `/api/v1/groups/${groupId}`,
            method: "PATCH",
            body: { ...fields, ...details },
          }
        : null;
    },
    done: (form) => `/groups/${text(form, "groupId")}?updated=1`,
  },
  "archive-group": {
    call: (form) => {
      const groupId = id(form, "groupId");
      const what = text(form, "what");
      if (!groupId || (what !== "archive" && what !== "restore")) return null;
      return { path: `/api/v1/groups/${groupId}/${what}`, method: "POST" };
    },
    done: (form) => `/groups/${text(form, "groupId")}?updated=1`,
  },
  // Group administration (P1.10a): owners, members, seasons, archiving.
  "add-group-owner": {
    call: (form) => {
      const groupId = id(form, "groupId");
      const personId = id(form, "personId");
      if (!groupId || !personId) return null;
      return { path: `/api/v1/groups/${groupId}/owners`, method: "POST", body: { personId } };
    },
    done: (form) => `/groups/${text(form, "groupId")}/manage?owner=added`,
  },
  "remove-group-owner": {
    call: (form) => {
      const groupId = id(form, "groupId");
      const personId = id(form, "personId");
      if (!groupId || !personId) return null;
      return { path: `/api/v1/groups/${groupId}/owners/${personId}`, method: "DELETE" };
    },
    done: (form) => `/groups/${text(form, "groupId")}/manage?owner=removed`,
  },
  "add-group-member": {
    call: (form) => {
      const groupId = id(form, "groupId");
      const personId = id(form, "personId");
      const fn = text(form, "function");
      if (!groupId || !personId || !(GROUP_FUNCTIONS as readonly string[]).includes(fn))
        return null;
      const roleId = id(form, "roleId");
      return {
        path: `/api/v1/groups/${groupId}/members`,
        method: "POST",
        body: {
          personId,
          function: fn,
          // The club's group role (P1.15 A2) wins over the function.
          ...(roleId ? { roleId } : {}),
          overCapacity: text(form, "overCapacity") === "on",
          ...(text(form, "queueBypassReason")
            ? { queueBypassReason: text(form, "queueBypassReason").slice(0, 500) }
            : {}),
        },
      };
    },
    done: (form) => `/groups/${text(form, "groupId")}/manage?member=added`,
  },
  // "Change role" by the member's name (P3.33), on the Members tab or where members are managed.
  "change-group-role": {
    call: (form) => {
      const groupId = id(form, "groupId");
      const membershipId = id(form, "membershipId");
      const roleId = id(form, "roleId");
      if (!groupId || !membershipId || !roleId) return null;
      const reason = text(form, "queueBypassReason").slice(0, 500);
      return {
        path: `/api/v1/groups/${groupId}/memberships/${membershipId}/role`,
        method: "PUT",
        body: {
          roleId,
          ...(text(form, "overCapacity") === "on" ? { overCapacity: true } : {}),
          ...(reason ? { queueBypassReason: reason } : {}),
        },
      };
    },
    done: (form) =>
      `/groups/${text(form, "groupId")}/${text(form, "from") === "manage" ? "manage" : "members"}?member=changed`,
  },
  "end-group-membership": {
    call: (form) => {
      const groupId = id(form, "groupId");
      const membershipId = id(form, "membershipId");
      if (!groupId || !membershipId) return null;
      return {
        path: `/api/v1/groups/${groupId}/memberships/${membershipId}`,
        method: "DELETE",
      };
    },
    done: (form) => `/groups/${text(form, "groupId")}/manage?member=ended`,
  },
  "set-group-season": {
    call: (form) => {
      const groupId = id(form, "groupId");
      const seasonId = id(form, "seasonId");
      const raw = text(form, "capacity");
      const capacity = raw === "" ? null : Number(raw);
      if (!groupId || !seasonId || (capacity !== null && !Number.isInteger(capacity))) return null;
      return {
        path: `/api/v1/groups/${groupId}/seasons/${seasonId}`,
        method: "PUT",
        body: { capacity },
      };
    },
    done: (form) => `/groups/${text(form, "groupId")}/manage?season=saved`,
  },
  "create-season": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const name = text(form, "name");
      const startsOn = text(form, "startsOn");
      const endsOn = text(form, "endsOn");
      if (!clubId || !name || !startsOn || !endsOn) return null;
      return {
        path: `/api/v1/clubs/${clubId}/seasons`,
        method: "POST",
        body: { name, startsOn, endsOn },
      };
    },
    done: (form) => withParam(back(form), "season", "created"),
  },
  "delete-group": {
    call: (form) => {
      const groupId = id(form, "groupId");
      if (!groupId || text(form, "confirm") !== "on") return null;
      return { path: `/api/v1/groups/${groupId}`, method: "DELETE" };
    },
    done: (form) => `/clubs/${text(form, "clubId")}/groups?deleted=1`,
  },
};

// Club settings (P1.6b, club managers with a second factor): time zone,
// language, contact details; the phone numbers as rows (phone.N.label,
// phone.N.number, phone.N.order; empty rows are left out).
/** Waiting lists (P1.10b): applying, answering offers, the owners' decisions. */
const entryPath = (form: FormData, what = "") => {
  const groupId = id(form, "groupId");
  const entryId = id(form, "entryId");
  return groupId && entryId ? `/api/v1/groups/${groupId}/waitlist/${entryId}${what}` : null;
};
const ownerDone = (flag: string) => (form: FormData) =>
  `/groups/${text(form, "groupId")}/waitlist?updated=${flag}`;
const turnFields = (form: FormData) => ({
  ...(text(form, "outOfOrderReason")
    ? { outOfOrderReason: text(form, "outOfOrderReason").slice(0, 500) }
    : {}),
  ...(text(form, "overCapacity") === "on" ? { overCapacity: true } : {}),
});

const WAITLIST_ACTIONS: Record<string, FormAction> = {
  "apply-waitlist": {
    call: (form) => {
      const groupId = id(form, "groupId");
      const personId = id(form, "personId");
      if (!groupId || !personId) return null;
      const note = text(form, "note").slice(0, 500);
      return {
        path: `/api/v1/groups/${groupId}/waitlist`,
        method: "POST",
        body: { personId, ...(note ? { note } : {}) },
      };
    },
    done: () => "/me/waitlists?updated=applied",
  },
  "withdraw-waitlist": {
    call: (form) => {
      const entryId = id(form, "entryId");
      return entryId ? { path: `/api/v1/me/waitlists/${entryId}/withdraw`, method: "POST" } : null;
    },
    done: () => "/me/waitlists?updated=withdrawn",
  },
  "accept-offer": {
    call: (form) => {
      const entryId = id(form, "entryId");
      return entryId ? { path: `/api/v1/me/waitlists/${entryId}/accept`, method: "POST" } : null;
    },
    done: () => "/me/waitlists?updated=accepted",
  },
  "decline-offer": {
    call: (form) => {
      const entryId = id(form, "entryId");
      return entryId ? { path: `/api/v1/me/waitlists/${entryId}/decline`, method: "POST" } : null;
    },
    done: () => "/me/waitlists?updated=declined",
  },
  "update-waitlist-entry": {
    call: (form) => {
      const path = entryPath(form);
      if (!path) return null;
      const priority = Number(text(form, "priority") || "0");
      if (!Number.isInteger(priority) || priority < 0 || priority > 100) return null;
      return {
        path,
        method: "PATCH",
        body: {
          priority,
          priorityReason:
            priority > 0 ? oneOf(WAITLIST_PRIORITY_REASONS, text(form, "priorityReason")) : null,
          ownerNote: text(form, "ownerNote").slice(0, 500) || null,
        },
      };
    },
    done: ownerDone("updated"),
  },
  "offer-place": {
    call: (form) => {
      const path = entryPath(form, "/offer");
      if (!path) return null;
      const days = Number(text(form, "replyDays"));
      return {
        path,
        method: "POST",
        body: {
          ...(Number.isInteger(days) && days >= 1 && days <= 60 ? { replyDays: days } : {}),
          ...turnFields(form),
        },
      };
    },
    done: ownerDone("offered"),
  },
  "withdraw-offer": {
    call: (form) => {
      const path = entryPath(form, "/withdraw-offer");
      return path ? { path, method: "POST" } : null;
    },
    done: ownerDone("offerWithdrawn"),
  },
  "admit-entry": {
    call: (form) => {
      const path = entryPath(form, "/admit");
      return path ? { path, method: "POST", body: turnFields(form) } : null;
    },
    done: ownerDone("admitted"),
  },
  "remove-entry": {
    call: (form) => {
      const path = entryPath(form, "/remove");
      const reason = oneOf(WAITLIST_REMOVAL_REASONS, text(form, "reason"));
      return path && reason ? { path, method: "POST", body: { reason } } : null;
    },
    done: ownerDone("removed"),
  },
};

const CLUB_ACTIONS: Record<string, FormAction> = {
  "update-club-settings": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const defaultLocale = text(form, "defaultLocale");
      // The guide for new clubs saves the language alone (one tap, ADR 0087).
      if (clubId && defaultLocale && !form.has("timeZone")) {
        return {
          path: `/api/v1/clubs/${clubId}/settings`,
          method: "PATCH",
          body: { defaultLocale },
        };
      }
      const timeZone = text(form, "timeZone");
      const address = {
        street: text(form, "street"),
        postalCode: text(form, "postalCode"),
        city: text(form, "city"),
      };
      const anyAddress = Object.values(address).some((v) => v !== "");
      if (!clubId || !timeZone || !defaultLocale) return null;
      return {
        path: `/api/v1/clubs/${clubId}/settings`,
        method: "PATCH",
        body: {
          timeZone,
          defaultLocale,
          email: text(form, "email") || null,
          organizationNumber: text(form, "organizationNumber") || null,
          address: anyAddress ? { ...address, country: text(form, "country") } : null,
        },
      };
    },
    done: (form) => withParam(back(form), "updated", "1"),
  },
  "update-club-group-settings": {
    call: (form) => {
      const clubId = id(form, "clubId");
      if (!clubId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/settings`,
        method: "PATCH",
        body: {
          ownersCanAppointCoOwners: text(form, "ownersCanAppointCoOwners") === "on",
          groupOwnersAdmitToClub: text(form, "groupOwnersAdmitToClub") === "on",
        },
      };
    },
    done: (form) => withParam(back(form), "updated", "1"),
  },
  "set-club-phone-numbers": {
    call: (form) => {
      const clubId = id(form, "clubId");
      if (!clubId) return null;
      const rows = [];
      for (let i = 0; i < CLUB_PHONE_NUMBERS_MAX; i++) {
        const label = text(form, `phone.${i}.label`);
        const number = text(form, `phone.${i}.number`);
        if (!label && !number) continue;
        const order = Number(text(form, `phone.${i}.order`) || i + 1);
        rows.push({ order: Number.isFinite(order) ? order : i + 1, label, number });
      }
      const numbers = rows
        .sort((a, b) => a.order - b.order)
        .map(({ label, number }) => ({ label, number }));
      return { path: `/api/v1/clubs/${clubId}/phone-numbers`, method: "PUT", body: { numbers } };
    },
    done: (form) => withParam(back(form), "updated", "1"),
  },
};

const clock = (value: string) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : null);

/** Notifications (P1.7): the inbox, settings and phones of the logged-in person. */
const NOTIFICATION_ACTIONS: Record<string, FormAction> = {
  /** Opens a notice (marks it read, then goes where it leads) or marks all read up to one. */
  // Chat (P2.1, ADR 0047): creating channels, direct messages, joining and leaving.
  "create-channel": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const groupId = id(form, "groupId");
      const name = text(form, "name").slice(0, 80);
      const visibility = text(form, "visibility") === "open" ? "open" : "closed";
      if (!clubId || !name) return null;
      const memberIds = form
        .getAll("memberId")
        .filter((v): v is string => typeof v === "string" && isUuid(v));
      const body = {
        name,
        description: optional(text(form, "description").slice(0, 500)) ?? null,
        visibility,
        memberIds,
        ...(groupId ? { everyone: form.get("everyone") === "on" } : {}),
      };
      return groupId
        ? { path: `/api/v1/clubs/${clubId}/groups/${groupId}/chats`, method: "POST", body }
        : { path: `/api/v1/clubs/${clubId}/chats`, method: "POST", body };
    },
    done: (form, result) => {
      const created = resultId(result);
      const clubId = id(form, "clubId");
      return created && clubId ? `/clubs/${clubId}/chats/${created}` : back(form);
    },
  },
  "open-direct-chat": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const personId = id(form, "personId");
      if (!clubId || !personId) return null;
      return { path: `/api/v1/clubs/${clubId}/direct-chats`, method: "POST", body: { personId } };
    },
    done: (form, result) => {
      const created = resultId(result);
      const clubId = id(form, "clubId");
      return created && clubId ? `/clubs/${clubId}/chats/${created}` : back(form);
    },
  },
  /** One chat with all the group's leaders (P3.33): found again if there is one. */
  "open-leaders-chat": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const groupId = id(form, "groupId");
      if (!clubId || !groupId) return null;
      return { path: `/api/v1/clubs/${clubId}/groups/${groupId}/leaders-chat`, method: "POST" };
    },
    done: (form, result) => {
      const created = resultId(result);
      const clubId = id(form, "clubId");
      return created && clubId ? `/clubs/${clubId}/chats/${created}` : back(form);
    },
  },
  "join-chat": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const chatId = id(form, "chatId");
      if (!clubId || !chatId) return null;
      return { path: `/api/v1/clubs/${clubId}/chats/${chatId}/join`, method: "POST" };
    },
    done: (form) => back(form),
  },
  "leave-chat": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const chatId = id(form, "chatId");
      if (!clubId || !chatId) return null;
      return { path: `/api/v1/clubs/${clubId}/chats/${chatId}/leave`, method: "POST" };
    },
    done: (form) => safeReturnTo(text(form, "to"), "/me/chats"),
  },
  "chat-settings": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const chatId = id(form, "chatId");
      const push = oneOf(CHAT_PUSH_SETTINGS, text(form, "push"));
      if (!clubId || !chatId || !push) return null;
      return {
        path: `/api/v1/clubs/${clubId}/chats/${chatId}/settings`,
        method: "PUT",
        body: { push },
      };
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
  // Child safety (P2.1 part B): a report of a whole chat (guardians, members).
  "report-chat": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const chatId = id(form, "chatId");
      const reason = oneOf(CHAT_REPORT_REASONS, text(form, "reason"));
      if (!clubId || !chatId || !reason) return null;
      const note = text(form, "note").slice(0, 1000);
      return {
        path: `/api/v1/clubs/${clubId}/chats/${chatId}/reports`,
        method: "POST",
        body: { reason, ...(note ? { note } : {}) },
      };
    },
    done: (form) => withParam(back(form), "reported", "1"),
  },
  // Safeguarding cases (P2.1 part B): the club's safeguarding officers.
  "safeguarding-request-read": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const reportId = id(form, "reportId");
      if (!clubId || !reportId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/safeguarding/reports/${reportId}/reads`,
        method: "POST",
      };
    },
    done: (form) => back(form),
  },
  "safeguarding-confirm-read": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const reportId = id(form, "reportId");
      const readId = id(form, "readId");
      if (!clubId || !reportId || !readId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/safeguarding/reports/${reportId}/reads/${readId}/confirm`,
        method: "POST",
      };
    },
    done: (form) => back(form),
  },
  "safeguarding-hide": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const reportId = id(form, "reportId");
      const messageId = id(form, "messageId");
      if (!clubId || !reportId || !messageId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/safeguarding/reports/${reportId}/hide`,
        method: "POST",
        body: { messageId },
      };
    },
    done: (form) => back(form),
  },
  "safeguarding-close": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const reportId = id(form, "reportId");
      const outcome = oneOf(CHAT_REPORT_OUTCOMES, text(form, "outcome"));
      if (!clubId || !reportId || !outcome) return null;
      const note = text(form, "note").slice(0, 1000);
      return {
        path: `/api/v1/clubs/${clubId}/safeguarding/reports/${reportId}/close`,
        method: "POST",
        body: { outcome, ...(note ? { note } : {}) },
      };
    },
    done: (form) => back(form),
  },
  "safeguarding-mute": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const personId = id(form, "personId");
      const hours = Number.parseInt(text(form, "hours"), 10);
      if (!clubId || !personId || !Number.isInteger(hours) || hours < 1 || hours > 720) return null;
      const reportId = id(form, "reportId");
      return {
        path: `/api/v1/clubs/${clubId}/safeguarding/mutes`,
        method: "POST",
        body: { personId, hours, ...(reportId ? { reportId } : {}) },
      };
    },
    done: (form) => back(form),
  },
  "safeguarding-unmute": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const muteId = id(form, "muteId");
      if (!clubId || !muteId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/safeguarding/mutes/${muteId}`,
        method: "DELETE",
      };
    },
    done: (form) => back(form),
  },
  "update-chat": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const chatId = id(form, "chatId");
      if (!clubId || !chatId) return null;
      const body: Record<string, unknown> = {};
      const name = text(form, "name").slice(0, 80);
      if (name) body.name = name;
      const archived = text(form, "archived");
      if (archived === "true" || archived === "false") body.archived = archived === "true";
      if (Object.keys(body).length === 0) return null;
      return { path: `/api/v1/clubs/${clubId}/chats/${chatId}`, method: "PATCH", body };
    },
    done: (form) => back(form),
  },
  "add-chat-members": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const chatId = id(form, "chatId");
      const personIds = form
        .getAll("memberId")
        .filter((v): v is string => typeof v === "string" && isUuid(v));
      if (!clubId || !chatId || personIds.length === 0) return null;
      return {
        path: `/api/v1/clubs/${clubId}/chats/${chatId}/members`,
        method: "POST",
        body: { personIds },
      };
    },
    done: (form) => back(form),
  },
  "remove-chat-member": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const chatId = id(form, "chatId");
      const personId = id(form, "personId");
      if (!clubId || !chatId || !personId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/chats/${chatId}/members/${personId}`,
        method: "DELETE",
      };
    },
    done: (form) => back(form),
  },
  "read-notifications": {
    call: (form) => {
      const notice = id(form, "id");
      const before = id(form, "before");
      if (notice)
        return { path: "/api/v1/me/notifications/read", method: "POST", body: { ids: [notice] } };
      if (before)
        return { path: "/api/v1/me/notifications/read", method: "POST", body: { before } };
      return null;
    },
    done: (form) => safeReturnTo(text(form, "to"), back(form, "/me/notifications")),
  },
  "save-notification-settings": {
    call: (form) => {
      const categories = text(form, "categories")
        .split(",")
        .filter((c) => (NOTIFICATION_CATEGORIES as readonly string[]).includes(c))
        .map((category) => {
          const email = text(form, `email.${category}`);
          return {
            category,
            email: (EMAIL_MODES as readonly string[]).includes(email) ? email : "always",
            push: form.get(`push.${category}`) === "on",
          };
        });
      let quietHours: { from: string; to: string } | null = null;
      if (form.get("quiet") === "on") {
        const from = clock(text(form, "quietFrom"));
        const to = clock(text(form, "quietTo"));
        if (!from || !to) return null;
        quietHours = { from, to };
      }
      return {
        path: "/api/v1/me/notification-settings",
        method: "PUT",
        body: { categories, quietHours, pushPreview: form.get("pushPreview") === "on" },
      };
    },
    done: (form) => withParam(back(form, "/me/notifications/settings"), "saved", "1"),
  },
  "remove-push-device": {
    call: (form) => {
      const deviceId = id(form, "deviceId");
      return deviceId ? { path: `/api/v1/me/push-devices/${deviceId}`, method: "DELETE" } : null;
    },
    done: (form) => withParam(back(form, "/me/notifications/settings"), "deleted", "1"),
  },
};

/** Privacy (P1.8a): consents, leaving a club, stepping down, the board's decisions. */
/** A question about personal data (P3.31): /clubs/<id>/privacy/<cases|my-cases>/<id>/<what>. */
const privacyCasePath = (form: FormData, list: "cases" | "my-cases", what: string) => {
  const clubId = id(form, "clubId");
  const caseId = id(form, "caseId");
  return clubId && caseId ? `/api/v1/clubs/${clubId}/privacy/${list}/${caseId}/${what}` : null;
};

const PRIVACY_ACTIONS: Record<string, FormAction> = {
  // Questions about personal data (P3.31, ADR 0091).
  "privacy-ask": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const kind = oneOf(PRIVACY_CASE_KINDS, text(form, "kind"));
      if (!clubId || !kind || !text(form, "text")) return null;
      const subjectPersonId = id(form, "subjectPersonId");
      return {
        path: `/api/v1/clubs/${clubId}/privacy/my-cases`,
        method: "POST",
        body: {
          kind,
          ...(subjectPersonId ? { subjectPersonId } : {}),
          aboutContact: text(form, "aboutContact") === "1",
          text: text(form, "text").slice(0, PRIVACY_CASE_TEXT_MAX),
        },
      };
    },
    done: (form, result) => {
      const made = MyPrivacyCaseSchema.safeParse(result);
      return made.success
        ? `/me/privacy/questions/${made.data.club.id}/${made.data.id}`
        : back(form, "/me/privacy/questions");
    },
  },
  "privacy-write": {
    call: (form) => {
      const path = privacyCasePath(form, "my-cases", "messages");
      const body = { text: text(form, "text").slice(0, PRIVACY_CASE_TEXT_MAX) };
      return path && body.text ? { path, method: "POST", body } : null;
    },
    done: (form) => back(form, "/me/privacy/questions"),
  },
  "privacy-case-open": {
    call: (form) => {
      const path = privacyCasePath(form, "cases", "open");
      return path ? { path, method: "POST" } : null;
    },
    done: (form) => back(form),
  },
  "privacy-case-answer": {
    call: (form) => {
      const path = privacyCasePath(form, "cases", "messages");
      const answer = text(form, "text").slice(0, PRIVACY_CASE_TEXT_MAX);
      const outcome = oneOf(PRIVACY_CASE_OUTCOMES, text(form, "outcome"));
      if (!path || !answer) return null;
      return {
        path,
        method: "POST",
        body: {
          text: answer,
          showName: text(form, "showName") === "1",
          ...(outcome ? { outcome } : {}),
        },
      };
    },
    done: (form) => back(form),
  },
  "privacy-case-close": {
    call: (form) => {
      const path = privacyCasePath(form, "cases", "close");
      const outcome = oneOf(PRIVACY_CASE_OUTCOMES, text(form, "outcome"));
      return path && outcome ? { path, method: "POST", body: { outcome } } : null;
    },
    done: (form) => back(form),
  },
  "privacy-case-to-managers": {
    call: (form) => {
      const path = privacyCasePath(form, "cases", "to-managers");
      return path ? { path, method: "POST" } : null;
    },
    done: (form) => back(form),
  },
  "privacy-officer": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const personId = id(form, "personId");
      if (!clubId || !personId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/privacy/contacts/${personId}`,
        method: "PUT",
        body: { officer: text(form, "officer") === "1" },
      };
    },
    done: (form) => back(form),
  },
  "give-consent": {
    call: (form) => {
      const personId = id(form, "personId");
      const clubId = id(form, "clubId");
      const purpose = text(form, "purpose");
      // A paper consent names the version per purpose (the purpose is chosen in the form).
      const textVersion = text(form, "textVersion") || text(form, `version.${purpose}`);
      if (!personId || !clubId || !(CONSENT_PURPOSES as readonly string[]).includes(purpose)) {
        return null;
      }
      const clubNote = optional(text(form, "clubNote"));
      return {
        path: `/api/v1/people/${personId}/consents/${purpose}?clubId=${clubId}`,
        method: "PUT",
        body: { textVersion, ...(clubNote ? { clubNote } : {}) },
      };
    },
    done: (form) => withParam(back(form, "/me/privacy"), "consent", "given"),
  },
  // The guardian's yes beside a child's own (P3.11).
  "confirm-consent": {
    call: (form) => {
      const personId = id(form, "personId");
      const clubId = id(form, "clubId");
      const purpose = text(form, "purpose");
      if (!personId || !clubId || !(CONSENT_PURPOSES as readonly string[]).includes(purpose)) {
        return null;
      }
      return {
        path: `/api/v1/people/${personId}/consents/${purpose}/confirm?clubId=${clubId}`,
        method: "POST",
      };
    },
    done: (form) => withParam(back(form, "/me/privacy"), "consent", "given"),
  },
  "withdraw-consent": {
    call: (form) => {
      const personId = id(form, "personId");
      const clubId = id(form, "clubId");
      const purpose = text(form, "purpose");
      if (!personId || !clubId || !(CONSENT_PURPOSES as readonly string[]).includes(purpose)) {
        return null;
      }
      return {
        path: `/api/v1/people/${personId}/consents/${purpose}?clubId=${clubId}`,
        method: "DELETE",
      };
    },
    done: (form) => withParam(back(form, "/me/privacy"), "consent", "withdrawn"),
  },
  "step-down": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const assignmentId = id(form, "assignmentId");
      const personId = id(form, "personId");
      if (!clubId || !assignmentId) return null;
      return {
        path: `/api/v1/me/clubs/${clubId}/assignments/${assignmentId}${personId ? `?personId=${personId}` : ""}`,
        method: "DELETE",
      };
    },
    done: (form) => withParam(back(form, "/me/privacy"), "steppedDown", "1"),
  },
  "leave-club": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const personId = id(form, "personId");
      if (!clubId || !personId || text(form, "confirm") !== "on") return null;
      return {
        path: `/api/v1/me/clubs/${clubId}/leave`,
        method: "POST",
        body: { personId, removeNow: text(form, "removeNow") === "on" },
      };
    },
    done: () => "/me/privacy?left=1",
  },
  // "Download my data" and erasure (P1.8b).
  "request-export": {
    call: (form) => {
      const personId = id(form, "personId");
      return {
        path: "/api/v1/me/data-exports",
        method: "POST",
        body: personId ? { personId } : {},
      };
    },
    done: () => "/me/privacy?exported=1#exports",
  },
  "schedule-deletion": {
    call: (form) => {
      if (text(form, "confirm") !== "on") return null;
      const eraseWardIds = form
        .getAll("eraseWard")
        .filter((v): v is string => typeof v === "string" && isUuid(v));
      return { path: "/api/v1/me/account/deletion", method: "POST", body: { eraseWardIds } };
    },
    done: () => "/me/privacy/delete",
  },
  "cancel-deletion": {
    call: () => ({ path: "/api/v1/me/account/deletion", method: "DELETE" }),
    done: (form) => withParam(back(form, "/me/privacy/delete"), "cancelled", "1"),
  },
  "schedule-ward-erasure": {
    call: (form) => {
      const personId = id(form, "personId");
      if (!personId || text(form, "confirm") !== "on") return null;
      return { path: `/api/v1/me/wards/${personId}/erasure`, method: "POST" };
    },
    done: (form) => `/me/family/${id(form, "personId") ?? ""}/erase`,
  },
  "cancel-ward-erasure": {
    call: (form) => {
      const personId = id(form, "personId");
      if (!personId) return null;
      return { path: `/api/v1/me/wards/${personId}/erasure`, method: "DELETE" };
    },
    done: (form) => `/me/family/${id(form, "personId") ?? ""}/erase?cancelled=1`,
  },
  "record-decision": {
    call: (form) => {
      const clubId = id(form, "clubId");
      if (!clubId) return null;
      const settings: Record<string, unknown> = {};
      for (const key of BOARD_SETTING_KEYS) {
        if (form.get(`change.${key}`) !== "on") continue;
        const definition: ClubSettingDefinition = CLUB_SETTINGS[key];
        if (definition.type === "integer") settings[key] = Number(text(form, `value.${key}`));
        else if (definition.type === "rate") {
          // The mileage rate (P2.5): empty turns reimbursement off.
          const value = text(form, `value.${key}`);
          settings[key] = value === "" ? null : Number(value);
        } else if (definition.type === "boolean") settings[key] = form.get(`value.${key}`) === "on";
        else if (definition.type === "purposes") {
          settings[key] = form
            .getAll(`value.${key}`)
            .filter((p) => (CONSENT_PURPOSES as readonly unknown[]).includes(p));
        }
      }
      return {
        path: `/api/v1/clubs/${clubId}/setting-decisions`,
        method: "POST",
        body: {
          body: text(form, "body"),
          decidedOn: text(form, "decidedOn"),
          reference: text(form, "reference"),
          ...(optional(text(form, "effectiveFrom"))
            ? { effectiveFrom: text(form, "effectiveFrom") }
            : {}),
          settings,
        },
      };
    },
    done: (form) => withParam(back(form), "decided", "1"),
  },
  "set-privacy-contact": {
    call: (form) => {
      const clubId = id(form, "clubId");
      if (!clubId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/settings`,
        method: "PATCH",
        body: { privacyContactEmail: text(form, "privacyContactEmail") || null },
      };
    },
    done: (form) => withParam(back(form), "updated", "1"),
  },
  "publish-consent-text": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const purpose = text(form, "purpose");
      if (!clubId || !(CONSENT_PURPOSES as readonly string[]).includes(purpose)) return null;
      const texts: Record<string, string> = {};
      for (const locale of ["sv", "en", "nb"]) {
        const value = text(form, `text.${locale}`);
        if (value) texts[locale] = value;
      }
      return {
        path: `/api/v1/clubs/${clubId}/consent-texts`,
        method: "POST",
        body: { purpose, texts },
      };
    },
    done: (form) => withParam(back(form), "published", "1"),
  },
};

/** Protected identity (P1.12): the flags and the club's logging mode. */
const PROTECTION_ACTIONS: Record<string, FormAction> = {
  "set-protection": {
    call: (form) => {
      const personId = id(form, "personId");
      const value = text(form, "protected");
      if (!personId || (value !== "1" && value !== "0")) return null;
      const clubId = id(form, "clubId");
      return {
        path: `/api/v1/people/${personId}/protection${clubId ? `?clubId=${clubId}` : ""}`,
        method: "PUT",
        body: { protected: value === "1" },
      };
    },
    done: (form) => {
      const on = text(form, "protected") === "1";
      const path = withParam(back(form), "protection", on ? "on" : "off");
      // A guardian who protected a child is asked to protect themselves too.
      return on && text(form, "ward") === "1" ? withParam(path, "protectedChild", "1") : path;
    },
  },
  "set-profile-view-logging": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const mode = text(form, "mode");
      if (!clubId || (mode !== "protected_only" && mode !== "all")) return null;
      return {
        path: `/api/v1/clubs/${clubId}/profile-view-logging`,
        method: "PUT",
        body: { mode },
      };
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
};

/** Billing (P1.13; BILLING_ENABLED only): the club's choice and details, the operators' tools. */
const PLAN_KEY = /^[a-z0-9]+(_[a-z0-9]+)*$/;
const BILLING_ACTIONS: Record<string, FormAction> = {
  "select-plan": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const planKey = text(form, "planKey");
      const period = text(form, "billingPeriod");
      const addOns = form
        .getAll("addOn")
        .filter((a): a is string => typeof a === "string" && PLAN_KEY.test(a));
      if (!clubId || !PLAN_KEY.test(planKey) || (period !== "month" && period !== "year"))
        return null;
      return {
        path: `/api/v1/clubs/${clubId}/subscription/selection`,
        method: "PUT",
        body: {
          planKey,
          addOns,
          billingPeriod: period,
          acceptTerms: text(form, "acceptTerms") === "1",
          startNow: text(form, "startNow") === "1",
        },
      };
    },
    done: (form) => withParam(back(form), "saved", "plan"),
  },
  "cancel-subscription": {
    call: (form) => {
      const clubId = id(form, "clubId");
      if (!clubId) return null;
      return { path: `/api/v1/clubs/${clubId}/subscription/cancel`, method: "POST", body: {} };
    },
    done: (form) => withParam(back(form), "saved", "cancelled"),
  },
  "resume-subscription": {
    call: (form) => {
      const clubId = id(form, "clubId");
      if (!clubId) return null;
      return { path: `/api/v1/clubs/${clubId}/subscription/resume`, method: "POST", body: {} };
    },
    done: (form) => withParam(back(form), "saved", "resumed"),
  },
  "save-billing-account": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const locale = text(form, "invoiceLocale");
      if (!clubId || !["sv", "en", "nb"].includes(locale)) return null;
      return {
        path: `/api/v1/clubs/${clubId}/billing/account`,
        method: "PUT",
        body: {
          legalName: text(form, "legalName"),
          organizationNumber: optional(text(form, "organizationNumber")) ?? null,
          vatNumber: optional(text(form, "vatNumber").toUpperCase().replace(/\s/g, "")) ?? null,
          address: {
            street: text(form, "street"),
            postalCode: text(form, "postalCode"),
            city: text(form, "city"),
            country: text(form, "country").toUpperCase(),
          },
          invoiceEmail: text(form, "invoiceEmail"),
          reference: optional(text(form, "reference")) ?? null,
          invoiceLocale: locale,
        },
      };
    },
    done: (form) => withParam(back(form), "saved", "account"),
  },
  "set-payment-method": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const method = text(form, "method");
      if (!clubId || (method !== "invoice" && method !== "card")) return null;
      return {
        path: `/api/v1/clubs/${clubId}/billing/payment-method`,
        method: "POST",
        body: { method },
      };
    },
    done: (form) => withParam(back(form), "saved", "method"),
  },
  // Card (part B): the API answers with the provider's page (route: externalRedirect).
  "pay-invoice": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const invoiceId = id(form, "invoiceId");
      if (!clubId || !invoiceId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/invoices/${invoiceId}/pay`,
        method: "POST",
        body: {},
      };
    },
    done: (form) => back(form),
  },
  // Operators (P1.13, /ops/billing).
  "ops-record-payment": {
    call: (form) => {
      const invoiceId = id(form, "invoiceId");
      const amount = Number(text(form, "amount").replace(",", "."));
      const receivedOn = text(form, "receivedOn");
      const reference = text(form, "reference");
      if (!invoiceId || !(amount > 0) || !/^\d{4}-\d{2}-\d{2}$/.test(receivedOn) || !reference) {
        return null;
      }
      return {
        path: `/api/v1/billing/invoices/${invoiceId}/payments`,
        method: "POST",
        body: { amountMinor: Math.round(amount * 100), receivedOn, reference, ...clubNote(form) },
      };
    },
    done: (form) => withParam(back(form), "saved", "payment"),
  },
  "ops-credit-note": {
    call: (form) => {
      const invoiceId = id(form, "invoiceId");
      const reason = text(form, "reason");
      const lines = form
        .getAll("line")
        .map((l) => Number(l))
        .filter((l) => Number.isInteger(l) && l >= 0);
      if (
        !invoiceId ||
        !["duplicate", "wrong_amount", "goodwill", "cancelled", "other"].includes(reason)
      ) {
        return null;
      }
      return {
        path: `/api/v1/billing/invoices/${invoiceId}/credit-note`,
        method: "POST",
        body: {
          reason,
          ...(lines.length > 0 ? { lines } : {}),
          internalReason: text(form, "internalReason"),
          explanation: clubNote(form).explanation,
        },
      };
    },
    done: (form) => withParam(back(form), "saved", "credit"),
  },
  "ops-resend-invoice": {
    call: (form) => {
      const invoiceId = id(form, "invoiceId");
      if (!invoiceId) return null;
      return {
        path: `/api/v1/billing/invoices/${invoiceId}/resend`,
        method: "POST",
        body: clubNote(form),
      };
    },
    done: (form) => withParam(back(form), "saved", "resent"),
  },
  "ops-set-trial": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const day = text(form, "trialEndsOn");
      if (!clubId || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
      return {
        path: `/api/v1/clubs/${clubId}/subscription/trial`,
        method: "PUT",
        // The evening of that day where the clubs are, not the hour after midnight.
        body: { trialEndsAt: new Date(`${day}T21:00:00Z`).toISOString(), ...clubNote(form) },
      };
    },
    done: (form) => withParam(back(form), "saved", "trial"),
  },
  "ops-assign-plan": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const planKey = text(form, "planKey");
      if (!clubId || !PLAN_KEY.test(planKey)) return null;
      const addOns = form
        .getAll("addOn")
        .filter((a): a is string => typeof a === "string" && PLAN_KEY.test(a));
      return {
        path: `/api/v1/clubs/${clubId}/subscription`,
        method: "PUT",
        body: { planKey, addOns, ...clubNote(form) },
      };
    },
    done: (form) => withParam(back(form), "saved", "plan"),
  },
  "ops-subscription-status": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const status = text(form, "status");
      if (!clubId || !["trial", "active", "past_due", "read_only", "cancelled"].includes(status))
        return null;
      return {
        path: `/api/v1/clubs/${clubId}/subscription/status`,
        method: "PUT",
        body: { status, ...clubNote(form) },
      };
    },
    done: (form) => withParam(back(form), "saved", "status"),
  },
  // Club types and their templates (P1.15 B, /ops/club-types).
  "ops-create-club-type": {
    call: (form) => {
      const names = typeNames(form);
      const key = text(form, "key");
      return names && /^[a-z][a-z0-9_]{1,39}$/.test(key)
        ? {
            path: "/api/v1/ops/club-types",
            method: "POST",
            body: { key, names, descriptions: typeDescriptions(form) },
          }
        : null;
    },
    done: (_form, result) => {
      const typeId = resultId(result);
      return typeId ? `/ops/club-types/${typeId}?saved=1` : "/ops/club-types?saved=1";
    },
  },
  "ops-update-club-type": {
    call: (form) => {
      const typeId = id(form, "clubTypeId");
      const names = typeNames(form);
      const sortOrder = Number.parseInt(text(form, "sortOrder"), 10);
      return typeId && names
        ? {
            path: `/api/v1/ops/club-types/${typeId}`,
            method: "PATCH",
            body: {
              names,
              descriptions: typeDescriptions(form) ?? null,
              active: form.get("active") === "on",
              ...(Number.isFinite(sortOrder) ? { sortOrder } : {}),
              ...(form.has("profileKey") ? { profileKey: text(form, "profileKey") || null } : {}),
            },
          }
        : null;
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
  "ops-create-club-type-role": {
    call: (form) => {
      const typeId = id(form, "clubTypeId");
      const key = text(form, "key");
      const scope = text(form, "scope");
      if (!typeId || !/^[a-z][a-z0-9_]{1,39}$/.test(key)) return null;
      if (scope !== "club" && scope !== "group") return null;
      const names = typeNames(form);
      return {
        path: `/api/v1/ops/club-types/${typeId}/roles`,
        method: "POST",
        body: { key, scope, ...(names ? { names } : {}), permissions: permissionsOf(form) },
      };
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
  "ops-update-club-type-role": {
    call: (form) => {
      const typeId = id(form, "clubTypeId");
      const roleId = id(form, "roleId");
      if (!typeId || !roleId) return null;
      return {
        path: `/api/v1/ops/club-types/${typeId}/roles/${roleId}`,
        method: "PATCH",
        // Without all three names a template role uses the catalogue's name (known keys).
        body: { names: typeNames(form), permissions: permissionsOf(form) },
      };
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
  "ops-delete-club-type-role": {
    call: (form) => {
      const typeId = id(form, "clubTypeId");
      const roleId = id(form, "roleId");
      return typeId && roleId
        ? { path: `/api/v1/ops/club-types/${typeId}/roles/${roleId}`, method: "DELETE" }
        : null;
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
  "ops-plan-active": {
    call: (form) => {
      const planId = id(form, "planId");
      const active = text(form, "active");
      if (!planId || (active !== "1" && active !== "0")) return null;
      return {
        path: `/api/v1/billing/plans/${planId}`,
        method: "PATCH",
        body: { active: active === "1" },
      };
    },
    done: (form) => withParam(back(form), "saved", "plans"),
  },
};

/** Calendar subscriptions (P1.11): creating and new links go through app/actions/calendar-feed. */
const CALENDAR_ACTIONS: Record<string, FormAction> = {
  "rename-calendar-feed": {
    call: (form) => {
      const feedId = id(form, "feedId");
      const label = text(form, "label");
      if (!feedId || label.length > 60) return null;
      return {
        path: `/api/v1/me/calendar-feeds/${feedId}`,
        method: "PATCH",
        body: { label: label || null },
      };
    },
    done: () => "/me/calendar?updated=1",
  },
  "remove-calendar-feed": {
    call: (form) => {
      const feedId = id(form, "feedId");
      return feedId ? { path: `/api/v1/me/calendar-feeds/${feedId}`, method: "DELETE" } : null;
    },
    done: () => "/me/calendar?removed=1",
  },
};

/**
 * An audience from the form (P2.2): `audience` is "inherit" (null: the
 * parent's or folder's), "club", "public", "leaders" (the roles in
 * `leaderRole` of the group `audienceGroupId`) or "custom" (the groups in
 * `audienceGroup` and club roles in `audienceRole`); undefined when unset
 * or empty.
 */
function audienceFrom(form: FormData): unknown[] | null | undefined {
  const mode = text(form, "audience");
  const ids = (name: string) => [
    ...new Set(form.getAll(name).filter((v): v is string => typeof v === "string" && isUuid(v))),
  ];
  switch (mode) {
    case "inherit":
      return null;
    case "club":
      return [{ kind: "club" }];
    case "public":
      return [{ kind: "public" }];
    // A section with the groups below it, a collection's groups (P3.20).
    case "reach": {
      const kind = text(form, "reachKind");
      const groupId = id(form, "reachGroupId");
      return groupId && (kind === "group_tree" || kind === "collection")
        ? [{ kind, groupId }]
        : undefined;
    }
    case "leaders": {
      const groupId = id(form, "audienceGroupId");
      const roleIds = ids("leaderRole").slice(0, 20);
      return groupId && roleIds.length > 0
        ? [{ kind: "group_roles", groupId, roleIds }]
        : undefined;
    }
    case "custom": {
      const entries = [
        ...ids("audienceGroup").map((groupId) => ({ kind: "group", groupId })),
        ...ids("audienceRole").map((roleId) => ({ kind: "club_role", roleId })),
      ].slice(0, 50);
      return entries.length > 0 ? entries : undefined;
    }
    default:
      return undefined;
  }
}

const MB = 1024 * 1024;
/** Megabytes from a field: a positive number, null when empty, undefined when invalid. */
function megabytes(form: FormData, name: string): number | null | undefined {
  const value = text(form, name).replace(",", ".");
  if (value === "") return null;
  const mb = Number(value);
  return Number.isFinite(mb) && mb > 0 && mb <= 1_000_000 ? Math.round(mb * MB) : undefined;
}

/**
 * An announcement's fields from the composer (P2.3): title, body, the
 * channels ticked, important, pin and expiry days (to the end of the day in
 * the club's time zone) and the sending time (local, in the club's time
 * zone). Empty dates clear; undefined when a value is invalid.
 */
function announcementFields(form: FormData): Record<string, unknown> | undefined {
  const zone = text(form, "timeZone") || "Europe/Stockholm";
  const day = (name: string): string | null | undefined => {
    const value = text(form, name);
    if (!value) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined;
    return zonedTime(value, "23:59", zone)?.toISOString();
  };
  const fields: Record<string, unknown> = {};
  const title = text(form, "title").slice(0, 150);
  const body = text(form, "body").slice(0, 10_000);
  if (form.has("title")) fields.title = title;
  if (form.has("body")) fields.body = body;
  if (form.has("channelsShown")) {
    fields.channels = ANNOUNCEMENT_CHANNELS.filter((c) => form.getAll("channel").includes(c));
    fields.important = text(form, "important") === "true";
  }
  for (const [field, name] of [
    ["pinnedUntil", "pinnedUntil"],
    ["expiresAt", "expiresAt"],
  ] as const) {
    if (!form.has(name)) continue;
    const value = day(name);
    if (value === undefined) return undefined;
    fields[field] = value;
  }
  if (form.has("scheduledAt")) {
    const value = text(form, "scheduledAt");
    if (value) {
      const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(value);
      const at = match ? zonedTime(match[1]!, match[2]!, zone) : null;
      if (!at) return undefined;
      fields.scheduledAt = at.toISOString();
    } else {
      fields.scheduledAt = null;
    }
  }
  const audience = audienceFrom(form);
  if (audience === undefined && text(form, "audience") !== "") return undefined;
  if (audience) fields.audience = audience;
  return fields;
}

/** A form's lines as a list (empty lines left out). */
const lines = (value: string, max: number, length: number): string[] =>
  value
    .split(/\r?\n/)
    .map((line) => line.trim().slice(0, length))
    .filter((line) => line !== "")
    .slice(0, max);

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SERIES_KINDS = new Set([
  "statutes",
  "annual_meeting_minutes",
  "board_minutes",
  "policies",
  "other",
]);
const SIGNER_ROLES = new Set(["chair", "secretary", "adjuster", "other"]);
const DECISION_BODIES = new Set(["board", "annual_meeting", "extra_meeting"]);
const TASK_STATUSES = new Set(["planned", "done", "missed"]);

/**
 * A meeting's agenda from the editor's form (P2.4): items `item.N.*` in
 * order (N from 0), each with its decisions (one per line) and action items
 * `item.N.action.M.*`; an item or action marked `remove` is left out, an
 * empty new row too.
 */
export function agendaFrom(form: FormData): Record<string, unknown>[] | null {
  const items: Record<string, unknown>[] = [];
  for (let n = 0; n < 61; n += 1) {
    const prefix = `item.${n}.`;
    if (!form.has(`${prefix}title`)) continue;
    const title = text(form, `${prefix}title`).slice(0, 200);
    const itemId = id(form, `${prefix}id`);
    if (text(form, `${prefix}remove`) === "1" || (!title && !itemId)) continue;
    if (!title) return null;
    const item: Record<string, unknown> = { title };
    if (itemId) item.id = itemId;
    const presenter = id(form, `${prefix}presenter`);
    item.presenterPersonId = presenter;
    const minutes = (form.get(`${prefix}minutes`) as string | null) ?? null;
    if (minutes !== null) item.minutes = minutes.trim() === "" ? null : minutes.slice(0, 50_000);
    if (form.has(`${prefix}decisions`)) {
      item.decisions = lines(text(form, `${prefix}decisions`), 100, 5000);
    }
    const paperIds = form
      .getAll(`${prefix}paper`)
      .filter((v): v is string => typeof v === "string" && isUuid(v));
    if (form.has(`${prefix}papersShown`)) item.paperIds = paperIds.slice(0, 20);
    if (form.has(`${prefix}actionsShown`)) {
      const actions: Record<string, unknown>[] = [];
      for (let m = 0; m < 21; m += 1) {
        const a = `${prefix}action.${m}.`;
        if (!form.has(`${a}title`)) continue;
        const actionTitle = text(form, `${a}title`).slice(0, 200);
        const taskId = id(form, `${a}taskId`);
        if (text(form, `${a}remove`) === "1" || (!actionTitle && !taskId)) continue;
        const assignee = id(form, `${a}assignee`);
        if (!actionTitle || !assignee) return null;
        const dueDate = text(form, `${a}dueDate`);
        const status = text(form, `${a}status`);
        actions.push({
          ...(taskId ? { taskId } : {}),
          title: actionTitle,
          dueDate: DAY.test(dueDate) ? dueDate : null,
          assignees: [{ personId: assignee, ...(TASK_STATUSES.has(status) ? { status } : {}) }],
        });
      }
      item.actions = actions;
    }
    items.push(item);
  }
  return items.slice(0, 60);
}

const meetingPath = (form: FormData): string | null => {
  const kind = text(form, "meetingKind");
  const meetingId = id(form, "meetingId");
  if (!meetingId || (kind !== "activity" && kind !== "event")) return null;
  return `/api/v1/${kind === "activity" ? "activities" : "events"}/${meetingId}`;
};

/** Governing documents, meetings and tasks (P2.4). */
const GOVERNING_ACTIONS: Record<string, FormAction> = {
  "governing-create-series": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const name = text(form, "name").slice(0, 120);
      const seriesKind = text(form, "seriesKind");
      if (!clubId || !name || !SERIES_KINDS.has(seriesKind)) return null;
      const groupId = id(form, "groupId");
      return {
        path: `/api/v1/clubs/${clubId}/document-series`,
        method: "POST",
        body: { name, seriesKind, ...(groupId ? { groupId } : {}) },
      };
    },
    done: (form) => withParam(back(form), "created", "1"),
  },
  "governing-create": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const seriesId = id(form, "seriesId");
      const name = text(form, "name").slice(0, 200);
      if (!clubId || !seriesId || !name) return null;
      const body = ((form.get("body") as string | null) ?? "").slice(0, 200_000);
      return {
        path: `/api/v1/clubs/${clubId}/governing-documents`,
        method: "POST",
        body: { seriesId, name, body },
      };
    },
    done: (form, result) => {
      const createdId = (result as { id?: unknown } | null)?.id;
      const clubId = id(form, "clubId");
      return typeof createdId === "string" && clubId && isUuid(createdId)
        ? `/clubs/${clubId}/governing/${createdId}?created=1`
        : withParam(back(form), "created", "1");
    },
  },
  "governing-save": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const documentId = id(form, "documentId");
      if (!clubId || !documentId) return null;
      const name = text(form, "name").slice(0, 200);
      const body = form.get("body");
      return {
        path: `/api/v1/clubs/${clubId}/governing-documents/${documentId}`,
        method: "PATCH",
        body: {
          ...(name ? { name } : {}),
          ...(typeof body === "string" ? { body: body.slice(0, 200_000) } : {}),
        },
      };
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
  "governing-adopt": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const documentId = id(form, "documentId");
      const versionId = id(form, "versionId");
      const adoptedOn = text(form, "adoptedOn");
      if (!clubId || !documentId || !versionId || !DAY.test(adoptedOn)) return null;
      const effectiveFrom = text(form, "effectiveFrom");
      const decisionBody = text(form, "decisionBody");
      const reference = text(form, "reference").slice(0, 200);
      const supersedes = form
        .getAll("supersedes")
        .filter((v): v is string => typeof v === "string" && isUuid(v));
      return {
        path: `/api/v1/clubs/${clubId}/governing-documents/${documentId}/adopt`,
        method: "POST",
        body: {
          versionId,
          adoptedOn,
          ...(DAY.test(effectiveFrom) ? { effectiveFrom } : {}),
          ...(DECISION_BODIES.has(decisionBody) ? { decisionBody } : {}),
          ...(reference ? { reference } : {}),
          ...(supersedes.length > 0 ? { supersedes: supersedes.slice(0, 20) } : {}),
        },
      };
    },
    done: (form) => withParam(back(form), "adopted", "1"),
  },
  "governing-archive": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const documentId = id(form, "documentId");
      if (!clubId || !documentId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/governing-documents/${documentId}/archive`,
        method: "POST",
      };
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
  "governing-delete": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const documentId = id(form, "documentId");
      if (!clubId || !documentId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/governing-documents/${documentId}`,
        method: "DELETE",
      };
    },
    done: (form) => withParam(safeReturnTo(text(form, "after"), "/"), "deleted", "1"),
  },
  "governing-signers": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const documentId = id(form, "documentId");
      const versionId = id(form, "versionId");
      if (!clubId || !documentId || !versionId) return null;
      const signers: { personId: string; role: string }[] = [];
      for (let n = 0; n < 10; n += 1) {
        const personId = id(form, `signer.${n}.personId`);
        const role = text(form, `signer.${n}.role`);
        if (personId && SIGNER_ROLES.has(role) && !signers.some((x) => x.personId === personId)) {
          signers.push({ personId, role });
        }
      }
      return {
        path: `/api/v1/clubs/${clubId}/documents/${documentId}/versions/${versionId}/signers`,
        method: "PUT",
        body: { signers },
      };
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
  "governing-sign": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const documentId = id(form, "documentId");
      const versionId = id(form, "versionId");
      if (!clubId || !documentId || !versionId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/documents/${documentId}/versions/${versionId}/signatures`,
        method: "POST",
      };
    },
    done: (form) => withParam(back(form), "signed", "1"),
  },
  "agenda-save": {
    call: (form) => {
      const path = meetingPath(form);
      const items = agendaFrom(form);
      if (!path || !items) return null;
      return { path: `${path}/agenda`, method: "PUT", body: { items } };
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
  "agenda-from-template": {
    call: (form) => {
      const path = meetingPath(form);
      // Each title with its key (P3.10: where the budget's papers belong), "" for none.
      const keys = form.getAll("templateItemKey");
      const titles = form
        .getAll("templateItem")
        .map((v, i) => {
          const key = AGENDA_ITEM_KEYS.find((k) => k === keys[i]);
          return {
            title: typeof v === "string" ? v.trim().slice(0, 200) : "",
            ...(key ? { key } : {}),
          };
        })
        .filter((x) => x.title !== "")
        .slice(0, 60);
      if (!path || titles.length === 0) return null;
      return { path: `${path}/agenda`, method: "PUT", body: { items: titles } };
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
  "minutes-assemble": {
    call: (form) => {
      const path = meetingPath(form);
      if (!path) return null;
      const seriesId = id(form, "seriesId");
      return { path: `${path}/minutes`, method: "POST", body: seriesId ? { seriesId } : {} };
    },
    done: (form, result) => {
      const documentId = (result as { documentId?: unknown } | null)?.documentId;
      const clubId = id(form, "clubId");
      return typeof documentId === "string" && clubId && isUuid(documentId)
        ? `/clubs/${clubId}/governing/${documentId}?assembled=1`
        : withParam(back(form), "saved", "1");
    },
  },
  "tasks-status": {
    call: (form) => {
      const assignmentId = id(form, "assignmentId");
      const status = text(form, "status");
      if (!assignmentId || !TASK_STATUSES.has(status)) return null;
      return {
        path: `/api/v1/me/task-assignments/${assignmentId}/status`,
        method: "POST",
        body: { status },
      };
    },
    done: (form) => withParam(back(form, "/me/tasks"), "saved", "1"),
  },
};

/** Announcements (P2.3, ADR 0053): write, send or schedule, edit, withdraw, delete. */
const ANNOUNCEMENT_ACTIONS: Record<string, FormAction> = {
  "announcements-create": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const fields = announcementFields(form);
      if (!clubId || !fields || !fields.title || !fields.body) return null;
      const action = text(form, "send");
      const groupId = id(form, "groupId");
      const body = { ...fields, send: action === "send" || action === "schedule" };
      if (action !== "schedule") delete (body as { scheduledAt?: unknown }).scheduledAt;
      return {
        path: groupId
          ? `/api/v1/clubs/${clubId}/groups/${groupId}/announcements`
          : `/api/v1/clubs/${clubId}/announcements`,
        method: "POST",
        body,
      };
    },
    done: (form, result) => {
      const createdId = (result as { id?: unknown } | null)?.id;
      const clubId = id(form, "clubId");
      return typeof createdId === "string" && clubId && isUuid(createdId)
        ? `/clubs/${clubId}/announcements/${createdId}?saved=1`
        : withParam(back(form), "created", "1");
    },
  },
  "announcements-update": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const announcementId = id(form, "announcementId");
      const fields = announcementFields(form);
      if (!clubId || !announcementId || !fields) return null;
      const action = text(form, "send");
      const body: Record<string, unknown> = { ...fields };
      if (action === "send" || action === "schedule") body.send = true;
      if (action === "draft") body.send = false;
      if (action === "send") delete body.scheduledAt;
      if (Object.keys(body).length === 0) return null;
      return {
        path: `/api/v1/clubs/${clubId}/announcements/${announcementId}`,
        method: "PATCH",
        body,
      };
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
  "announcements-withdraw": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const announcementId = id(form, "announcementId");
      if (!clubId || !announcementId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/announcements/${announcementId}/withdraw`,
        method: "POST",
      };
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
  "announcements-delete": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const announcementId = id(form, "announcementId");
      if (!clubId || !announcementId) return null;
      return { path: `/api/v1/clubs/${clubId}/announcements/${announcementId}`, method: "DELETE" };
    },
    done: (form) => withParam(safeReturnTo(text(form, "after"), "/"), "deleted", "1"),
  },
};

/** The file archive (P2.2, ADR 0049): folders, files, storage, notices' documents. */
const DOCUMENT_ACTIONS: Record<string, FormAction> = {
  "documents-create-folder": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const name = text(form, "name").slice(0, 120);
      if (!clubId || !name) return null;
      const audience = audienceFrom(form);
      if (audience === undefined && text(form, "audience") !== "") return null;
      const body = { name, ...(audience ? { audience } : {}) };
      const parentId = id(form, "parentId");
      const groupId = id(form, "groupId");
      const path = parentId
        ? `/api/v1/clubs/${clubId}/folders/${parentId}/folders`
        : groupId
          ? `/api/v1/clubs/${clubId}/groups/${groupId}/folders`
          : `/api/v1/clubs/${clubId}/folders`;
      return { path, method: "POST", body };
    },
    done: (form, result) => {
      const folderId = (result as { id?: unknown } | null)?.id;
      const clubId = id(form, "clubId");
      return typeof folderId === "string" && clubId && isUuid(folderId)
        ? `/clubs/${clubId}/folders/${folderId}`
        : withParam(back(form), "created", "1");
    },
  },
  "documents-update-folder": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const folderId = id(form, "folderId");
      if (!clubId || !folderId) return null;
      const body: Record<string, unknown> = {};
      const name = text(form, "name").slice(0, 120);
      if (name) body.name = name;
      const audience = audienceFrom(form);
      if (audience !== undefined) body.audience = audience;
      if (Object.keys(body).length === 0) return null;
      return { path: `/api/v1/clubs/${clubId}/folders/${folderId}`, method: "PATCH", body };
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
  "documents-delete-folder": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const folderId = id(form, "folderId");
      if (!clubId || !folderId) return null;
      const confirm = text(form, "confirm") === "true" ? "?confirm=true" : "";
      return { path: `/api/v1/clubs/${clubId}/folders/${folderId}${confirm}`, method: "DELETE" };
    },
    done: (form) => withParam(safeReturnTo(text(form, "after"), "/"), "deleted", "1"),
  },
  "documents-update": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const documentId = id(form, "documentId");
      if (!clubId || !documentId) return null;
      const body: Record<string, unknown> = {};
      const name = text(form, "name").slice(0, 200);
      if (name) body.name = name;
      if (form.has("deleteAfter")) {
        const day = text(form, "deleteAfter");
        if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
        body.deleteAfter = day || null;
      }
      const audience = audienceFrom(form);
      if (audience !== undefined) body.audience = audience;
      if (Object.keys(body).length === 0) return null;
      return { path: `/api/v1/clubs/${clubId}/documents/${documentId}`, method: "PATCH", body };
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
  "documents-delete": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const documentId = id(form, "documentId");
      if (!clubId || !documentId) return null;
      return { path: `/api/v1/clubs/${clubId}/documents/${documentId}`, method: "DELETE" };
    },
    done: (form) => withParam(safeReturnTo(text(form, "after"), "/"), "deleted", "1"),
  },
  "documents-storage": {
    call: (form) => {
      const clubId = id(form, "clubId");
      if (!clubId) return null;
      const clubLimitBytes = megabytes(form, "clubLimitMb");
      if (clubLimitBytes === undefined) return null;
      const groups: { groupId: string; limitBytes: number | null }[] = [];
      for (const groupId of form.getAll("groupId")) {
        if (typeof groupId !== "string" || !isUuid(groupId)) continue;
        const limitBytes = megabytes(form, `groupLimitMb.${groupId}`);
        if (limitBytes === undefined) return null;
        groups.push({ groupId, limitBytes });
      }
      return {
        path: `/api/v1/clubs/${clubId}/storage`,
        method: "PUT",
        body: { clubLimitBytes, groups: groups.slice(0, 200) },
      };
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
  "notice-attachments": {
    call: (form) => {
      const kind = oneOf(["activities", "events"] as const, text(form, "kind"));
      const noticeId = id(form, "noticeId");
      if (!kind || !noticeId) return null;
      const documentIds = [
        ...new Set(
          form.getAll("documentId").filter((v): v is string => typeof v === "string" && isUuid(v)),
        ),
      ].slice(0, 20);
      return {
        path: `/api/v1/${kind}/${noticeId}/attachments`,
        method: "PUT",
        body: { documentIds },
      };
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
};

/** Car pools and expense claims (P2.5, ADR 0048). */
function offerFields(form: FormData) {
  const willingOnly = text(form, "willingOnly") === "on";
  const seats = Number(text(form, "seats"));
  if (!willingOnly && !(Number.isInteger(seats) && seats >= 1 && seats <= 8)) return null;
  const departureAt = text(form, "departureTime") ? instant(form, "date", "departureTime") : null;
  return {
    willingOnly,
    seats: willingOnly ? 0 : seats,
    departurePlace: text(form, "departurePlace") || null,
    departureAt,
    note: text(form, "note") || null,
  };
}
const carpoolBack = (activityId: string) => `/activities/${activityId}`;

// Volunteer duties (P2.6, ADR 0050): the catalogue and settings, a group's
// or the club's shifts, sign-up, swaps, marking, quotas.
const shiftsPath = (clubId: string, groupId: string | null) =>
  groupId
    ? `/api/v1/clubs/${clubId}/groups/${groupId}/duty-shifts`
    : `/api/v1/clubs/${clubId}/duty-shifts`;
const optionalId = (form: FormData, name: string) => id(form, name) ?? undefined;
/** A duty type's usual and highest price for buying out (P3.9); empty: none. */
const BUYOUT_PRICE_FIELDS = { buyoutDefaultMinor: "buyoutDefault", buyoutCapMinor: "buyoutCap" };
const buyoutPriceError = (form: FormData) => {
  const field = Object.values(BUYOUT_PRICE_FIELDS).find((f) => {
    const minor = parseAmount(text(form, f));
    return minor === null || minor < 0;
  });
  return field ? { invalid: "invalid_input", fields: { [field]: "invalid_input" } } : null;
};
const buyoutPrices = (form: FormData) =>
  form.has("buyoutDefault")
    ? Object.fromEntries(
        Object.entries(BUYOUT_PRICE_FIELDS).map(([key, f]) => [
          key,
          parseAmount(text(form, f)) || null,
        ]),
      )
    : {};
const saved = (form: FormData) => withParam(back(form), "saved", "1");

const DUTY_ACTIONS: Record<string, FormAction> = {
  "duty-type-create": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const name = text(form, "name");
      const minAge = text(form, "minAge");
      const childContact = oneOf(DUTY_CHILD_CONTACTS, text(form, "childContact")) ?? "none";
      if (!clubId || !name) return null;
      const wrong = buyoutPriceError(form);
      if (wrong) return wrong;
      return {
        path: `/api/v1/clubs/${clubId}/duty-types`,
        method: "POST",
        body: {
          name,
          instruction: optional(text(form, "instruction")) ?? null,
          minAge: minAge === "" ? null : Number(minAge),
          childContact,
          ...buyoutPrices(form),
        },
      };
    },
    done: saved,
  },
  "duty-type-update": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const typeId = id(form, "typeId");
      if (!clubId || !typeId) return null;
      const body: Record<string, unknown> = {};
      if (form.has("archive")) body.archived = text(form, "archive") === "archive";
      else {
        const wrong = buyoutPriceError(form);
        if (wrong) return wrong;
        Object.assign(body, buyoutPrices(form));
        const minAge = text(form, "minAge");
        body.name = text(form, "name");
        body.instruction = optional(text(form, "instruction")) ?? null;
        body.minAge = minAge === "" ? null : Number(minAge);
        body.childContact = oneOf(DUTY_CHILD_CONTACTS, text(form, "childContact")) ?? "none";
      }
      return { path: `/api/v1/clubs/${clubId}/duty-types/${typeId}`, method: "PATCH", body };
    },
    done: saved,
  },
  "duty-settings": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const visibility = oneOf(DUTY_VISIBILITIES, text(form, "visibility"));
      if (!clubId || !visibility) return null;
      return {
        path: `/api/v1/clubs/${clubId}/duty-settings`,
        method: "PUT",
        body: {
          visibility,
          groupsMayChangeVisibility: text(form, "groupsMayChangeVisibility") === "on",
          aloneWithChildrenForbidden: text(form, "aloneWithChildrenForbidden") === "on",
        },
      };
    },
    done: saved,
  },
  "duty-group-settings": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const groupId = id(form, "groupId");
      if (!clubId || !groupId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/groups/${groupId}/duty-settings`,
        method: "PUT",
        body: { visibility: oneOf(DUTY_VISIBILITIES, text(form, "visibility")) },
      };
    },
    done: saved,
  },
  "duty-shift-create": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const dutyTypeId = id(form, "dutyTypeId");
      const startsAt = instant(form, "date", "startTime");
      const endsAt = instant(form, "date", "endTime");
      const needed = Number(text(form, "needed") || "1");
      if (!clubId || !dutyTypeId || !startsAt || !endsAt || !(needed >= 1 && needed <= 50)) {
        return null;
      }
      return {
        path: shiftsPath(clubId, id(form, "groupId")),
        method: "POST",
        body: {
          dutyTypeId,
          title: optional(text(form, "title")) ?? null,
          note: optional(text(form, "note")) ?? null,
          startsAt,
          endsAt,
          needed,
          activityId: optionalId(form, "activityId") ?? null,
        },
      };
    },
    done: saved,
  },
  "duty-shift-delete": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const shiftId = id(form, "shiftId");
      return clubId && shiftId
        ? { path: `${shiftsPath(clubId, id(form, "groupId"))}/${shiftId}`, method: "DELETE" }
        : null;
    },
    done: saved,
  },
  "duty-assign": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const shiftId = id(form, "shiftId");
      const personId = id(form, "personId");
      if (!clubId || !shiftId || !personId) return null;
      return {
        path: `${shiftsPath(clubId, id(form, "groupId"))}/${shiftId}/assignments`,
        method: "POST",
        body: { personId, countsForPersonId: optionalId(form, "countsForPersonId") ?? null },
      };
    },
    done: saved,
  },
  "duty-unassign": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const shiftId = id(form, "shiftId");
      const assignmentId = id(form, "assignmentId");
      return clubId && shiftId && assignmentId
        ? {
            path: `${shiftsPath(clubId, id(form, "groupId"))}/${shiftId}/assignments/${assignmentId}`,
            method: "DELETE",
          }
        : null;
    },
    done: saved,
  },
  "duty-mark": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const shiftId = id(form, "shiftId");
      const assignmentId = id(form, "assignmentId");
      const status = oneOf(TASK_ASSIGNMENT_STATUSES, text(form, "status"));
      if (!clubId || !shiftId || !assignmentId || !status) return null;
      return {
        path: `${shiftsPath(clubId, id(form, "groupId"))}/${shiftId}/assignments/${assignmentId}/status`,
        method: "POST",
        body: { status },
      };
    },
    done: saved,
  },
  "duty-quota": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const groupId = id(form, "groupId");
      const seasonId = id(form, "seasonId");
      const raw = text(form, "shiftsPerPlayer");
      const shiftsPerPlayer = raw === "" ? null : Number(raw);
      if (!clubId || !groupId || !seasonId) return null;
      if (
        shiftsPerPlayer !== null &&
        !(Number.isInteger(shiftsPerPlayer) && shiftsPerPlayer >= 0)
      ) {
        return null;
      }
      // The price of buying out (P3.9), where the form has it; empty: not offered.
      const buyout: Record<string, unknown> = {};
      if (form.has("buyoutPrice")) {
        const price = parseAmount(text(form, "buyoutPrice"));
        if (price === null || price < 0) {
          return { invalid: "invalid_input", fields: { buyoutPrice: "invalid_input" } };
        }
        buyout.buyoutPriceMinor = price === 0 ? null : price;
        const days = text(form, "buyoutUntilDays");
        if (/^\d{1,2}$/.test(days)) buyout.buyoutUntilDays = Number(days);
        if (form.has("deskOffered")) {
          buyout.buyoutToCashDesk = form.get("buyoutToCashDesk") === "on";
        }
      }
      return {
        path: `/api/v1/clubs/${clubId}/groups/${groupId}/duty-quotas`,
        method: "PUT",
        body: { seasonId, shiftsPerPlayer, ...buyout },
      };
    },
    done: saved,
  },
  "duty-signup": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const shiftId = id(form, "shiftId");
      if (!clubId || !shiftId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/duty-shifts/${shiftId}/signups`,
        method: "POST",
        body: {
          personId: optionalId(form, "personId") ?? null,
          countsForPersonId: optionalId(form, "countsForPersonId") ?? null,
        },
      };
    },
    done: saved,
  },
  "duty-cancel": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const shiftId = id(form, "shiftId");
      const assignmentId = id(form, "assignmentId");
      return clubId && shiftId && assignmentId
        ? {
            path: `/api/v1/clubs/${clubId}/duty-shifts/${shiftId}/signups/${assignmentId}`,
            method: "DELETE",
          }
        : null;
    },
    done: saved,
  },
  "duty-swap": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const assignmentId = id(form, "assignmentId");
      const kind = oneOf(DUTY_SWAP_KINDS, text(form, "kind"));
      if (!clubId || !assignmentId || !kind) return null;
      return {
        path: `/api/v1/clubs/${clubId}/duty-assignments/${assignmentId}/swaps`,
        method: "POST",
        body: { kind, countsForPersonId: optionalId(form, "countsForPersonId") ?? null },
      };
    },
    done: saved,
  },
  "duty-swap-answer": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const swapId = id(form, "swapId");
      const answer = oneOf(
        ["take", "accept", "decline", "withdraw"] as const,
        text(form, "answer"),
      );
      if (!clubId || !swapId || !answer) return null;
      return {
        path: `/api/v1/clubs/${clubId}/duty-swaps/${swapId}/${answer}`,
        method: "POST",
        body:
          answer === "take"
            ? { countsForPersonId: optionalId(form, "countsForPersonId") ?? null }
            : undefined,
      };
    },
    done: saved,
  },
};

const CARPOOL_ACTIONS: Record<string, FormAction> = {
  "carpool-offer": {
    call: (form) => {
      const activityId = id(form, "activityId");
      const fields = offerFields(form);
      if (!activityId || !fields) return null;
      return {
        path: `/api/v1/activities/${activityId}/carpool/offers`,
        method: "POST",
        body: {
          ...fields,
          withReturn: text(form, "withReturn") === "on",
          // The way home: its own place and time (P2.7c), on the activity's last day.
          ...(text(form, "withReturn") === "on"
            ? {
                returnDeparturePlace: text(form, "returnDeparturePlace") || null,
                returnDepartureAt: text(form, "returnDepartureTime")
                  ? instant(form, "returnDate", "returnDepartureTime")
                  : null,
              }
            : {}),
        },
      };
    },
    done: (form) => withParam(carpoolBack(text(form, "activityId")), "saved", "1"),
  },
  // My car-pool defaults (P2.7f), on "Min profil"; "clear" removes them.
  "carpool-defaults": {
    call: (form) => {
      if (text(form, "clear") === "1") {
        return { path: "/api/v1/me/carpool-settings", method: "PUT", body: { settings: null } };
      }
      const seats = Number(text(form, "seats"));
      const minutes = text(form, "returnMinutes");
      const returnMinutes = minutes === "" ? null : Number(minutes);
      const wrong: Record<string, string> = {};
      if (!(Number.isInteger(seats) && seats >= 1 && seats <= 8)) wrong.seats = "invalid_number";
      if (
        returnMinutes !== null &&
        !(Number.isInteger(returnMinutes) && returnMinutes >= 0 && returnMinutes <= 240)
      ) {
        wrong.returnMinutes = "invalid_number";
      }
      if (Object.keys(wrong).length > 0) return { invalid: "invalid_input", fields: wrong };
      return {
        path: "/api/v1/me/carpool-settings",
        method: "PUT",
        body: {
          settings: {
            seats,
            departurePlace: text(form, "departurePlace") || null,
            note: text(form, "note") || null,
            returnMinutes,
          },
        },
      };
    },
    done: (form) => withParam(back(form, "/me/profile"), "saved", "carpool"),
  },
  // "Skapa samåkning" (P2.7f): my defaults, there and home; stays on the page.
  "carpool-quick": {
    call: (form) => {
      const activityId = id(form, "activityId");
      const fields = offerFields(form);
      if (!activityId || !fields) return null;
      return {
        path: `/api/v1/activities/${activityId}/carpool/offers`,
        method: "POST",
        body: {
          ...fields,
          withReturn: true,
          returnDeparturePlace: text(form, "returnDeparturePlace") || null,
        },
      };
    },
    done: (form) => withParam(back(form), "saved", "carpool"),
  },
  "carpool-update": {
    call: (form) => {
      const activityId = id(form, "activityId");
      const offerId = id(form, "offerId");
      if (!activityId || !offerId) return null;
      const distance = text(form, "distanceKm");
      const distanceKm = distance === "" ? null : Number(distance);
      if (distanceKm !== null && !(distanceKm >= 0 && distanceKm <= 5000)) return null;
      // Before the trip the car's fields are in the form; after it the distance alone.
      const trip = form.has("seats") ? offerFields(form) : {};
      if (trip === null) return null;
      return {
        path: `/api/v1/activities/${activityId}/carpool/offers/${offerId}`,
        method: "PATCH",
        body: { ...trip, distanceKm },
      };
    },
    done: (form) => withParam(carpoolBack(text(form, "activityId")), "saved", "1"),
  },
  "carpool-delete": {
    call: (form) => {
      const activityId = id(form, "activityId");
      const offerId = id(form, "offerId");
      return activityId && offerId
        ? { path: `/api/v1/activities/${activityId}/carpool/offers/${offerId}`, method: "DELETE" }
        : null;
    },
    done: (form) => withParam(carpoolBack(text(form, "activityId")), "saved", "1"),
  },
  "carpool-book": {
    call: (form) => {
      const activityId = id(form, "activityId");
      const offerId = id(form, "offerId");
      const passengerPersonId = id(form, "passengerPersonId");
      if (!activityId || !offerId || !passengerPersonId) return null;
      return {
        path: `/api/v1/activities/${activityId}/carpool/offers/${offerId}/bookings`,
        method: "POST",
        body: {
          passengerPersonId,
          alsoReturn: text(form, "alsoReturn") === "on",
          confirmAlone: text(form, "confirmAlone") === "on",
        },
      };
    },
    // Back where the seat was booked (P2.7c: the schedule too, in place).
    done: (form) => withParam(back(form), "booked", "1"),
  },
  "carpool-cancel": {
    call: (form) => {
      const activityId = id(form, "activityId");
      const offerId = id(form, "offerId");
      const bookingId = id(form, "bookingId");
      if (!activityId || !offerId || !bookingId) return null;
      return {
        path: `/api/v1/activities/${activityId}/carpool/offers/${offerId}/bookings/${bookingId}`,
        method: "DELETE",
      };
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
  "carpool-confirm": {
    call: (form) => {
      const bookingId = id(form, "bookingId");
      return bookingId
        ? { path: `/api/v1/me/carpool-bookings/${bookingId}/confirm`, method: "POST" }
        : null;
    },
    done: (form) => withParam(back(form, "/me/carpools"), "confirmed", "1"),
  },
  "carpool-age": {
    call: (form) => {
      const personId = id(form, "personId");
      const raw = text(form, "age");
      const age = raw === "" ? null : Number(raw);
      if (!personId || (age !== null && !(Number.isInteger(age) && age >= 7 && age <= 18))) {
        return null;
      }
      return { path: `/api/v1/me/wards/${personId}/carpool-age`, method: "PUT", body: { age } };
    },
    done: (form) => withParam(back(form, "/me/family"), "saved", "1"),
  },
  "carpool-group-settings": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const groupId = id(form, "groupId");
      if (!clubId || !groupId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/groups/${groupId}/carpool-settings`,
        method: "PUT",
        body: { statsPublic: text(form, "statsPublic") === "on" },
      };
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
  "carpool-club-settings": {
    call: (form) => {
      const clubId = id(form, "clubId");
      if (!clubId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/carpool-settings`,
        method: "PUT",
        body: {
          startLocationId: id(form, "startLocationId"),
          // The way home's default minutes (P2.7f); empty: none (15).
          ...(form.has("returnMinutes")
            ? {
                returnMinutes:
                  returnMinutesOf(form, true, "returnMinutes").carpoolReturnMinutes ?? null,
              }
            : {}),
        },
      };
    },
    done: (form) => withParam(back(form), "saved", "1"),
  },
  "carpool-delete-old": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const before = text(form, "before");
      if (!clubId || !isDate(before)) return null;
      return { path: `/api/v1/clubs/${clubId}/carpools?before=${before}`, method: "DELETE" };
    },
    done: (form) => withParam(back(form), "deleted", "1"),
  },
  "expense-claim": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const groupId = id(form, "groupId");
      const offerIds = [
        ...new Set(
          form.getAll("offerId").filter((v): v is string => typeof v === "string" && isUuid(v)),
        ),
      ];
      if (!clubId || !groupId || offerIds.length === 0) return null;
      return {
        path: "/api/v1/me/expense-claims",
        method: "POST",
        body: {
          clubId,
          groupId,
          offerIds,
          ...(id(form, "projectId") ? { projectId: id(form, "projectId") } : {}),
        },
      };
    },
    done: (form) => withParam(back(form, "/me/expenses"), "submitted", "1"),
  },
  // What a claim is booked on; an empty choice is none (or the group's own).
  "expense-accounting": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const claimId = id(form, "claimId");
      if (!clubId || !claimId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/expense-claims/${claimId}/accounting`,
        method: "PATCH",
        body: { projectId: id(form, "projectId"), costCentreId: id(form, "costCentreId") },
      };
    },
    done: (form) => withParam(back(form), "accountingSaved", "1"),
  },
  "expense-decide": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const claimId = id(form, "claimId");
      const decision = oneOf(["approve", "reject"] as const, text(form, "decision"));
      if (!clubId || !claimId || !decision) return null;
      const reason = text(form, "reason");
      if (decision === "reject" && !reason) return null;
      return {
        path: `/api/v1/clubs/${clubId}/expense-claims/${claimId}/decision`,
        method: "POST",
        body: {
          decision,
          ...(reason ? { reason } : {}),
          // "Belasta lagkassan" (P3.9), only where the form offered it.
          ...(decision === "approve" && form.has("deskOffered")
            ? { chargeCashDesk: form.get("chargeCashDesk") === "on" }
            : {}),
        },
      };
    },
    done: (form) => withParam(back(form), "decided", "1"),
  },
};

// Plugins and grant reports (P2.7 part C): a club's plugin is enabled and
// configured in one PUT (fields named config.<key> with their types in
// `configKeys`, secrets as secret.<name>, removed with secretRemove.<name>;
// an empty secret field leaves the stored one); a period's report is locked.
const KEY = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;
const GRANT_ACTIONS: Record<string, FormAction> = {
  "club-plugin-save": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const pluginId = text(form, "pluginId");
      if (!clubId || !/^[a-z]{2,}(\.[a-z0-9-]+)+$/.test(pluginId)) return null;
      const config: Record<string, string | number | boolean | null> = {};
      for (const entry of text(form, "configKeys").split(",").filter(Boolean)) {
        const [key = "", type = ""] = entry.split(":");
        if (!KEY.test(key)) return null;
        const value = text(form, `config.${key}`);
        if (type === "boolean") config[key] = form.get(`config.${key}`) === "on";
        else if (value === "") config[key] = null;
        else if (type === "number") {
          const n = Number(value.replace(",", "."));
          if (!Number.isFinite(n)) return null;
          config[key] = n;
        } else config[key] = value;
      }
      const secrets: Record<string, string | null> = {};
      for (const name of text(form, "secretNames").split(",").filter(Boolean)) {
        if (!KEY.test(name)) return null;
        const value = text(form, `secret.${name}`);
        if (form.get(`secretRemove.${name}`) === "on") secrets[name] = null;
        else if (value !== "") secrets[name] = value;
      }
      return {
        path: `/api/v1/clubs/${clubId}/plugins/${pluginId}`,
        method: "PUT",
        body: { enabled: form.get("enabled") === "on", config, secrets },
      };
    },
    done: saved,
  },
  "grant-report-lock": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const reportId = id(form, "reportId");
      return clubId && reportId
        ? { path: `/api/v1/clubs/${clubId}/grants/reports/${reportId}/lock`, method: "POST" }
        : null;
    },
    done: (form) => withParam(back(form), "locked", "1"),
  },
};

/** Background checks (P2.8): tick off, delete, request, the club's stricter requirements. */
// Programmes and templates (P2.9, ADR 0054).
const isClock = (value: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const intIn = (value: string, min: number, max: number): number | null => {
  const n = Number(value);
  return value !== "" && Number.isInteger(n) && n >= min && n <= max ? n : null;
};
/** The template's items as the page sent them (the editor works on the whole list). */
function templateItemsOf(form: FormData): Record<string, unknown>[] | null {
  try {
    const parsed: unknown = JSON.parse(text(form, "items") || "[]");
    return Array.isArray(parsed) && parsed.length <= 300
      ? (parsed as Record<string, unknown>[])
      : null;
  } catch {
    return null;
  }
}
const templatePath = (form: FormData) => {
  const clubId = id(form, "clubId");
  const templateId = id(form, "templateId");
  return clubId && templateId ? `/api/v1/clubs/${clubId}/programme-templates/${templateId}` : null;
};
/** The slots to groups and the places replaced (laying out and copying). */
function layoutBody(form: FormData): Record<string, unknown> | null {
  const firstDay = text(form, "firstDay");
  if (!isDate(firstDay)) return null;
  const slots: Record<string, string[]> = {};
  for (const key of text(form, "slotKeys")
    .split(",")
    .filter((k) => /^[a-z0-9_-]{1,40}$/.test(k))) {
    slots[key] = form
      .getAll(`slot_${key}`)
      .filter((v): v is string => typeof v === "string" && isUuid(v));
  }
  const locations: Record<string, string> = {};
  for (const from of text(form, "locationIds").split(",").filter(isUuid)) {
    const to = id(form, `loc_${from}`);
    if (to && to !== from) locations[from] = to;
  }
  return {
    firstDay,
    slots,
    locations,
    ...(optional(text(form, "title")) ? { title: text(form, "title") } : {}),
    ...(optional(text(form, "edition")) ? { edition: text(form, "edition") } : {}),
  };
}

const PROGRAMME_ACTIONS: Record<string, FormAction> = {
  "programme-template-create": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const name = text(form, "name");
      if (!clubId) return null;
      if (!name) return { invalid: "invalid_input", fields: { name: "required" } };
      const scope = text(form, "scope");
      const groupId = scope === "club" ? null : id(form, "scope");
      if (scope !== "club" && !groupId) return null;
      const kind = text(form, "sourceKind");
      let source: Record<string, unknown> | null = null;
      if (kind === "empty") source = { empty: true };
      else if (kind === "programme" && id(form, "programmeId")) {
        source = { programmeId: id(form, "programmeId") };
      } else if (kind === "event" && id(form, "eventId")) source = { eventId: id(form, "eventId") };
      else if (kind === "activity" && id(form, "activityId")) {
        source = { activityId: id(form, "activityId") };
      } else if (kind === "range" && id(form, "groupId")) {
        const from = text(form, "from");
        const to = text(form, "to");
        if (!isDate(from) || !isDate(to)) {
          return {
            invalid: "invalid_input",
            fields: {
              ...(isDate(from) ? {} : { from: "invalid_date" }),
              ...(isDate(to) ? {} : { to: "invalid_date" }),
            },
          };
        }
        source = { groupId: id(form, "groupId"), from, to };
      }
      if (!source) return null;
      return {
        path: `/api/v1/clubs/${clubId}/programme-templates`,
        method: "POST",
        body: { name, groupId, source },
      };
    },
    done: (form, result) => {
      const created = (result as { id?: string } | null)?.id;
      return created
        ? `/clubs/${id(form, "clubId")}/programme-templates/${created}?saved=template`
        : back(form);
    },
  },
  "programme-template-details": {
    call: (form) => {
      const path = templatePath(form);
      const name = text(form, "name");
      const dayCount = intIn(text(form, "dayCount"), 1, 31);
      if (!path) return null;
      if (!name || dayCount === null) {
        return {
          invalid: "invalid_input",
          fields: {
            ...(name ? {} : { name: "required" }),
            ...(dayCount === null ? { dayCount: "invalid_number" } : {}),
          },
        };
      }
      return {
        path,
        method: "PATCH",
        body: { name, description: optional(text(form, "description")) ?? null, dayCount },
      };
    },
    done: (form) => withParam(back(form), "saved", "updated"),
  },
  "programme-template-archive": {
    call: (form) => {
      const path = templatePath(form);
      return path ? { path, method: "DELETE" } : null;
    },
    done: (form) => withParam(back(form), "saved", "archived"),
  },
  "programme-template-items": {
    call: (form) => {
      const path = templatePath(form);
      const items = templateItemsOf(form);
      if (!path || !items) return null;
      const op = text(form, "op");
      const ref = text(form, "ref");
      let next: Record<string, unknown>[];
      if (op === "remove") {
        next = items.filter((i) => i.ref !== ref && i.parentRef !== ref);
      } else if (op === "move") {
        const day = intIn(text(form, "day"), 0, 30);
        if (day === null) return null;
        next = items.map((i) => {
          if (i.ref !== ref && i.parentRef !== ref) return i;
          const shift = day - Number(i.dayOffset);
          return { ...i, dayOffset: day, endDayOffset: Number(i.endDayOffset) + shift };
        });
      } else if (op === "add") {
        const kind = text(form, "kind");
        const title = text(form, "title");
        const day = intIn(text(form, "day"), 0, 30);
        const startTime = text(form, "startTime");
        const endTime = text(form, "endTime");
        const wrong: Record<string, string> = {};
        if (!title) wrong.title = "required";
        if (day === null) wrong.day = "invalid_number";
        if (!isClock(startTime)) wrong.startTime = "invalid_time";
        if (!isClock(endTime) || endTime <= startTime) wrong.endTime = "invalid_time";
        const isShift = kind === "duty_shift";
        if (isShift && !id(form, "dutyTypeId")) wrong.dutyTypeId = "required";
        if (Object.keys(wrong).length > 0) return { invalid: "invalid_input", fields: wrong };
        const activityKind = (ACTIVITY_KINDS as readonly string[]).includes(kind) ? kind : null;
        if (!isShift && !activityKind) return null;
        const slot = text(form, "slot");
        const parentRef = isShift ? (optional(text(form, "parentRef")) ?? null) : null;
        next = [
          ...items,
          {
            ref: `new-${items.length}`,
            kind: isShift ? "duty_shift" : "activity",
            parentRef,
            dayOffset: day,
            startTime,
            endDayOffset: day,
            endTime,
            slotKeys: slot ? [slot] : [],
            title,
            activityKind: isShift ? null : activityKind,
            kindLabel: activityKind === "other" ? title.slice(0, 60) : null,
            notes: null,
            locationId: id(form, "locationId"),
            locationText: id(form, "locationId")
              ? null
              : (optional(text(form, "locationText")) ?? null),
            meetMinutesBefore: null,
            meetPlace: null,
            transportMode: null,
            homeAway: null,
            opponent: null,
            responseMode: isShift ? null : activityKind === "other" ? "none" : "requested",
            dutyTypeId: isShift ? id(form, "dutyTypeId") : null,
            needed: isShift ? (intIn(text(form, "needed"), 1, 50) ?? 1) : null,
          },
        ];
      } else {
        return null;
      }
      return { path, method: "PATCH", body: { items: next } };
    },
    done: (form) => withParam(back(form), "saved", "updated"),
  },
  "programme-template-slots": {
    call: (form) => {
      const path = templatePath(form);
      if (!path) return null;
      const keys = text(form, "slotKeys")
        .split(",")
        .filter((k) => /^[a-z0-9_-]{1,40}$/.test(k));
      const slots = keys.map((key) => ({
        key,
        label: text(form, `label_${key}`).slice(0, 60) || key,
        defaultGroupId: id(form, `group_${key}`),
      }));
      const added = text(form, "newSlot").slice(0, 60);
      if (added) {
        let n = keys.length + 1;
        while (keys.includes(`g${n}`)) n++;
        slots.push({ key: `g${n}`, label: added, defaultGroupId: id(form, "newSlotGroup") });
      }
      return { path, method: "PATCH", body: { slots } };
    },
    done: (form) => withParam(back(form), "saved", "updated"),
  },
  "programme-template-event": {
    call: (form) => {
      const path = templatePath(form);
      if (!path) return null;
      if (text(form, "remove") === "1")
        return { path, method: "PATCH", body: { eventSettings: null } };
      const title = text(form, "eventTitle");
      if (!title) return { invalid: "invalid_input", fields: { eventTitle: "required" } };
      const days = (name: string) => intIn(text(form, name), 0, 365);
      return {
        path,
        method: "PATCH",
        body: {
          eventSettings: {
            title,
            audience: text(form, "audience") === "club" ? "club" : "groups",
            capacity: intIn(text(form, "capacity"), 1, 10_000),
            opensDaysBefore: days("opensDaysBefore"),
            closesDaysBefore: days("closesDaysBefore"),
          },
        },
      };
    },
    done: (form) => withParam(back(form), "saved", "updated"),
  },
  "programme-apply": {
    call: (form) => {
      const path = templatePath(form);
      const body = layoutBody(form);
      if (!path) return null;
      if (!body) return { invalid: "invalid_input", fields: { firstDay: "invalid_date" } };
      return { path: `${path}/apply`, method: "POST", body };
    },
    done: (form, result) => {
      const programme = (result as { programme?: { id?: string } } | null)?.programme?.id;
      return programme
        ? `/clubs/${id(form, "clubId")}/programmes/${programme}?saved=created`
        : back(form);
    },
  },
  "programme-copy": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const programmeId = id(form, "programmeId");
      const body = layoutBody(form);
      if (!clubId || !programmeId) return null;
      if (!body) return { invalid: "invalid_input", fields: { firstDay: "invalid_date" } };
      const { edition: _edition, ...copy } = body;
      return {
        path: `/api/v1/clubs/${clubId}/programmes/${programmeId}/copy`,
        method: "POST",
        body: copy,
      };
    },
    done: (form, result) => {
      const programme = (result as { programme?: { id?: string } } | null)?.programme?.id;
      return programme
        ? `/clubs/${id(form, "clubId")}/programmes/${programme}?saved=created`
        : back(form);
    },
  },
  "programme-delete": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const programmeId = id(form, "programmeId");
      return clubId && programmeId
        ? { path: `/api/v1/clubs/${clubId}/programmes/${programmeId}`, method: "DELETE" }
        : null;
    },
    done: (form) => withParam(back(form), "saved", "deleted"),
  },
  "event-programme": {
    call: (form) => {
      const eventId = id(form, "eventId");
      return eventId ? { path: `/api/v1/events/${eventId}/programme`, method: "POST" } : null;
    },
    done: (form, result) => {
      const programme = result as { id?: string } | null;
      return programme?.id ? `/clubs/${id(form, "clubId")}/programmes/${programme.id}` : back(form);
    },
  },
};

const BACKGROUND_CHECK_ACTIONS: Record<string, FormAction> = {
  "background-check-record": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const personId = id(form, "personId");
      const issuedOn = text(form, "issuedOn");
      const [pluginId = "", checkType = ""] = text(form, "type").split(":");
      if (!clubId) return null;
      const wrong: Record<string, string> = {};
      if (!personId) wrong.personId = "required";
      if (!isDate(issuedOn)) wrong.issuedOn = "invalid_date";
      if (!pluginId || !checkType) wrong.type = "required";
      if (Object.keys(wrong).length > 0) return { invalid: "invalid_input", fields: wrong };
      return {
        path: `/api/v1/clubs/${clubId}/background-checks/records`,
        method: "POST",
        body: {
          personId,
          pluginId,
          checkType,
          issuedOn,
          method: text(form, "method") === "digital_mailbox" ? "digital_mailbox" : "viewed",
        },
      };
    },
    done: (form) => withParam(back(form), "saved", "recorded"),
  },
  "background-check-delete": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const recordId = id(form, "recordId");
      return clubId && recordId
        ? {
            path: `/api/v1/clubs/${clubId}/background-checks/records/${recordId}`,
            method: "DELETE",
          }
        : null;
    },
    done: (form) => withParam(back(form), "saved", "deleted"),
  },
  "background-check-request": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const personId = id(form, "personId");
      const [pluginId = "", checkType = ""] = text(form, "type").split(":");
      if (!clubId || !personId || !pluginId || !checkType) return null;
      return {
        path: `/api/v1/clubs/${clubId}/background-checks/requests`,
        method: "POST",
        body: { personId, pluginId, checkType },
      };
    },
    done: (form) => withParam(back(form), "saved", "requested"),
  },
  "background-check-requirements": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const pluginId = text(form, "pluginId");
      if (!clubId || !/^[a-z]{2,}(\.[a-z0-9-]+)+$/.test(pluginId)) return null;
      const checkType = text(form, "checkType");
      const categories = [
        "regular_contact_with_children",
        "alone_with_children",
        "overnight",
        "board",
      ] as const;
      const months = text(form, "recheckMonths");
      const recheckMonths = months === "" ? null : Number(months);
      if (
        recheckMonths !== null &&
        !(Number.isInteger(recheckMonths) && recheckMonths >= 1 && recheckMonths <= 120)
      ) {
        return { invalid: "invalid_input", fields: { recheckMonths: "invalid_number" } };
      }
      // The categories the club requires (more than the plugin), each with the club's interval.
      const clubRequirements = categories
        .filter((c) => form.get(`require.${c}`) === "on")
        .map((category) => ({ pluginId, category, checkType, recheckMonths }));
      const dutyTypes = form
        .getAll("dutyTypeId")
        .filter((v): v is string => typeof v === "string" && isUuid(v))
        .map((typeId) => {
          const value = text(form, `dutyCategory.${typeId}`);
          return {
            id: typeId,
            category: (categories as readonly string[]).includes(value)
              ? (value as (typeof categories)[number])
              : null,
          };
        });
      return {
        path: `/api/v1/clubs/${clubId}/background-checks/requirements`,
        method: "PUT",
        body: { clubRequirements, dutyTypes },
      };
    },
    done: (form) => withParam(back(form), "saved", "requirements"),
  },
};

// Profile pictures (P3.3, ADR 0061): uploading goes through /me/picture/upload.
const PICTURE_ACTIONS: Record<string, FormAction> = {
  /** The person or a guardian removes the common picture or (clubId) the club's own. */
  "remove-picture": {
    call: (form) => {
      const personId = id(form, "personId");
      if (!personId) return null;
      const clubId = id(form, "clubId");
      return {
        path: `/api/v1/people/${personId}/picture${clubId ? `?clubId=${clubId}` : ""}`,
        method: "DELETE",
      };
    },
    done: (form) => withParam(back(form), "picture", "removed"),
  },
  /** A leader takes a member's picture away in the club, or as a leader of their group. */
  "take-away-picture": {
    call: (form) => {
      const personId = id(form, "personId");
      const reason = oneOf(PICTURE_REMOVAL_REASONS, text(form, "reason"));
      if (!personId || !reason) return null;
      const clubId = id(form, "clubId");
      const groupId = id(form, "groupId");
      if (groupId) {
        return {
          path: `/api/v1/groups/${groupId}/members/${personId}/picture/remove`,
          method: "POST",
          body: { reason },
        };
      }
      if (!clubId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/people/${personId}/picture/remove`,
        method: "POST",
        body: { reason },
      };
    },
    done: (form) => withParam(back(form), "picture", "takenAway"),
  },
  /** Children's pictures only to the child, their family and their leaders (one tap). */
  "update-club-picture-settings": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const hide = text(form, "hideMinorPictures");
      if (!clubId || (hide !== "true" && hide !== "false")) return null;
      return {
        path: `/api/v1/clubs/${clubId}/settings`,
        method: "PATCH",
        body: { hideMinorPictures: hide === "true" },
      };
    },
    done: (form) => withParam(back(form), "updated", "1"),
  },
  /** Whether "Done" in attendance tells the parents of a child who did not come (one tap). */
  "update-club-attendance-settings": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const on = text(form, "absenceNotices");
      if (!clubId || (on !== "true" && on !== "false")) return null;
      return {
        path: `/api/v1/clubs/${clubId}/settings`,
        method: "PATCH",
        body: { absenceNotices: on === "true" },
      };
    },
    done: (form) => withParam(back(form), "updated", "1"),
  },
  /** Whether members and parents can write to all the leaders of a group at once (one tap). */
  "update-club-chat-settings": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const on = text(form, "writeToLeaders");
      if (!clubId || (on !== "true" && on !== "false")) return null;
      return {
        path: `/api/v1/clubs/${clubId}/settings`,
        method: "PATCH",
        body: { writeToLeaders: on === "true" },
      };
    },
    done: (form) => withParam(back(form), "updated", "1"),
  },
};

export const FORM_ACTIONS: Record<string, FormAction> = {
  // A security message from the operators (P3.26 part C), for the clubs one manages.
  "platform-message-confirm": {
    call: (form) => {
      const messageId = text(form, "messageId");
      return messageId && isUuid(messageId)
        ? { path: `/api/v1/me/platform-messages/${messageId}/confirm`, method: "POST" }
        : null;
    },
    done: (form) => `/me/platform-messages/${text(form, "messageId")}`,
  },
  ...ACCOUNTING_ACTIONS,
  ...SETUP_ACTIONS,
  ...PAYMENT_ACTIONS,
  ...PAYOUT_ACTIONS,
  ...FEE_ACTIONS,
  ...AUTOMATION_ACTIONS_MAP,
  ...WATCH_ACTIONS,
  ...HOSTING_ACTIONS,
  ...OPS_ACTIONS,
  ...SUPPORT_ACTIONS,
  ...PUBLIC_SITE_ACTIONS,
  ...CLUB_LOOK_ACTIONS,
  ...PUBLIC_POST_ACTIONS,
  ...CASH_DESK_ACTIONS,
  ...BUDGET_ACTIONS,
  ...MATCH_ACTIONS,
  ...PROFILE_ACTIONS,
  ...BOOKING_ACTIONS,
  ...TRAINING_ACTIONS,
  ...PICTURE_ACTIONS,
  ...BACKGROUND_CHECK_ACTIONS,
  ...PROGRAMME_ACTIONS,
  ...GRANT_ACTIONS,
  ...CARPOOL_ACTIONS,
  ...DUTY_ACTIONS,
  ...ANNOUNCEMENT_ACTIONS,
  ...GOVERNING_ACTIONS,
  ...DOCUMENT_ACTIONS,
  ...FAMILY_ACTIONS,
  ...BILLING_ACTIONS,
  ...CALENDAR_ACTIONS,
  ...PROTECTION_ACTIONS,
  ...PRIVACY_ACTIONS,
  ...NOTIFICATION_ACTIONS,
  ...CLUB_ACTIONS,
  ...GROUP_ACTIONS,
  ...WAITLIST_ACTIONS,
  ...ACTIVITY_ACTIONS,
  ...EVENT_ACTIONS,
  // P2.7d (ADR 0057): phone and address, by the person (or a guardian for
  // them) or, with scope=club, by the club's registrars.
  "update-contact": {
    call: (form) => {
      const personId = id(form, "personId");
      if (!personId) return null;
      const address = {
        street: text(form, "street"),
        postalCode: text(form, "postalCode"),
        city: text(form, "city"),
        country: (text(form, "country") || "SE").toUpperCase(),
      };
      const anyAddress = [address.street, address.postalCode, address.city].some((v) => v !== "");
      const clubId = text(form, "scope") === "club" ? id(form, "clubId") : null;
      return {
        path: clubId
          ? `/api/v1/people/${personId}/club-contact?clubId=${clubId}`
          : `/api/v1/people/${personId}/contact`,
        method: "PATCH",
        body: {
          phone: optional(text(form, "phone")) ?? null,
          ...(form.has("street") ? { address: anyAddress ? address : null } : {}),
        },
      };
    },
    done: (form) => withParam(back(form), "saved", "contact"),
  },
  "update-name": {
    call: (form) => {
      const personId = id(form, "personId");
      const body = nameFields(form);
      return personId && body
        ? { path: `/api/v1/people/${personId}/name`, method: "PATCH", body }
        : null;
    },
    done: (form) => withParam(back(form), "saved", "name"),
  },
  "request-email-change": {
    call: (form) => {
      const email = text(form, "email");
      return email ? { path: "/api/v1/me/email", method: "POST", body: { email } } : null;
    },
    done: (form) => back(form, "/me/profile"),
  },
  "confirm-email-change": {
    call: (form) => {
      const code = text(form, "code").replace(/\s/g, "");
      return /^[0-9]{6}$/.test(code)
        ? { path: "/api/v1/me/email/confirm", method: "POST", body: { code } }
        : { invalid: "email_code_invalid" };
    },
    done: (form) => withParam(back(form, "/me/profile"), "saved", "email"),
  },
  "cancel-email-change": {
    call: () => ({ path: "/api/v1/me/email/pending", method: "DELETE" }),
    done: (form) => back(form, "/me/profile"),
  },
  "complete-profile": {
    call: (form) => ({
      path: "/api/v1/me/profile",
      method: "PUT",
      body: {
        birthDate: text(form, "birthDate"),
        ...nameFields(form),
      },
    }),
    done: (form) => back(form),
  },
  "request-join": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const personIds = form
        .getAll("personId")
        .filter((v): v is string => typeof v === "string" && isUuid(v));
      if (!clubId || personIds.length === 0) return null;
      return {
        path: `/api/v1/clubs/${clubId}/join-requests`,
        method: "POST",
        body: { personIds, message: optional(text(form, "message")) },
      };
    },
    done: (_form, result) => {
      const items = (result as { items?: { result: string }[] } | null)?.items ?? [];
      return items.every((i) => i.result === "member") ? "/?joined=1" : "/?requested=1";
    },
  },
  "withdraw-join-request": {
    call: (form) => {
      const requestId = id(form, "joinRequestId");
      return requestId
        ? { path: `/api/v1/me/join-requests/${requestId}/withdraw`, method: "POST" }
        : null;
    },
    done: (form) => back(form),
  },
  "decide-join-request": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const requestId = id(form, "joinRequestId");
      const decision = text(form, "decision");
      if (!clubId || !requestId || (decision !== "approve" && decision !== "reject")) return null;
      return {
        path: `/api/v1/clubs/${clubId}/join-requests/${requestId}/decision`,
        method: "POST",
        body: { decision, message: optional(text(form, "message")) },
      };
    },
    done: (form) => withParam(back(form), "decided", text(form, "decision")),
  },
  "accept-invitation": {
    call: (form) => {
      const token = text(form, "token");
      const code = text(form, "code");
      if (!token && !code) return null;
      return {
        path: "/api/v1/invitations/accept",
        method: "POST",
        body: token ? { token } : { code },
      };
    },
    done: (_form, result) => {
      const clubId = (result as { clubId?: string } | null)?.clubId;
      return clubId && isUuid(clubId) ? `/clubs/${clubId}?welcome=1` : "/";
    },
  },
  "revoke-invitation": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const invitationId = id(form, "invitationId");
      return clubId && invitationId
        ? { path: `/api/v1/clubs/${clubId}/invitations/${invitationId}/revoke`, method: "POST" }
        : null;
    },
    done: (form) => back(form),
  },
  "create-club": {
    call: (form) => {
      // Several addresses in one field; the page names those that are not
      // addresses, from the kept form (never in the URL).
      const list = parseEmailList(text(form, "administratorEmails"));
      const refused = (code: string) => ({ invalid: code, fields: { administratorEmails: code } });
      if (list.invalid.length > 0) return refused("emails_invalid");
      if (list.emails.length > CLUB_ADMINISTRATORS_MAX) return refused("emails_too_many");
      return {
        path: "/api/v1/clubs",
        method: "POST",
        body: {
          name: text(form, "name"),
          shortName: optional(text(form, "shortName")),
          slug: text(form, "slug"),
          country: text(form, "country"),
          joinPolicy: optional(text(form, "joinPolicy")),
          ...(list.emails.length > 0 ? { administratorEmails: list.emails } : {}),
          clubTypeId: id(form, "clubTypeId") ?? undefined,
        },
      };
    },
    done: (_form, result) => {
      const r = result as { outcome?: string; club?: { id: string } } | null;
      return r?.outcome === "created" && r.club && isUuid(r.club.id)
        ? `/clubs/${r.club.id}/setup?created=1`
        : "/?creationRequested=1";
    },
  },
  "appoint-manager": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const personId = id(form, "personId");
      return clubId && personId
        ? { path: `/api/v1/clubs/${clubId}/managers`, method: "POST", body: { personId } }
        : null;
    },
    done: (form) => back(form),
  },
  // Club-defined roles (P1.15 A2).
  "copy-template-role": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const scope = text(form, "scope");
      const key = text(form, "key");
      if (!clubId || (scope !== "club" && scope !== "group") || !/^[a-z0-9_]{2,40}$/.test(key)) {
        return null;
      }
      return {
        path: `/api/v1/clubs/${clubId}/roles/from-template`,
        method: "POST",
        body: { scope, key },
      };
    },
    done: (form) => withParam(back(form), "copied", "1"),
  },
  "create-role": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const scope = text(form, "scope");
      const names = roleNames(form);
      if (!clubId || (scope !== "club" && scope !== "group") || !names) return null;
      return {
        path: `/api/v1/clubs/${clubId}/roles`,
        method: "POST",
        body: { scope, names, permissions: permissionsOf(form) },
      };
    },
    done: (form, result) => {
      const roleId = (result as { id?: string } | null)?.id;
      return roleId ? `/clubs/${text(form, "clubId")}/roles/${roleId}?saved=1` : back(form);
    },
  },
  "update-role": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const roleId = id(form, "roleId");
      const version = Number(text(form, "version"));
      if (!clubId || !roleId || !Number.isInteger(version)) return null;
      const reset = text(form, "reset") === "1";
      const names = roleNames(form);
      return {
        path: `/api/v1/clubs/${clubId}/roles/${roleId}`,
        method: "PATCH",
        body: reset
          ? { version, resetToTemplate: true }
          : {
              version,
              names,
              permissions: permissionsOf(form),
            },
      };
    },
    done: (form) => `/clubs/${text(form, "clubId")}/roles/${text(form, "roleId")}?saved=1`,
  },
  // "Kräver registerutdrag" (P2.8): one tap sets the role's category (empty: none).
  "role-background-check": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const roleId = id(form, "roleId");
      const version = Number(text(form, "version"));
      const category = text(form, "category");
      const known = [
        "regular_contact_with_children",
        "alone_with_children",
        "overnight",
        "board",
      ] as const;
      if (!clubId || !roleId || !Number.isInteger(version)) return null;
      if (category !== "" && !(known as readonly string[]).includes(category)) return null;
      return {
        path: `/api/v1/clubs/${clubId}/roles/${roleId}`,
        method: "PATCH",
        body: {
          version,
          backgroundCheckCategory: category === "" ? null : (category as (typeof known)[number]),
        },
      };
    },
    done: (form) => `/clubs/${text(form, "clubId")}/roles/${text(form, "roleId")}?saved=1`,
  },
  "delete-role": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const roleId = id(form, "roleId");
      if (!clubId || !roleId) return null;
      const replacement = id(form, "replacementRoleId");
      return {
        path: `/api/v1/clubs/${clubId}/roles/${roleId}${replacement ? `?replacementRoleId=${replacement}` : ""}`,
        method: "DELETE",
      };
    },
    done: (form) => `/clubs/${text(form, "clubId")}/roles?deleted=1`,
  },
  "assign-club-role": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const personId = id(form, "personId");
      const roleId = id(form, "roleId");
      return clubId && personId && roleId
        ? {
            path: `/api/v1/clubs/${clubId}/role-assignments`,
            method: "POST",
            body: { personId, roleId },
          }
        : null;
    },
    done: (form) => withParam(back(form), "role", "assigned"),
  },
  "unassign-club-role": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const assignmentId = id(form, "assignmentId");
      return clubId && assignmentId
        ? { path: `/api/v1/clubs/${clubId}/role-assignments/${assignmentId}`, method: "DELETE" }
        : null;
    },
    done: (form) => withParam(back(form), "role", "ended"),
  },
  // At least two administrators (P1.15 A3).
  "start-suspension": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const personId = id(form, "personId");
      const reason = text(form, "reason");
      return clubId && personId && ["compromised", "left_task", "other"].includes(reason)
        ? {
            path: `/api/v1/clubs/${clubId}/administrators/${personId}/suspensions`,
            method: "POST",
            body: {
              reason,
              note: optional(text(form, "note")),
              demote: form.get("demote") === "on",
            },
          }
        : null;
    },
    done: (form) => withParam(back(form), "suspension", "requested"),
  },
  "confirm-suspension": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const suspensionId = id(form, "suspensionId");
      return clubId && suspensionId
        ? {
            path: `/api/v1/clubs/${clubId}/administrator-suspensions/${suspensionId}/confirm`,
            method: "POST",
            body: {},
          }
        : null;
    },
    done: (form) => withParam(back(form), "suspension", "confirmed"),
  },
  "cancel-suspension": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const suspensionId = id(form, "suspensionId");
      return clubId && suspensionId
        ? {
            path: `/api/v1/clubs/${clubId}/administrator-suspensions/${suspensionId}/cancel`,
            method: "POST",
            body: {},
          }
        : null;
    },
    done: (form) => withParam(back(form), "suspension", "cancelled"),
  },
  "remove-manager": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const personId = id(form, "personId");
      return clubId && personId
        ? { path: `/api/v1/clubs/${clubId}/managers/${personId}`, method: "DELETE" }
        : null;
    },
    done: (form) => back(form),
  },
  "propose-handover": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const toPersonId = id(form, "personId");
      return clubId && toPersonId
        ? {
            path: `/api/v1/clubs/${clubId}/manager-handovers`,
            method: "POST",
            body: { toPersonId },
          }
        : null;
    },
    done: (form) => back(form),
  },
  // Adding and importing members (P1.3b).
  "add-member": {
    call: (form) => {
      const clubId = id(form, "clubId");
      if (!clubId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/members`,
        method: "POST",
        body: addMemberFormInput(
          (name) => text(form, name),
          (name) => form.getAll(name).filter((v): v is string => typeof v === "string" && v !== ""),
        ),
      };
    },
    done: (form) => `/clubs/${text(form, "clubId")}/members?added=1`,
  },
  "update-import-mapping": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const importId = id(form, "importId");
      if (!clubId || !importId) return null;
      const columnMap: Record<string, string> = {};
      for (const [key, value] of form.entries()) {
        const column = /^column\.([0-9]{1,3})$/.exec(key);
        if (column && typeof value === "string" && value !== "") columnMap[column[1]!] = value;
      }
      return {
        path: `/api/v1/clubs/${clubId}/member-imports/${importId}/mapping`,
        method: "PUT",
        body: {
          columnMap,
          options: {
            membershipType: text(form, "membershipType") || "active",
            startDate: text(form, "startDate") || null,
            memberNumbers: text(form, "memberNumbers") === "keep" ? "keep" : "assign",
            sendInvitations: text(form, "sendInvitations") === "on",
            consentNote: text(form, "consentNote") || null,
          },
        },
      };
    },
    done: (form) => back(form),
  },
  "update-import-row": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const importId = id(form, "importId");
      const rowNumber = text(form, "rowNumber");
      const action = text(form, "rowAction");
      if (!clubId || !importId || !/^[0-9]{1,6}$/.test(rowNumber)) return null;
      if (!["skip", "unskip", "same_person", "different_person"].includes(action)) return null;
      return {
        path: `/api/v1/clubs/${clubId}/member-imports/${importId}/rows/${rowNumber}`,
        method: "PATCH",
        body: { action },
      };
    },
    done: (form) => back(form),
  },
  "confirm-import": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const importId = id(form, "importId");
      if (!clubId || !importId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/member-imports/${importId}/confirm`,
        method: "POST",
      };
    },
    done: (form) => back(form),
  },
  "cancel-import": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const importId = id(form, "importId");
      if (!clubId || !importId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/member-imports/${importId}/cancel`,
        method: "POST",
      };
    },
    done: (form) => `/clubs/${text(form, "clubId")}/members/import`,
  },
  // Member register (P1.2).
  "create-member-export": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const columns = form
        .getAll("column")
        .filter((c): c is MemberExportColumn =>
          (MEMBER_EXPORT_COLUMNS as readonly unknown[]).includes(c),
        );
      if (!clubId || columns.length === 0) return null;
      return {
        path: `/api/v1/clubs/${clubId}/member-exports`,
        method: "POST",
        body: {
          filter: exportFilter(form),
          columns,
          includeProtected: text(form, "includeProtected") === "on",
        },
      };
    },
    done: (form) => withParam(back(form), "requested", "1"),
  },
  "update-membership": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const personId = id(form, "personId");
      const change = text(form, "change");
      if (!clubId || !personId) return null;
      const path = `/api/v1/clubs/${clubId}/members/${personId}/membership`;
      if (change === "pause") return { path, method: "PATCH", body: { status: "paused" } };
      if (change === "resume") return { path, method: "PATCH", body: { status: "active" } };
      if (change === "end") {
        const endedOn = optional(text(form, "endedOn"));
        return { path, method: "PATCH", body: { status: "left", endedOn } };
      }
      const type = text(form, "membershipType");
      if (change === "type" && (MEMBERSHIP_TYPES as readonly string[]).includes(type)) {
        return { path, method: "PATCH", body: { membershipType: type } };
      }
      return null;
    },
    done: (form) => withParam(back(form), "updated", "1"),
  },
  "respond-handover": {
    call: (form) => {
      const handoverId = id(form, "handoverId");
      const response = text(form, "response");
      if (!handoverId || !["accept", "decline", "cancel"].includes(response)) return null;
      return { path: `/api/v1/manager-handovers/${handoverId}/${response}`, method: "POST" };
    },
    done: (form) => back(form),
  },
};
