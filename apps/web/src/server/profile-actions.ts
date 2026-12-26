// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of the activity profiles (P3.23, ADR 0073): a club's own
// profiles, which one a club and a group have, the tools' switches, a
// group's parts and the details about its members. The API checks the values.

import {
  ACTIVITY_KINDS,
  ACTIVITY_TOOL_KEYS,
  GROUP_PARTS_MAX,
  isUuid,
  type OwnProfileContent,
  OwnProfileContentSchema,
  PROFILE_FAMILIES,
  PROFILE_FIELD_READERS,
  PROFILE_FIELD_TARGETS,
  PROFILE_FIELD_TYPES,
  PROFILE_FIELDS_MAX,
  PROFILE_KINDS_MAX,
  type ProfileField,
  type ProfileFieldPatch,
  type ProfileReference,
  typedFieldValue,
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
const ids = (form: FormData, name: string): string[] =>
  form.getAll(name).filter((v): v is string => typeof v === "string" && isUuid(v));
const oneOf = <T extends string>(values: readonly T[], value: string): T | undefined =>
  values.find((v) => v === value);
const flagged = (path: string, flag: string) => `${path}${path.includes("?") ? "&" : "?"}${flag}`;
const saved = (form: FormData, fallback: string) =>
  flagged(safeReturnTo(text(form, "back"), fallback), "saved=1");
const list = (form: FormData) => `/clubs/${text(form, "clubId")}/activity-profiles`;

/** "key:football" or "id:<uuid>", as the pages write a profile in a link and a form. */
export function profileReference(value: string): ProfileReference | null {
  if (value.startsWith("id:") && isUuid(value.slice(3))) return { id: value.slice(3) };
  if (/^key:[a-z][a-z0-9_]{1,39}$/.test(value)) return { key: value.slice(4) };
  return null;
}

/** A key of a club's own: nothing in it says what it is about. */
const ownKey = () => `own_${uuidv7().replaceAll("-", "").slice(12)}`;
const keyOf = (form: FormData, name: string) => {
  const key = text(form, name);
  return /^own_[a-z0-9_]{1,36}$/.test(key) ? key : ownKey();
};

/**
 * The choices as typed, one per line. A line with a name from before keeps
 * its key; so does a line that was changed where it stood, so that what was
 * filled in still counts.
 */
export function choicesOf(
  typed: string,
  before: readonly { key: string; name: string }[],
): { key: string; name: string }[] {
  const names = [
    ...new Set(
      typed
        .split("\n")
        .map((line) => line.trim().slice(0, 60))
        .filter(Boolean),
    ),
  ].slice(0, 20);
  return names.map((name, i) => {
    const same = before.find((c) => c.name === name);
    const renamed = before[i];
    const key =
      same?.key ?? (renamed && !names.includes(renamed.name) ? renamed.key : null) ?? ownKey();
    return { key, name };
  });
}

function choicesBefore(form: FormData, name: string): { key: string; name: string }[] {
  try {
    const value: unknown = JSON.parse(text(form, name) || "[]");
    if (!Array.isArray(value)) return [];
    return value.filter(
      (c: unknown): c is { key: string; name: string } =>
        typeof (c as { key?: unknown } | null)?.key === "string" &&
        typeof (c as { name?: unknown }).name === "string",
    );
  } catch {
    return [];
  }
}

/** A profile as typed: rows `k<n>.…` (kinds) and `f<n>.…` (details); empty rows are left out. */
export function profileOf(
  form: FormData,
): { content: OwnProfileContent } | { fields: Record<string, string> } {
  const wrong: Record<string, string> = {};
  const name = text(form, "name").slice(0, 60);
  if (!name) wrong.name = "required";
  const word = (which: string) => {
    const one = text(form, `${which}.one`).slice(0, 30);
    const many = text(form, `${which}.many`).slice(0, 30);
    return one || many ? { key: null, one: one || many, many: many || one } : null;
  };
  const kinds: OwnProfileContent["kinds"] = [];
  for (let i = 0; i < PROFILE_KINDS_MAX; i++) {
    const kind = text(form, `k${i}.name`).slice(0, 60);
    if (!kind) continue;
    kinds.push({
      key: keyOf(form, `k${i}.key`),
      name: kind,
      base: oneOf(ACTIVITY_KINDS, text(form, `k${i}.base`)) ?? "other",
    });
  }
  const fields: ProfileField[] = [];
  for (let i = 0; i < PROFILE_FIELDS_MAX; i++) {
    const field = text(form, `f${i}.name`).slice(0, 60);
    if (!field) continue;
    const on = oneOf(PROFILE_FIELD_TARGETS, text(form, `f${i}.on`)) ?? "activity";
    const type = oneOf(PROFILE_FIELD_TYPES, text(form, `f${i}.type`)) ?? "text";
    if (on === "member" && type === "text") wrong[`f${i}.type`] = "profile_member_text";
    const choices =
      type === "choice"
        ? choicesOf(text(form, `f${i}.choices`), choicesBefore(form, `f${i}.before`))
        : [];
    if (type === "choice" && choices.length < 2) wrong[`f${i}.choices`] = "profile_two_choices";
    fields.push({
      key: keyOf(form, `f${i}.key`),
      name: field,
      on,
      type,
      choices,
      readers: oneOf(PROFILE_FIELD_READERS, text(form, `f${i}.readers`)) ?? "group",
    });
  }
  if (Object.keys(wrong).length > 0) return { fields: wrong };
  return {
    content: {
      family: oneOf(PROFILE_FAMILIES, text(form, "family")) ?? "general",
      name,
      sport: form.has("isSport") ? name.slice(0, 50) : null,
      words: { member: word("member"), leader: word("leader"), part: word("part") },
      kinds,
      fields,
      tools: ACTIVITY_TOOL_KEYS.filter((tool) => form.getAll("tool").includes(tool)),
    },
  };
}

/** "Another sport" with the sport's name; null when it is not the page's. */
function ownSport(content: string, name: string): OwnProfileContent | null {
  try {
    const base = JSON.parse(content) as Record<string, unknown>;
    const parsed = OwnProfileContentSchema.safeParse({ ...base, name, sport: name });
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * Details as typed in `field.<key>`, with their types in `fieldType.<key>`;
 * null when a number is not one. Empty ones empty the field, or are left out
 * where nothing is filled in yet.
 */
export function detailsOf(form: FormData, clear: boolean): ProfileFieldPatch | null {
  const patch: ProfileFieldPatch = {};
  for (const name of new Set(form.keys())) {
    if (!name.startsWith("fieldType.")) continue;
    const key = name.slice("fieldType.".length);
    const type = text(form, name);
    const value = typedFieldValue(type, text(form, `field.${key}`));
    if (value === undefined) return null;
    if (value !== null || clear) patch[key] = value;
  }
  return patch;
}

export const PROFILE_ACTIONS: Record<string, FormAction> = {
  // Leads back to the list, where the new profile is (ADR 0055).
  "activity-profile-save": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const profileId = id(form, "profileId");
      const typed = profileOf(form);
      if (!clubId) return null;
      if ("fields" in typed) return { invalid: "invalid_input", fields: typed.fields };
      const path = `/api/v1/clubs/${clubId}/activity-profiles`;
      return {
        path: profileId ? `${path}/${profileId}` : path,
        method: profileId ? "PATCH" : "POST",
        body: { content: typed.content },
      };
    },
    done: (form) => flagged(list(form), "saved=1"),
  },
  "activity-profile-archive": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const profileId = id(form, "profileId");
      if (!clubId || !profileId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/activity-profiles/${profileId}`,
        method: "PATCH",
        body: { archived: text(form, "archived") === "true" },
      };
    },
    done: (form) => saved(form, list(form)),
  },
  "activity-profile-default": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const profile = profileReference(text(form, "profile"));
      if (!clubId || !profile) return null;
      return {
        path: `/api/v1/clubs/${clubId}/activity-profiles/default`,
        method: "PUT",
        body: { profile },
      };
    },
    done: (form) => saved(form, list(form)),
  },
  "activity-profile-tool": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const profile = profileReference(text(form, "profile"));
      const tool = oneOf(ACTIVITY_TOOL_KEYS, text(form, "tool"));
      const enabled = text(form, "enabled");
      if (!clubId || !profile || !tool || (enabled !== "true" && enabled !== "false")) return null;
      return {
        path: `/api/v1/clubs/${clubId}/tools/${tool}`,
        method: "PUT",
        body: { profile, enabled: enabled === "true" },
      };
    },
    done: (form) => saved(form, list(form)),
  },
  /** `inherit`: as the group above it, or the club. */
  "group-profile": {
    call: (form) => {
      const groupId = id(form, "groupId");
      const value = text(form, "profile");
      const profile = value === "inherit" ? null : profileReference(value);
      if (!groupId || (value !== "inherit" && !profile)) return null;
      return { path: `/api/v1/groups/${groupId}/profile`, method: "PUT", body: { profile } };
    },
    done: (form) => saved(form, `/groups/${text(form, "groupId")}/profile`),
  },
  // A sport that is not in the list (judo, orienteering): a profile of the
  // club's own with its name, chosen for the group at once.
  "group-own-sport": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const groupId = id(form, "groupId");
      const name = text(form, "name").slice(0, 50);
      const content = ownSport(text(form, "content"), name);
      if (!clubId || !groupId || !content) return null;
      return [
        {
          path: `/api/v1/clubs/${clubId}/activity-profiles`,
          method: "POST",
          body: { content },
        },
        {
          path: `/api/v1/groups/${groupId}/profile`,
          method: "PUT",
          bodyFrom: (answer) => ({ profile: { id: (answer as { id: string }).id } }),
        },
      ];
    },
    done: (form) => saved(form, `/groups/${text(form, "groupId")}/profile`),
  },
  // The whole division as it stands in the form, with one part added,
  // removed or moved up when that button was used.
  "group-parts": {
    call: (form) => {
      const groupId = id(form, "groupId");
      if (!groupId) return null;
      const remove = text(form, "remove");
      const up = text(form, "up");
      const kept = form
        .getAll("part")
        .filter((p): p is string => typeof p === "string" && isUuid(p))
        .slice(0, GROUP_PARTS_MAX)
        .filter((p) => p !== remove);
      const at = kept.indexOf(up);
      if (at > 0) kept.splice(at - 1, 2, up, kept[at - 1] ?? up);
      const members = [...new Set(form.keys())]
        .filter((name) => name.startsWith("member."))
        .map((name) => ({ membershipId: name.slice("member.".length), part: text(form, name) }))
        .filter((m) => isUuid(m.membershipId));
      const added = text(form, "newPart").slice(0, 60);
      const parts = kept.map((part) => ({
        id: part,
        name: text(form, `name.${part}`).slice(0, 60),
        membershipIds: members.filter((m) => m.part === part).map((m) => m.membershipId),
      }));
      const wrong: Record<string, string> = {};
      const names = new Set<string>();
      for (const { field, name } of [
        ...parts.map((p) => ({ field: `name.${p.id}`, name: p.name })),
        ...(added ? [{ field: "newPart", name: added }] : []),
      ]) {
        if (!name) wrong[field] = "required";
        else if (names.has(name.toLowerCase())) wrong[field] = "name_used_twice";
        names.add(name.toLowerCase());
      }
      if (Object.keys(wrong).length > 0) return { invalid: "invalid_input", fields: wrong };
      return {
        path: `/api/v1/groups/${groupId}/parts`,
        method: "PUT",
        body: {
          parts: [...parts, ...(added ? [{ name: added, membershipIds: [] }] : [])],
          withoutPart: members.filter((m) => !kept.includes(m.part)).map((m) => m.membershipId),
        },
      };
    },
    done: (form) => saved(form, `/groups/${text(form, "groupId")}/parts`),
  },
  // --- Repertoire (part B) ---
  work: {
    call: (form) => {
      const groupId = id(form, "groupId");
      const workId = id(form, "workId");
      if (!groupId) return null;
      const title = text(form, "title");
      const minutes = text(form, "minutes");
      const wrong: Record<string, string> = {};
      if (!title) wrong.title = "required";
      if (minutes && !(/^\d{1,3}$/.test(minutes) && Number(minutes) >= 1 && Number(minutes) <= 600))
        wrong.minutes = "invalid";
      if (Object.keys(wrong).length > 0) return { invalid: "invalid_input", fields: wrong };
      const body = {
        title,
        composer: text(form, "composer") || null,
        arranger: text(form, "arranger") || null,
        minutes: minutes ? Number(minutes) : null,
        notes: text(form, "notes") || null,
        // Only a form that shows the sheet music says which there is.
        ...(form.has("documents") ? { documentIds: ids(form, "documentId") } : {}),
      };
      const path = `/api/v1/groups/${groupId}/works`;
      return workId
        ? { path: `${path}/${workId}`, method: "PATCH", body }
        : { path, method: "POST", body };
    },
    // A new work opens, so that its sheet music can be added.
    done: (form, result) => {
      const works = `/groups/${text(form, "groupId")}/works`;
      const made = (result as { id?: unknown } | null)?.id;
      return id(form, "workId") || typeof made !== "string"
        ? saved(form, works)
        : `${works}/${made}?saved=1`;
    },
  },
  "work-archive": {
    call: (form) => {
      const groupId = id(form, "groupId");
      const workId = id(form, "workId");
      return groupId && workId
        ? { path: `/api/v1/groups/${groupId}/works/${workId}`, method: "DELETE" }
        : null;
    },
    done: (form) => `/groups/${text(form, "groupId")}/works?saved=1`,
  },
  // --- Badges (part C) ---
  badge: {
    call: (form) => {
      const clubId = id(form, "clubId");
      const badgeId = id(form, "badgeId");
      if (!clubId) return null;
      const name = text(form, "name");
      if (!name) return { invalid: "invalid_input", fields: { name: "required" } };
      const body = { name, description: text(form, "description") || null };
      const path = `/api/v1/clubs/${clubId}/badges`;
      return badgeId
        ? { path: `${path}/${badgeId}`, method: "PATCH", body }
        : { path, method: "POST", body };
    },
    done: (form) => saved(form, `/clubs/${text(form, "clubId")}/badges`),
  },
  "badge-archive": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const badgeId = id(form, "badgeId");
      if (!clubId || !badgeId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/badges/${badgeId}`,
        method: "PATCH",
        body: { archived: text(form, "archived") === "true" },
      };
    },
    done: (form) => saved(form, `/clubs/${text(form, "clubId")}/badges`),
  },
  "badge-give": {
    call: (form) => {
      const groupId = id(form, "groupId");
      if (!groupId) return null;
      const badgeId = id(form, "badgeId");
      const personIds = ids(form, "personId");
      const awardedOn = text(form, "awardedOn");
      const wrong: Record<string, string> = {};
      if (!badgeId) wrong.badgeId = "required";
      if (!/^\d{4}-\d{2}-\d{2}$/.test(awardedOn)) wrong.awardedOn = "required";
      if (personIds.length === 0) wrong.personId = "required";
      if (Object.keys(wrong).length > 0) return { invalid: "invalid_input", fields: wrong };
      return {
        path: `/api/v1/groups/${groupId}/badge-awards`,
        method: "POST",
        body: { badgeId, personIds, awardedOn },
      };
    },
    done: (form) => `/groups/${text(form, "groupId")}/badges?saved=given`,
  },
  "badge-take-back": {
    call: (form) => {
      const groupId = id(form, "groupId");
      const awardId = id(form, "awardId");
      return groupId && awardId
        ? { path: `/api/v1/groups/${groupId}/badge-awards/${awardId}`, method: "DELETE" }
        : null;
    },
    done: (form) => `/groups/${text(form, "groupId")}/badges?saved=takenBack`,
  },
  // The order as it stands, with one work added, taken out or moved by the
  // button that was used. Rows are told apart by their place: the same work
  // may come twice.
  "activity-works": {
    call: (form) => {
      const activityId = id(form, "activityId");
      if (!activityId) return null;
      const works = ids(form, "work");
      const rows = works.map((workId, i) => ({
        workId,
        note: text(form, `note.${i}`).slice(0, 200) || null,
      }));
      const place = (name: string) => {
        const value = text(form, name);
        return /^\d{1,2}$/.test(value) && Number(value) < rows.length ? Number(value) : null;
      };
      const move = (from: number, to: number) => {
        const [row] = rows.splice(from, 1);
        if (row) rows.splice(to, 0, row);
      };
      const [up, down, remove, dragged, dropped] = [
        place("up"),
        place("down"),
        place("remove"),
        place("dragged"),
        place("dropped"),
      ];
      if (up) move(up, up - 1);
      else if (down !== null) move(down, down + 1);
      else if (remove !== null) rows.splice(remove, 1);
      else if (dragged !== null && dropped !== null) move(dragged, dropped);
      const added = id(form, "add");
      if (added) rows.push({ workId: added, note: null });
      return {
        path: `/api/v1/activities/${activityId}/works`,
        method: "PUT",
        body: { items: rows },
      };
    },
    done: (form) => saved(form, `/activities/${text(form, "activityId")}`),
  },
  "member-details": {
    call: (form) => {
      const groupId = id(form, "groupId");
      const membershipId = id(form, "membershipId");
      const fields = detailsOf(form, true);
      if (!groupId || !membershipId || !fields) return null;
      return {
        path: `/api/v1/groups/${groupId}/memberships/${membershipId}/fields`,
        method: "PUT",
        body: { fields },
      };
    },
    done: (form) => saved(form, `/groups/${text(form, "groupId")}/member-details`),
  },
};
