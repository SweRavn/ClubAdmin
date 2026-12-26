// SPDX-License-Identifier: AGPL-3.0-only
// A collection's groups (P3.20, ADR 0069 decision 3): picked by hand or by
// a rule over the groups' own fields (kind, sport, gender category, birth
// years, level), evaluated when read, so a new group that matches is in at
// once. Everyone who reads the collection sees which groups it gives; its
// managers change it: the form (a GET form, works without JavaScript)
// shows a preview of the groups the picks or rule would give (nothing is
// stored), and saving it is one more tap.
import { enumKey, profileName } from "@laganda/i18n";
import { GENDER_CATEGORIES, sportKeyOf } from "@laganda/shared";
import { RoleBadge } from "@laganda/ui";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ActionForm,
  buttonClass,
  inputClass,
  secondaryButtonClass,
} from "../../../../../components/action-form.tsx";
import { FormError, Notice } from "../../../../../components/form-error.tsx";
import { PageHeading } from "../../../../../components/page-heading.tsx";
import { collectionInputOf, RULE_KINDS } from "../../../../../server/collection-form.ts";
import {
  getActivityProfiles,
  getClubGroups,
  getCollection,
  getCollectionPreview,
  getGroup,
} from "../../../../../server/data.ts";

type Props = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export async function generateMetadata() {
  return { title: (await getTranslations())("sections.collectionGroups") };
}

const many = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? [v] : []);

