// SPDX-License-Identifier: AGPL-3.0-only
// The fields of an activity profile (P3.23, ADR 0073) and their values:
// extra details about a group, an activity or a member, of a closed list of
// types. Apart from the profiles, since activities and groups have values.

import { z } from "../zod.ts";

export const PROFILE_FIELDS_MAX = 12;

const key = z.string().regex(/^[a-z][a-z0-9_]{1,39}$/);
const text = (max: number) => z.string().trim().min(1).max(max);

export const PROFILE_FIELD_TARGETS = ["group", "activity", "member"] as const;
export type ProfileFieldTarget = (typeof PROFILE_FIELD_TARGETS)[number];
export const PROFILE_FIELD_TYPES = ["text", "number", "choice", "date", "yes_no"] as const;
export type ProfileFieldType = (typeof PROFILE_FIELD_TYPES)[number];
/** `group`: whoever reads the group, the activity or the roster. */
export const PROFILE_FIELD_READERS = ["group", "leaders"] as const;

export const ProfileFieldSchema = z
  .object({
    key,
    name: text(60),
    on: z.enum(PROFILE_FIELD_TARGETS),
    type: z.enum(PROFILE_FIELD_TYPES),
    choices: z
      .array(z.object({ key, name: text(60) }).strict())
      .max(20)
      .default([]),
    readers: z.enum(PROFILE_FIELD_READERS).default("group"),
  })
  .strict()
  .refine((f) => (f.type === "choice" ? f.choices.length >= 2 : f.choices.length === 0), {
    path: ["choices"],
    message: "a choice has at least two choices, other types have none",
  })
  // Free text about a person ends as health data or worse (ADR 0073 decision 3).
  .refine((f) => f.on !== "member" || f.type !== "text", {
    path: ["type"],
    message: "no free text about a person",
  })
  .refine((f) => new Set(f.choices.map((c) => c.key)).size === f.choices.length, {
    path: ["choices"],
    message: "a choice once",
  })
  .openapi("ProfileField");
export type ProfileField = z.infer<typeof ProfileFieldSchema>;

// --- Field values -------------------------------------------------------------------

export const ProfileFieldValueSchema = z.union([z.string().max(200), z.number(), z.boolean()]);
export type ProfileFieldValue = z.infer<typeof ProfileFieldValueSchema>;
/** What a form sends: null empties the field, a field left out stays. */
export const ProfileFieldPatchSchema = z
  .record(key, ProfileFieldValueSchema.nullable())
  .refine((v) => Object.keys(v).length <= PROFILE_FIELDS_MAX, "too many fields")
  .openapi("ProfileFieldPatch");
export type ProfileFieldPatch = z.infer<typeof ProfileFieldPatchSchema>;
export type ProfileFieldValues = Record<string, ProfileFieldValue>;

function fits(field: ProfileField, value: ProfileFieldValue): boolean {
  switch (field.type) {
    case "text":
      return typeof value === "string" && value.trim().length > 0;
    case "number":
      return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 1e9;
    case "choice":
      return field.choices.some((c) => c.key === value);
    case "date":
      return z.iso.date().safeParse(value).success;
    case "yes_no":
      return typeof value === "boolean";
  }
}

/**
 * The stored values with a form's changes; null when a value does not fit its
 * field or the profile has no such field there. Values of fields that the
 * profile no longer has are kept, so that changing profile and back loses
 * nothing.
 */
export function mergeFieldValues(
  fields: readonly ProfileField[],
  on: ProfileFieldTarget,
  stored: ProfileFieldValues,
  patch: ProfileFieldPatch,
): ProfileFieldValues | null {
  const next = { ...stored };
  for (const [name, value] of Object.entries(patch)) {
    const field = fields.find((f) => f.key === name && f.on === on);
    if (!field) return null;
    if (value === null) delete next[name];
    else if (fits(field, value)) next[name] = typeof value === "string" ? value.trim() : value;
    else return null;
  }
  return next;
}

/** The fields a reader may see, each with its value (null: not filled in). */
export function readableFields(
  fields: readonly ProfileField[],
  on: ProfileFieldTarget,
  stored: ProfileFieldValues,
  leads: boolean,
): { field: ProfileField; value: ProfileFieldValue | null }[] {
  return fields
    .filter((f) => f.on === on && (leads || f.readers === "group"))
    .map((field) => {
      const value = stored[field.key];
      return { field, value: value !== undefined && fits(field, value) ? value : null };
    });
}

/**
 * What someone typed or chose in a field, as its value: null when it is empty,
 * undefined when it is not a number.
 */
export function typedFieldValue(type: string, typed: string): ProfileFieldValue | null | undefined {
  const text = typed.trim();
  if (text === "") return null;
  if (type === "yes_no") return text === "true";
  if (type !== "number") return text.slice(0, 200);
  const number = Number(text.replace(",", ".").replaceAll(/\s/g, ""));
  return Number.isFinite(number) ? number : undefined;
}

/** Only those filled in, by key. */
export const fieldValues = (
  fields: readonly { field: ProfileField; value: ProfileFieldValue | null }[],
): ProfileFieldValues =>
  Object.fromEntries(fields.flatMap((f) => (f.value === null ? [] : [[f.field.key, f.value]])));

export const FieldValuesSchema = z.record(z.string(), ProfileFieldValueSchema);

/** An activity's own details, with their definitions, for whoever may read them. */
export const FieldWithValueSchema = z
  .object({ field: ProfileFieldSchema, value: ProfileFieldValueSchema.nullable() })
  .openapi("FieldWithValue");
export type FieldWithValue = z.infer<typeof FieldWithValueSchema>;

/** The answers of one part of a group (P3.23), beside the activity's counts. */
export const PartCountsSchema = z
  .object({
    id: z.uuid(),
    name: z.string(),
    attending: z.number().int(),
    notAttending: z.number().int(),
    notAnswered: z.number().int(),
    roster: z.number().int(),
  })
  .openapi("PartCounts");
export type PartCounts = z.infer<typeof PartCountsSchema>;
