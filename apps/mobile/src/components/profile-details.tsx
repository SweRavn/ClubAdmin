// SPDX-License-Identifier: AGPL-3.0-only
// The details an activity profile (P3.23) has about an activity, a group or
// a member: as fields in a form, and as text where they are filled in.
import { fieldValueText, profileChoiceName, profileFieldName } from "@laganda/i18n";
import {
  type FieldWithValue,
  type ProfileField,
  type ProfileFieldPatch,
  type ProfileFieldTarget,
  type ProfileFieldValues,
  typedFieldValue,
} from "@laganda/shared";
import { useFormatter, useTranslations } from "use-intl";

import { Choice, DateTimeField, TextField } from "./form.tsx";

/** What is typed or chosen, by the field's key; "" for nothing. */
export type DetailTexts = Record<string, string>;

export const detailTexts = (values: ProfileFieldValues): DetailTexts =>
  Object.fromEntries(Object.entries(values).map(([key, value]) => [key, String(value)]));

/** The typed details as a request, or the fields that are not valid; `clear`: empty ones are emptied. */
export function detailPatch(
  fields: readonly ProfileField[],
  on: ProfileFieldTarget,
  texts: DetailTexts,
  clear: boolean,
): { patch: ProfileFieldPatch } | { fields: Record<string, string> } {
  const patch: ProfileFieldPatch = {};
  const wrong: Record<string, string> = {};
  for (const field of fields.filter((f) => f.on === on)) {
    const value = typedFieldValue(field.type, texts[field.key] ?? "");
    if (value === undefined) wrong[detailName(field)] = "invalid_number";
    else if (value !== null || clear) patch[field.key] = value;
  }
  return Object.keys(wrong).length > 0 ? { fields: wrong } : { patch };
}

export const detailName = (field: Pick<ProfileField, "key">) => `detail-${field.key}`;

export const withValues = (
  fields: readonly ProfileField[],
  on: ProfileFieldTarget,
  values: ProfileFieldValues | undefined,
): FieldWithValue[] =>
  fields.filter((f) => f.on === on).map((field) => ({ field, value: values?.[field.key] ?? null }));

/** "Label: value" for each detail that is filled in. */
export function useDetailLines(): (
  details: readonly FieldWithValue[],
) => { key: string; label: string; text: string }[] {
  const t = useTranslations();
  const format = useFormatter();
  const date = (day: string) =>
    format.dateTime(new Date(`${day}T12:00:00Z`), { dateStyle: "medium", timeZone: "UTC" });
  return (details) =>
    details.flatMap(({ field, value }) =>
      value === null
        ? []
        : [
            {
              key: field.key,
              label: profileFieldName(t, field),
              text: fieldValueText(t, field, value, date),
            },
          ],
    );
}

/** One field per detail about this. */
export function DetailInputs({
  fields,
  on,
  texts,
  errors,
  onChange,
}: {
  fields: readonly ProfileField[];
  on: ProfileFieldTarget;
  texts: DetailTexts;
  errors: Record<string, string>;
  onChange: (field: ProfileField, text: string) => void;
}) {
  const t = useTranslations();
  return fields
    .filter((f) => f.on === on)
    .map((field) => {
      const common = {
        label: profileFieldName(t, field),
        name: detailName(field),
        value: texts[field.key] ?? "",
        onChange: (text: string) => onChange(field, text),
        error: errors[detailName(field)],
        hint: field.readers === "leaders" ? t("profiles.group.leadersOnly") : undefined,
      };
      if (field.type === "date") {
        return <DateTimeField key={field.key} mode="date" optional {...common} />;
      }
      if (field.type === "choice" || field.type === "yes_no") {
        const options =
          field.type === "choice"
            ? field.choices.map((c) => ({ value: c.key, label: profileChoiceName(t, c) }))
            : [
                { value: "true", label: t("common.yes") },
                { value: "false", label: t("common.no") },
              ];
        return (
          <Choice
            key={field.key}
            {...common}
            options={[{ value: "", label: t("profiles.group.notGiven") }, ...options]}
          />
        );
      }
      return (
        <TextField
          key={field.key}
          maxLength={200}
          keyboardType={field.type === "number" ? "decimal-pad" : "default"}
          {...common}
        />
      );
    });
}