export default async function CollectionPage({ params, searchParams }: Props) {
  const [{ groupId }, query] = await Promise.all([params, searchParams]);
  const [t, group] = await Promise.all([getTranslations(), getGroup(groupId)]);
  if (group.kind !== "collection") notFound();
  const [current, groups, profiles] = await Promise.all([
    getCollection(group.id),
    group.canManage ? getClubGroups(group.clubId) : null,
    group.canManage ? getActivityProfiles(group.clubId, false) : null,
  ]);
  const previewing = group.canManage && many(query.preview)[0] === "1";
  const input = previewing ? collectionInputOf((name) => many(query[name])) : null;
  const preview = input ? await getCollectionPreview(group.id, input) : null;

  // The form's values: what was just previewed, else what is saved.
  const rule = previewing ? null : current.rule;
  const value = (name: string, saved: string | number | undefined) =>
    previewing ? (many(query[name])[0] ?? "") : saved === undefined ? "" : String(saved);
  const mode = previewing
    ? many(query.mode)[0] === "picks"
      ? "picks"
      : "rule"
    : current.groupIds
      ? "picks"
      : "rule";
  const kinds = previewing ? many(query.kinds) : (rule?.kinds ?? []);
  const picked = new Set(previewing ? many(query.pick) : (current.groupIds ?? []));
  const pickable = (groups ?? []).filter((g) => !g.archived && g.kind !== "collection");
  const shown = preview?.ok ? preview.value : current;
  // The sports of the club's profiles; a rule with another one keeps it.
  const sports = (profiles?.items ?? []).flatMap((p) =>
    p.content.sport
      ? [p.key ? profileName(t, { key: p.key, name: p.content.sport }) : p.content.sport]
      : [],
  );
  const wanted = previewing ? (many(query.sport)[0] ?? "") : (rule?.sport ?? "");
  const same = (a: string, b: string) =>
    (sportKeyOf(a) ?? a.trim().toLowerCase()) === (sportKeyOf(b) ?? b.trim().toLowerCase());
  const sport = wanted && (sports.find((s) => same(s, wanted)) ?? wanted);

  return (
    <div className="space-y-6" data-testid="collection-page">
      <div className="space-y-2">
        <p className="text-sm text-muted">
          <a href={`/groups/${group.id}`} className="underline">
            {group.name}
          </a>
        </p>
        <PageHeading helpTopic="groups.sections">
          {t("sections.collectionHeading", { group: group.name })}
        </PageHeading>
        <p className="text-sm text-muted">{t("sections.collectionHint")}</p>
        {query.saved ? <Notice>{t("groupForm.saved")}</Notice> : null}
        {query.updated ? <Notice>{t("sections.collectionSaved")}</Notice> : null}
        <FormError
          code={
            (typeof query.error === "string" ? query.error : undefined) ??
            (preview && !preview.ok ? preview.code : undefined) ??
            (previewing && !input ? "invalid_input" : undefined)
          }
        />
      </div>

      <section aria-labelledby="collection-groups" className="space-y-2">
        <h2 id="collection-groups" className="text-lg font-semibold">
          {preview?.ok ? t("sections.previewTitle") : t("sections.collectionGroups")}
        </h2>
        {!preview?.ok && current.rule ? (
          <p className="text-sm" data-testid="collection-rule">
            {t("sections.byRule")}
          </p>
        ) : null}
        {shown.groups.length === 0 ? (
          <p className="text-muted" data-testid="collection-empty">
            {t("sections.collectionEmpty")}
          </p>
        ) : (
          <ul
            className="space-y-1"
            data-testid={preview?.ok ? "collection-preview" : "collection-current"}
          >
            {shown.groups.map((g) => (
              <li key={g.id} className="flex flex-wrap items-center gap-2">
                <a
                  href={`/groups/${g.id}`}
                  className="text-accent underline-offset-2 hover:underline"
                >
                  {g.name}
                </a>
                <RoleBadge label={t(enumKey("kinds", g.kind))} />
              </li>
            ))}
          </ul>
        )}
        {preview?.ok && input ? (
          <ActionForm action="put-collection" testId="collection-save-form">
            <input type="hidden" name="groupId" value={group.id} />
            {"groupIds" in input ? (
              <>
                <input type="hidden" name="mode" value="picks" />
                {input.groupIds.map((id) => (
                  <input key={id} type="hidden" name="pick" value={id} />
                ))}
              </>
            ) : (
              <>
                <input type="hidden" name="mode" value="rule" />
                {(input.rule.kinds ?? []).map((k) => (
                  <input key={k} type="hidden" name="kinds" value={k} />
                ))}
                {(
                  ["sport", "genderCategory", "birthYearFrom", "birthYearTo", "level"] as const
                ).map((name) =>
                  input.rule[name] === undefined ? null : (
                    <input key={name} type="hidden" name={name} value={String(input.rule[name])} />
                  ),
                )}
              </>
            )}
            <button type="submit" className={buttonClass} data-testid="collection-save">
              {t("sections.collectionSave")}
            </button>
          </ActionForm>
        ) : null}
      </section>

      {group.canManage ? (
        <form
          method="get"
          action={`/groups/${group.id}/collection`}
          className="space-y-4"
          data-testid="collection-form"
        >
          <input type="hidden" name="preview" value="1" />
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t("sections.collectionMode")}</legend>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="mode"
                value="rule"
                defaultChecked={mode === "rule"}
                data-testid="collection-mode-rule"
              />
              {t("sections.modeRule")}
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="radio"
                name="mode"
                value="picks"
                defaultChecked={mode === "picks"}
                data-testid="collection-mode-picks"
              />
              {t("sections.modePicks")}
            </label>
          </fieldset>

          <fieldset
            className="space-y-3 rounded-md border border-border p-3"
            data-testid="rule-builder"
          >
            <legend className="px-1 text-sm font-medium">{t("sections.ruleTitle")}</legend>
            <p className="text-sm text-muted">{t("sections.ruleHint")}</p>
            <div className="flex flex-wrap gap-3">
              {RULE_KINDS.map((k) => (
                <label key={k} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="kinds"
                    value={k}
                    defaultChecked={kinds.includes(k)}
                    data-testid={`rule-kind-${k}`}
                  />
                  {t(enumKey("kinds", k))}
                </label>
              ))}
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-sm">{t("group.sport")}</span>
                <select
                  name="sport"
                  defaultValue={sport}
                  className={inputClass}
                  data-testid="rule-sport"
                >
                  <option value="">{t("groupForm.notSet")}</option>
                  {[...new Set([...sports, ...(sport ? [sport] : [])])].map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-sm">{t("groupForm.genderCategory")}</span>
                <select
                  name="genderCategory"
                  defaultValue={value("genderCategory", rule?.genderCategory)}
                  className={inputClass}
                  data-testid="rule-genderCategory"
                >
                  <option value="">{t("groupForm.notSet")}</option>
                  {GENDER_CATEGORIES.map((g) => (
                    <option key={g} value={g}>
                      {t(enumKey("groupForm.genderCategories", g))}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block space-y-1">
                <span className="text-sm">{t("sections.ruleBornFrom")}</span>
                <input
                  name="birthYearFrom"
                  type="number"
                  min={1900}
                  max={2200}
                  defaultValue={value("birthYearFrom", rule?.birthYearFrom)}
                  className={inputClass}
                  data-testid="rule-birthYearFrom"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-sm">{t("sections.ruleBornTo")}</span>
                <input
                  name="birthYearTo"
                  type="number"
                  min={1900}
                  max={2200}
                  defaultValue={value("birthYearTo", rule?.birthYearTo)}
                  className={inputClass}
                  data-testid="rule-birthYearTo"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-sm">{t("groupForm.level")}</span>
                <input
                  name="level"
                  maxLength={50}
                  defaultValue={value("level", rule?.level)}
                  className={inputClass}
                  data-testid="rule-level"
                />
              </label>
            </div>
          </fieldset>

          <fieldset
            className="space-y-2 rounded-md border border-border p-3"
            data-testid="collection-picks"
          >
            <legend className="px-1 text-sm font-medium">{t("sections.picksTitle")}</legend>
            {pickable.length === 0 ? (
              <p className="text-sm text-muted">{t("groups.empty")}</p>
            ) : (
              <div className="grid gap-1 sm:grid-cols-2">
                {pickable.map((g) => (
                  <label key={g.id} className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      name="pick"
                      value={g.id}
                      defaultChecked={picked.has(g.id)}
                      data-testid="collection-pick"
                      data-group-name={g.name}
                    />
                    {g.name}
                  </label>
                ))}
              </div>
            )}
          </fieldset>
          <button
            type="submit"
            className={secondaryButtonClass}
            data-testid="collection-preview-button"
          >
            {t("sections.previewButton")}
          </button>
        </form>
      ) : null}
    </div>
  );
}
