// SPDX-License-Identifier: AGPL-3.0-only
// Parts of the pages about activity profiles (P3.23, ADR 0073): a profile's
// facts, the form of a club's own, and the profile's details about an
// activity, a group or a member as fields and as text.
import {
  activityKindName,
  enumKey,
  fieldValueText,
  profileChoiceName,
  profileFieldName,
  profileKindName,
  profileName,
  profileWord,
} from "@laganda/i18n";
import {
  ACTIVITY_KINDS,
  ACTIVITY_TOOL_KEYS,
  type ActivityProfileContent,
  type ActivityProfileList,
  type FieldWithValue,
  GENERAL_PROFILE,
  type OwnProfileContent,
  PROFILE_FAMILIES,
  PROFILE_FIELD_READERS,
  PROFILE_FIELD_TARGETS,
  PROFILE_FIELD_TYPES,
  PROFILE_FIELDS_MAX,
  PROFILE_KINDS_MAX,
  PROFILE_WORDS,
  type ProfileField,
  type ProfileFieldTarget,
  type ProfileFieldValue,
  type ProfileFieldValues,
  type ProfileKind,
} from "@laganda/shared";
import { formatDateTime } from "@laganda/ui";
import { getLocale, getTranslations } from "next-intl/server";

import { ActionForm, inputClass } from "./action-form.tsx";
import { RowList } from "./row-list.tsx";
import { TapChoice } from "./tap-choice.tsx";

export type Translator = Awaited<ReturnType<typeof getTranslations<never>>>;

export const profileReferenceOf = (profile: { id: string | null; key: string | null }) =>
  profile.id ? `id:${profile.id}` : `key:${profile.key ?? ""}`;

/** The profile of the groups that neither choose nor inherit one. */
export function clubProfile(list: ActivityProfileList) {
  const chosen = list.defaultProfile;
  const reference = profileReferenceOf({
    id: chosen && "id" in chosen ? chosen.id : null,
    key: chosen && "key" in chosen ? chosen.key : GENERAL_PROFILE,
  });
  return {
    reference,
    profile: list.items.find((p) => profileReferenceOf(p) === reference) ?? null,
  };
}

/** What the club does, chosen with one tap (ADR 0055). */
export async function ClubProfileChoice({
  clubId,
  list,
  back,
  testId,
}: {
  clubId: string;
  list: ActivityProfileList;
  back?: string;
  testId: string;
}) {
  const t = await getTranslations();
  const { reference } = clubProfile(list);
  return (
    <ActionForm
      action="activity-profile-default"
      {...(back ? { back } : {})}
      className="flex flex-wrap gap-2"
    >
      <input type="hidden" name="clubId" value={clubId} />
      {list.items
        .filter((p) => !p.archived)
        .map((p) => {
          const value = profileReferenceOf(p);
          return (
            <TapChoice
              key={value}
              name="profile"
              value={value}
              chosen={value === reference}
              disabled={!list.canManage}
              testId={`${testId}-${p.key ?? p.id}`}
            >
              {profileName(t, { key: p.key, name: p.content.name })}
            </TapChoice>
          );
        })}
    </ActionForm>
  );
}

/** Its words, kinds and details in a few lines. */
export async function ProfileFacts({ content }: { content: ActivityProfileContent }) {
  const t = await getTranslations();
  const words = PROFILE_WORDS.map((w) => profileWord(t, content.words, w)?.many).filter(Boolean);
  const facts = [
    { label: t("profiles.admin.words"), text: words.join(", ") },
    {
      label: t("profiles.admin.kinds"),
      text: content.kinds.map((k) => profileKindName(t, k)).join(", "),
    },
    {
      label: t("profiles.admin.fields"),
      text: content.fields.map((f) => profileFieldName(t, f)).join(", "),
    },
  ].filter((f) => f.text);
  if (facts.length === 0) return null;
  return (
    <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-0.5 text-sm">
      {facts.map((f) => (
        <div key={f.label} className="contents">
          <dt className="text-muted">{f.label}</dt>
          <dd>{f.text}</dd>
        </div>
      ))}
    </dl>
  );
}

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

