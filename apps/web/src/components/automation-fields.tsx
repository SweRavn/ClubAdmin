// SPDX-License-Identifier: AGPL-3.0-only
// The installer's fields of an applet (P3.18): each parameter of its
// manifest as a field of its kind (texts per language with the variables
// menu, a switch, the club's group, role or documents, days, a weekday, a
// day of the month, a time). `paramKeys` tells the form action each
// field's kind; the API checks the values against the manifest.
import { enumKey } from "@laganda/i18n";
import {
  type AppletManifest,
  AUTOMATION_LIMITS,
  AUTOMATION_LOCALES,
  AUTOMATION_OFFSET_DAYS,
  automationArgument,
  type AutomationParameter,
  type AutomationParameterValues,
  automationTrigger,
} from "@laganda/shared";
import { getLocale } from "next-intl/server";

import {
  getClubFolders,
  getClubGroups,
  getClubRoles,
  getFolder,
  getWatchesIfAllowed,
} from "../server/data.ts";
import { inputClass } from "./action-form.tsx";
import { localized, runtimeTranslations } from "./automations.tsx";
import type { Tr } from "./history-list.tsx";
import { roleName } from "./roles.ts";
import { TemplateField, type TemplateFieldTexts } from "./template-field.tsx";

type Translate = Tr;

/** The variables menu's texts for a trigger, with example values (no real person). */
export async function templateTexts(
  trigger: string,
  clubName: string,
): Promise<TemplateFieldTexts> {
  const t = await runtimeTranslations();
  const variables = automationTrigger(trigger)?.variables ?? [];
  return {
    insert: t("automations.editor.insertVariable"),
    preview: t("automations.editor.preview"),
    languages: Object.fromEntries(
      AUTOMATION_LOCALES.map((l) => [l, t(enumKey("automations.languages", l))]),
    ),
    variables: variables.map((v) => ({
      name: automationArgument(v),
      label: t(enumKey("automations.variables", automationArgument(v))),
      example:
        v === "club.name" ? clubName : t(enumKey("automations.examples", automationArgument(v))),
    })),
  };
}

/** Texts per language of a value: a stored object, or one text for every language. */
function textValues(value: unknown, fallback: unknown): Record<string, string> {
  const v = value ?? fallback;
  if (typeof v === "string") return Object.fromEntries(AUTOMATION_LOCALES.map((l) => [l, v]));
  if (v && typeof v === "object") {
    return Object.fromEntries(
      Object.entries(v).filter((e): e is [string, string] => typeof e[1] === "string"),
    );
  }
  return {};
}

export async function ParameterFields({
  clubId,
  clubName,
  manifest,
  values,
  group = false,
}: {
  clubId: string;
  clubName: string;
  manifest: AppletManifest;
  values: AutomationParameterValues;
  /**
   * For one group (P3.10): its group settings are the group itself, and
   * what only a club can choose (a role, its documents) is not asked for.
   */
  group?: boolean;
}) {
  const [t, locale] = await Promise.all([runtimeTranslations(), getLocale()]);
  const parameters = group
    ? manifest.parameters.filter(
        (p) => !["group", "role", "documents", "watch_source"].includes(p.kind),
      )
    : manifest.parameters;
  const kinds = new Set(parameters.map((p) => p.kind));
  const [groups, roles, documents, watches] = await Promise.all([
    kinds.has("group") ? getClubGroups(clubId) : Promise.resolve([]),
    kinds.has("role") ? getClubRoles(clubId).then((r) => r.items) : Promise.resolve([]),
    kinds.has("documents") ? clubDocuments(clubId) : Promise.resolve([]),
    kinds.has("watch_source") ? getWatchesIfAllowed(clubId) : Promise.resolve([]),
  ]);
  const texts = await templateTexts(manifest.trigger.key, clubName);
  if (parameters.length === 0) {
    return <p className="text-sm text-muted">{t("automations.noParameters")}</p>;
  }
  return (
    <div className="space-y-4">
      <input
        type="hidden"
        name="paramKeys"
        value={parameters.map((p) => `${p.key}:${p.kind}`).join(",")}
      />
      {parameters.map((p) => (
        <Field
          key={p.key}
          t={t}
          locale={locale}
          parameter={p}
          value={values[p.key]}
          groups={groups.map((g) => ({ id: g.id, name: g.name }))}
          roles={roles.map((r) => ({ id: r.id, name: roleName(t, locale, r) }))}
          documents={documents}
          sources={watches.map((w) => ({
            id: w.source.id,
            name: localized(w.source.name, locale),
          }))}
          texts={texts}
        />
      ))}
    </div>
  );
}

