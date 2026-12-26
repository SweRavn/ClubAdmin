// SPDX-License-Identifier: AGPL-3.0-only
// The form of a club's own activity profile (P3.23, ADR 0073). In a file of
// its own: its rows are a client component, which every page that imports
// the file would load.
import { enumKey } from "@laganda/i18n";
import {
  ACTIVITY_KINDS,
  ACTIVITY_TOOL_KEYS,
  type OwnProfileContent,
  PROFILE_FAMILIES,
  PROFILE_FIELD_READERS,
  PROFILE_FIELD_TARGETS,
  PROFILE_FIELD_TYPES,
  PROFILE_FIELDS_MAX,
  PROFILE_KINDS_MAX,
  PROFILE_WORDS,
} from "@laganda/shared";
import { getTranslations } from "next-intl/server";

import { inputClass } from "./action-form.tsx";
import { RowList } from "./row-list.tsx";

/** The fields of a club's own profile; the texts are in the club's language. */
export async function OwnProfileFields({ content }: { content: OwnProfileContent }) {
  const t = await getTranslations();
  const texts = (add: string) => ({ add, remove: t("profiles.admin.remove") });
  const label = (text: string, field: React.ReactNode) => (
    <label className="block space-y-1">
      <span className="text-sm">{text}</span>
      {field}
    </label>
  );
  const select = (
    name: string,
    text: string,
    value: string,
    options: readonly { value: string; label: string }[],
  ) =>
    label(
      text,
      <select name={name} className={inputClass} defaultValue={value}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>,
    );
  const kindRow = (i: number) => {
    const kind = content.kinds[i];
    return (
      <div key={i} className="grid gap-3 sm:grid-cols-2">
        <input type="hidden" name={`k${i}.key`} value={kind?.key ?? ""} />
        {label(
          t("profiles.admin.kindName"),
          <input
            name={`k${i}.name`}
            maxLength={60}
            defaultValue={kind?.name ?? ""}
            className={inputClass}
          />,
        )}
        {select(
          `k${i}.base`,
          t("profiles.admin.kindBase"),
          kind?.base ?? "other",
          ACTIVITY_KINDS.map((k) => ({ value: k, label: t(enumKey("profiles.bases", k)) })),
        )}
      </div>
    );
  };
  const fieldRow = (i: number) => {
    const field = content.fields[i];
    return (
      <div
        key={i}
        className="group/field grid gap-3 rounded-lg border border-border p-3 sm:grid-cols-2"
      >
        <input type="hidden" name={`f${i}.key`} value={field?.key ?? ""} />
        <input type="hidden" name={`f${i}.before`} value={JSON.stringify(field?.choices ?? [])} />
        {label(
          t("profiles.admin.fieldName"),
          <input
            name={`f${i}.name`}
            maxLength={60}
            defaultValue={field?.name ?? ""}
            className={inputClass}
          />,
        )}
        {select(
          `f${i}.on`,
          t("profiles.admin.fieldOn"),
          field?.on ?? "activity",
          PROFILE_FIELD_TARGETS.map((x) => ({
            value: x,
            label: t(enumKey("profiles.fieldTargets", x)),
          })),
        )}
        {select(
          `f${i}.type`,
          t("profiles.admin.fieldType"),
          field?.type ?? "text",
          PROFILE_FIELD_TYPES.map((x) => ({
            value: x,
            label: t(enumKey("profiles.fieldTypes", x)),
          })),
        )}
        {select(
          `f${i}.readers`,
          t("profiles.admin.fieldReaders"),
          field?.readers ?? "group",
          PROFILE_FIELD_READERS.map((x) => ({
            value: x,
            label: t(enumKey("profiles.fieldReaders", x)),
          })),
        )}
        <p className="hidden text-sm text-muted group-has-[option[value=member]:checked]/field:block sm:col-span-2">
          {t("profiles.admin.memberNoText")}
        </p>
        <div className="hidden group-has-[option[value=choice]:checked]/field:block sm:col-span-2">
          {label(
            t("profiles.admin.fieldChoices"),
            <textarea
              name={`f${i}.choices`}
              rows={4}
              defaultValue={(field?.choices ?? []).map((c) => c.name).join("\n")}
              className={inputClass}
            />,
          )}
        </div>
      </div>
    );
  };
  const rows = (count: number, row: (i: number) => React.ReactNode) =>
    Array.from({ length: count }, (_, i) => row(i));
  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-2">
        {label(
          t("profiles.admin.name"),
          <input
            name="name"
            required
            maxLength={60}
            defaultValue={content.name}
            className={inputClass}
            data-testid="profile-name"
          />,
        )}
        {select(
          "family",
          t("profiles.admin.family"),
          content.family,
          PROFILE_FAMILIES.map((f) => ({ value: f, label: t(enumKey("profiles.families", f)) })),
        )}
        <label className="flex items-center gap-2 text-sm sm:col-span-2">
          <input type="checkbox" name="isSport" defaultChecked={content.sport !== null} />
          {t("profiles.admin.isSport")}
        </label>
      </div>

      <fieldset className="space-y-2">
        <legend className="font-semibold">{t("profiles.admin.words")}</legend>
        <p className="text-sm text-muted">{t("profiles.admin.wordsHint")}</p>
        {PROFILE_WORDS.map((w) => (
          <fieldset key={w} className="grid gap-3 sm:grid-cols-[10rem_1fr_1fr] sm:items-end">
            <legend className="float-left text-sm sm:pb-2">{t(`profiles.admin.${w}`)}</legend>
            {(["one", "many"] as const).map((n) => (
              <div key={n}>
                {label(
                  t(`profiles.admin.${n}`),
                  <input
                    name={`${w}.${n}`}
                    maxLength={30}
                    defaultValue={content.words[w]?.[n] ?? ""}
                    className={inputClass}
                  />,
                )}
              </div>
            ))}
          </fieldset>
        ))}
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="font-semibold">{t("profiles.admin.kinds")}</legend>
        <p className="text-sm text-muted">{t("profiles.admin.kindsHint")}</p>
        <RowList
          rows={rows(PROFILE_KINDS_MAX, kindRow)}
          initial={content.kinds.length + 1}
          countName="krows"
          texts={texts(t("profiles.admin.addKind"))}
          fallback={null}
          testId="profile-kinds"
        />
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="font-semibold">{t("profiles.admin.fields")}</legend>
        <p className="text-sm text-muted">{t("profiles.admin.fieldsHint")}</p>
        <RowList
          rows={rows(PROFILE_FIELDS_MAX, fieldRow)}
          initial={content.fields.length + 1}
          countName="frows"
          texts={texts(t("profiles.admin.addField"))}
          fallback={null}
          testId="profile-fields"
        />
      </fieldset>

      <fieldset className="space-y-2">
        <legend className="font-semibold">{t("profiles.admin.tools")}</legend>
        {ACTIVITY_TOOL_KEYS.map((tool) => (
          <label key={tool} className="flex items-start gap-2 text-sm">
            <input
              type="checkbox"
              name="tool"
              value={tool}
              defaultChecked={content.tools.includes(tool)}
              className="mt-1"
            />
            <span>
              {t(enumKey("profiles.toolNames", tool))}
              <span className="block text-muted">{t(enumKey("profiles.toolIntros", tool))}</span>
            </span>
          </label>
        ))}
      </fieldset>
    </div>
  );
}