/** The choices of what an activity is: the usual kinds, then the profile's own. */
export function kindOptions(
  t: Translator,
  kinds: readonly ProfileKind[],
  /** The activity's own kind, which the profile may no longer have. */
  current?: { kind: string; kindLabel?: string | null; profileKind?: string | null },
): { value: string; label: string }[] {
  const known = kinds.some((k) => k.key === current?.profileKind);
  return [
    ...ACTIVITY_KINDS.filter((k) => k !== "other").map((k) => ({
      value: k,
      label: t(enumKey("activityKinds", k)),
    })),
    ...kinds.map((k) => ({ value: `profile.${k.key}`, label: profileKindName(t, k) })),
    ...(current?.profileKind && !known
      ? [{ value: `profile.${current.profileKind}`, label: activityKindName(t, current) }]
      : []),
    { value: "other", label: t(enumKey("activityKinds", "other")) },
  ];
}

/** One input per detail of the profile about this. */
export async function DetailFields({
  fields,
  on,
  values,
}: {
  fields: readonly ProfileField[];
  on: ProfileFieldTarget;
  values: ProfileFieldValues;
}) {
  const t = await getTranslations();
  const mine = fields.filter((f) => f.on === on);
  if (mine.length === 0) return null;
  const input = (field: ProfileField, value: ProfileFieldValue | undefined) => {
    const name = `field.${field.key}`;
    const options =
      field.type === "choice"
        ? field.choices.map((c) => ({ value: c.key, label: profileChoiceName(t, c) }))
        : field.type === "yes_no"
          ? [
              { value: "true", label: t("common.yes") },
              { value: "false", label: t("common.no") },
            ]
          : null;
    if (options) {
      return (
        <select
          name={name}
          className={inputClass}
          defaultValue={value === undefined ? "" : String(value)}
        >
          <option value="">{t("profiles.group.notGiven")}</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    }
    return (
      <input
        name={name}
        type={field.type === "date" ? "date" : "text"}
        {...(field.type === "number" ? { inputMode: "decimal" as const } : {})}
        maxLength={200}
        className={inputClass}
        defaultValue={value === undefined ? "" : String(value)}
      />
    );
  };
  return (
    <div className="grid gap-3 sm:grid-cols-2" data-testid="profile-details">
      {mine.map((field) => (
        <label key={field.key} className="block space-y-1">
          <span className="text-sm">{profileFieldName(t, field)}</span>
          <input type="hidden" name={`fieldType.${field.key}`} value={field.type} />
          {input(field, values[field.key])}
          {field.readers === "leaders" ? (
            <span className="text-xs text-muted">{t("profiles.group.leadersOnly")}</span>
          ) : null}
        </label>
      ))}
    </div>
  );
}

/** Details that are filled in, as rows of a description list. */
export async function DetailRows({ details }: { details: readonly FieldWithValue[] }) {
  const [t, locale] = await Promise.all([getTranslations(), getLocale()]);
  return details
    .filter((d) => d.value !== null)
    .map(({ field, value }) => (
      <div key={field.key} className="contents" data-testid="profile-detail">
        <dt className="text-muted">{profileFieldName(t, field)}</dt>
        <dd>{value === null ? null : detailText(t, locale, field, value)}</dd>
      </div>
    ));
}

export const detailText = (
  t: Translator,
  locale: string,
  field: ProfileField,
  value: ProfileFieldValue,
) =>
  fieldValueText(t, field, value, (date) =>
    formatDateTime(`${date}T12:00:00Z`, { locale, timeZone: "UTC", dateStyle: "medium" }),
  );

/** The fields with what is filled in, for the lists above. */
export const withValues = (
  fields: readonly ProfileField[],
  on: ProfileFieldTarget,
  values: ProfileFieldValues | undefined,
): FieldWithValue[] =>
  fields.filter((f) => f.on === on).map((field) => ({ field, value: values?.[field.key] ?? null }));