/** The documents of the club's own folders (not the groups'), by folder. */
async function clubDocuments(clubId: string): Promise<{ id: string; name: string }[]> {
  const folders = await getClubFolders(clubId);
  const contents = await Promise.all(
    folders.items.slice(0, 20).map((f) => getFolder(clubId, f.id, null)),
  );
  return contents.flatMap((c) =>
    c.documents.map((d) => ({ id: d.id, name: `${c.folder.name} / ${d.name}` })),
  );
}

function Field({
  t,
  locale,
  parameter: p,
  value,
  groups,
  roles,
  documents,
  sources,
  texts,
}: {
  t: Translate;
  locale: string;
  parameter: AutomationParameter;
  value: unknown;
  groups: { id: string; name: string }[];
  roles: { id: string; name: string }[];
  documents: { id: string; name: string }[];
  /** The sources the club follows (P3.19). */
  sources: { id: string; name: string }[];
  texts: TemplateFieldTexts;
}) {
  const name = `param.${p.key}`;
  const label = localized(p.label, locale);
  const help = p.help ? localized(p.help, locale) : null;
  const current = value ?? p.default;
  const select = (options: { id: string; name: string }[]) => (
    <select
      name={name}
      defaultValue={typeof current === "string" ? current : ""}
      className={inputClass}
    >
      {p.optional ? <option value="">{t("automations.none")}</option> : null}
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.name}
        </option>
      ))}
    </select>
  );
  let field: React.ReactNode;
  switch (p.kind) {
    case "text":
    case "markdown":
      return (
        <fieldset className="space-y-1" data-testid={`param-${p.key}`}>
          <legend className="text-sm font-medium">{label}</legend>
          {help ? <p className="text-sm text-muted">{help}</p> : null}
          <TemplateField
            name={name}
            values={textValues(value, p.default)}
            multiline={p.kind === "markdown"}
            maxLength={AUTOMATION_LIMITS.body}
            texts={texts}
            testId={`param-${p.key}-text`}
          />
        </fieldset>
      );
    case "boolean":
      return (
        <label className="flex items-center gap-2 text-sm" data-testid={`param-${p.key}`}>
          <input type="checkbox" name={name} defaultChecked={current === true} />
          {label}
          {help ? <span className="text-muted">{help}</span> : null}
        </label>
      );
    case "group":
      field = select(groups);
      break;
    case "role":
      field = select(roles);
      break;
    case "watch_source":
      field =
        sources.length === 0 && !p.optional ? (
          <p className="text-sm text-muted">{t("automations.noWatches")}</p>
        ) : (
          select(sources)
        );
      break;
    case "documents": {
      const chosen = new Set(Array.isArray(current) ? (current as string[]) : []);
      field =
        documents.length === 0 ? (
          <p className="text-sm text-muted">{t("automations.noDocuments")}</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {documents.map((d) => (
              <li key={d.id}>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    name={name}
                    value={d.id}
                    defaultChecked={chosen.has(d.id)}
                  />
                  {d.name}
                </label>
              </li>
            ))}
          </ul>
        );
      break;
    }
    case "offset":
      field = (
        <select
          name={name}
          defaultValue={typeof current === "number" ? current : AUTOMATION_OFFSET_DAYS[1]}
          className={inputClass}
        >
          {AUTOMATION_OFFSET_DAYS.map((d) => (
            <option key={d} value={d}>
              {t("automations.days", { count: d })}
            </option>
          ))}
        </select>
      );
      break;
    case "weekday": {
      const format = new Intl.DateTimeFormat(locale, { weekday: "long", timeZone: "UTC" });
      field = (
        <select
          name={name}
          defaultValue={typeof current === "number" ? current : 1}
          className={inputClass}
        >
          {[1, 2, 3, 4, 5, 6, 7].map((d) => (
            // 2024-01-01 was a Monday.
            <option key={d} value={d}>
              {format.format(new Date(Date.UTC(2024, 0, d)))}
            </option>
          ))}
        </select>
      );
      break;
    }
    case "day_of_month":
      field = (
        <select
          name={name}
          defaultValue={typeof current === "number" ? current : 1}
          className={inputClass}
        >
          {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
            <option key={d} value={d}>
              {d}
            </option>
          ))}
        </select>
      );
      break;
    case "time":
      field = (
        <input
          type="time"
          name={name}
          defaultValue={typeof current === "string" ? current : "09:00"}
          className={inputClass}
        />
      );
      break;
  }
  return (
    <label className="block space-y-1" data-testid={`param-${p.key}`}>
      <span className="block text-sm font-medium">{label}</span>
      {help ? <span className="block text-sm text-muted">{help}</span> : null}
      {field}
    </label>
  );
}
