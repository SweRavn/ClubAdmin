// SPDX-License-Identifier: AGPL-3.0-only
// The automation editor (P3.18): three steps, När (the trigger from the
// catalogue, grouped by category, with the filters it offers), Om
// (conditions on the person) and Gör (actions chosen from the list, put in
// order), each text written per language with the trigger's variables
// inserted from a menu and the text as it reads beside it. A group or role
// can be left to whoever installs it (a parameter). Works without
// JavaScript: a fixed number of rows, an empty row is not used. The API
// checks the manifest (variables, a name only in bodies, the permissions).
import { enumKey } from "@clubadmin/i18n";
import {
  type AppletManifest,
  AUTOMATION_ACTIONS,
  AUTOMATION_CONDITIONS,
  AUTOMATION_LIMITS,
  AUTOMATION_LOCALES,
  AUTOMATION_TRIGGER_CATEGORIES,
  AUTOMATION_TRIGGERS,
  type AutomationStep,
} from "@clubadmin/shared";
import { getLocale, getTranslations } from "next-intl/server";

import { EDITOR_CONDITIONS, EDITOR_STEPS } from "../server/automation-actions.ts";
import { getClubGroups, getClubRoles, getWatchesIfAllowed } from "../server/data.ts";
import { ActionForm, buttonClass, inputClass } from "./action-form.tsx";
import { templateTexts } from "./automation-fields.tsx";
import { localized, triggerName } from "./automations.tsx";
import { roleName } from "./roles.ts";
import { TemplateField } from "./template-field.tsx";

type Ref = unknown;
/** A value's form text: an ID, "param" (chosen when installing) or "trigger". */
const refText = (value: Ref): string => {
  if (typeof value === "string") return value;
  if (value && typeof value === "object" && "param" in value) return "param";
  return "";
};
const texts = (value: unknown): Record<string, string> =>
  value && typeof value === "object" && !("param" in value)
    ? Object.fromEntries(
        Object.entries(value).filter((e): e is [string, string] => typeof e[1] === "string"),
      )
    : {};
const num = (value: unknown) => (typeof value === "number" ? String(value) : "");

/** A step's target as the form's one select: "subject", "club", "role:<id>", "owners:<id>", "group:<id>". */
function targetOf(step: AutomationStep): string {
  switch (step.action) {
    case "message":
      return "subject";
    case "notify":
      return "role" in step.to
        ? `role:${refText(step.to.role)}`
        : `owners:${refText(step.to.groupOwners)}`;
    case "task":
      return `role:${refText(step.to.role)}`;
    case "announcement":
      return step.audience === "club" ? "club" : `group:${refText(step.audience.group)}`;
    case "chat_post":
      return `group:${refText(step.group)}`;
    case "wait":
      return "";
  }
}

export async function AppletEditor({
  clubId,
  clubName,
  appletId,
  manifest,
  defaultKey,
}: {
  clubId: string;
  clubName: string;
  /** A new version of this applet (its key is kept). */
  appletId?: string;
  /** What the form starts from (the latest version). */
  manifest?: AppletManifest;
  defaultKey: string;
}) {
  const [t, locale, groups, roles, watches] = await Promise.all([
    getTranslations(),
    getLocale(),
    getClubGroups(clubId),
    getClubRoles(clubId),
    getWatchesIfAllowed(clubId),
  ]);
  const triggerKey = manifest?.trigger.key ?? "member.joined";
  const variables = await templateTexts(triggerKey, clubName);
  // Every trigger's variables in the menu would mislead: the menu shows the chosen trigger's
  // (saving checks them); after changing the trigger, save and the menu follows.
  const groupOptions = groups.map((g) => ({ id: g.id, name: g.name }));
  const roleOptions = roles.items
    .filter((r) => r.scope === "club")
    .map((r) => ({ id: r.id, name: roleName(t, locale, r) }));
  const trigger = manifest?.trigger;
  const version = manifest
    ? manifest.version.replace(
        /^(\d+)\.(\d+)\.\d+$/,
        (_, a: string, b: string) => `${a}.${Number(b) + 1}.0`,
      )
    : "1.0.0";
  // Labels of parameters made when a group or role is left to the installer.
  const paramLabels = await Promise.all(
    AUTOMATION_LOCALES.map(async (l) => {
      const tl = await getTranslations({ locale: l });
      return [
        l,
        tl("automations.editor.paramGroup"),
        tl("automations.editor.paramRole"),
        tl("automations.editor.paramSource"),
      ] as const;
    }),
  );
  const groupSelect = (name: string, value: string, opts: { trigger?: boolean; any?: boolean }) => (
    <select name={name} defaultValue={value} className={inputClass}>
      {opts.any ? <option value="">{t("automations.editor.anyGroup")}</option> : null}
      {opts.trigger ? <option value="trigger">{t("automations.view.triggerGroup")}</option> : null}
      <option value="param">{t("automations.view.chosenOnInstall")}</option>
      {groupOptions.map((g) => (
        <option key={g.id} value={g.id}>
          {g.name}
        </option>
      ))}
    </select>
  );
  const roleSelect = (name: string, value: string, any?: boolean) => (
    <select name={name} defaultValue={value} className={inputClass}>
      {any ? <option value="">{t("automations.editor.anyRole")}</option> : null}
      <option value="param">{t("automations.view.chosenOnInstall")}</option>
      {roleOptions.map((r) => (
        <option key={r.id} value={r.id}>
          {r.name}
        </option>
      ))}
    </select>
  );
  const steps = manifest?.steps ?? [];
  const conditions = manifest?.conditions ?? [];

  return (
    <ActionForm action="save-applet" className="space-y-8" testId="applet-editor" guard>
      <input type="hidden" name="clubId" value={clubId} />
      {appletId ? <input type="hidden" name="appletId" value={appletId} /> : null}
      {paramLabels.map(([l, group, role, source]) => (
        <span key={l} hidden>
          <input type="hidden" name={`label.group.${l}`} value={group} />
          <input type="hidden" name={`label.role.${l}`} value={role} />
          <input type="hidden" name={`label.source.${l}`} value={source} />
        </span>
      ))}

      <fieldset className="space-y-3">
        <legend className="text-lg font-semibold">{t("automations.editor.about")}</legend>
        <TemplateField
          name="name"
          values={texts(manifest?.name)}
          multiline={false}
          maxLength={AUTOMATION_LIMITS.name}
          texts={{ ...variables, variables: [], insert: "" }}
          testId="applet-name"
        />
        <p className="text-sm font-medium">{t("automations.editor.description")}</p>
        <TemplateField
          name="description"
          values={texts(manifest?.description)}
          multiline
          maxLength={AUTOMATION_LIMITS.description}
          texts={{ ...variables, variables: [], insert: "" }}
          testId="applet-description"
        />
        <div className="flex flex-wrap gap-3">
          <label className="space-y-1">
            <span className="block text-sm font-medium">{t("automations.editor.key")}</span>
            <input
              name="key"
              defaultValue={manifest?.key ?? defaultKey}
              readOnly={Boolean(appletId)}
              pattern="[a-z0-9]+(\.[a-z0-9\-]+){1,4}"
              className={inputClass}
              data-testid="applet-key"
            />
          </label>
          <label className="space-y-1">
            <span className="block text-sm font-medium">{t("automations.editor.version")}</span>
            <input
              name="version"
              defaultValue={version}
              pattern="\d{1,4}\.\d{1,4}\.\d{1,4}"
              className={inputClass}
            />
          </label>
        </div>
      </fieldset>

      {/* När */}
      <fieldset className="space-y-3 rounded-lg border border-border p-4" data-testid="editor-when">
        <legend className="px-1 text-lg font-semibold">{t("automations.editor.when")}</legend>
        <p className="text-sm text-muted">{t("automations.editor.whenHelp")}</p>
        <label className="block space-y-1">
          <span className="block text-sm font-medium">{t("automations.editor.trigger")}</span>
          <select
            name="trigger"
            defaultValue={triggerKey}
            className={inputClass}
            data-testid="editor-trigger"
          >
            {AUTOMATION_TRIGGER_CATEGORIES.map((c) => (
              <optgroup key={c} label={t(enumKey("automations.categories", c))}>
                {AUTOMATION_TRIGGERS.filter((tr) => tr.category === c).map((tr) => (
                  <option key={tr.key} value={tr.key}>
                    {triggerName(t, tr.key)}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <details className="space-y-2" open={Boolean(trigger && Object.keys(trigger).length > 1)}>
          <summary className="cursor-pointer text-sm text-accent underline">
            {t("automations.editor.filters")}
          </summary>
          <p className="text-sm text-muted">{t("automations.editor.filtersHelp")}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="block text-sm">{t("automations.editor.filterGroup")}</span>
              {groupSelect("filter.group", refText(trigger?.group), { any: true })}
            </label>
            <label className="space-y-1">
              <span className="block text-sm">{t("automations.editor.filterRole")}</span>
              {roleSelect("filter.role", refText(trigger?.role), true)}
            </label>
            <label className="space-y-1">
              <span className="block text-sm">{t("automations.editor.ageMin")}</span>
              <input
                name="filter.ageMin"
                type="number"
                min={0}
                max={120}
                defaultValue={num(trigger?.ageMin)}
                className={inputClass}
              />
            </label>
            <label className="space-y-1">
              <span className="block text-sm">{t("automations.editor.ageMax")}</span>
              <input
                name="filter.ageMax"
                type="number"
                min={0}
                max={120}
                defaultValue={num(trigger?.ageMax)}
                className={inputClass}
              />
            </label>
            <label className="space-y-1">
              <span className="block text-sm">{t("automations.editor.offsetDays")}</span>
              <input
                name="filter.offsetDays"
                type="number"
                min={0}
                max={365}
                defaultValue={num(trigger?.offsetDays)}
                className={inputClass}
              />
            </label>
            <label className="space-y-1">
              <span className="block text-sm">{t("automations.editor.weekday")}</span>
              <input
                name="filter.weekday"
                type="number"
                min={1}
                max={7}
                defaultValue={num(trigger?.weekday)}
                className={inputClass}
              />
            </label>
            <label className="space-y-1">
              <span className="block text-sm">{t("automations.editor.dayOfMonth")}</span>
              <input
                name="filter.dayOfMonth"
                type="number"
                min={1}
                max={28}
                defaultValue={num(trigger?.dayOfMonth)}
                className={inputClass}
              />
            </label>
            {/* News from a watched source (P3.19): which source, and a word it mentions. */}
            <label className="space-y-1">
              <span className="block text-sm">{t("automations.editor.filterSource")}</span>
              <select
                name="filter.source"
                defaultValue={refText(trigger?.source)}
                className={inputClass}
                data-testid="editor-filter-source"
              >
                <option value="">{t("automations.editor.anySource")}</option>
                <option value="param">{t("automations.view.chosenOnInstall")}</option>
                {watches.map((w) => (
                  <option key={w.source.id} value={w.source.id}>
                    {localized(w.source.name, locale)}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="block text-sm">{t("automations.editor.filterKeyword")}</span>
              <input
                name="filter.keyword"
                maxLength={40}
                defaultValue={typeof trigger?.keyword === "string" ? trigger.keyword : ""}
                className={inputClass}
                data-testid="editor-filter-keyword"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-sm">{t("automations.editor.time")}</span>
              <input
                name="filter.time"
                type="time"
                defaultValue={typeof trigger?.time === "string" ? trigger.time : ""}
                className={inputClass}
              />
            </label>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              name="filter.includeBulk"
              defaultChecked={trigger?.includeBulk === true}
            />
            {t("automations.editor.includeBulk")}
          </label>
        </details>
      </fieldset>

      {/* Om */}
      <fieldset className="space-y-3 rounded-lg border border-border p-4" data-testid="editor-if">
        <legend className="px-1 text-lg font-semibold">{t("automations.editor.if")}</legend>
        <p className="text-sm text-muted">{t("automations.editor.ifHelp")}</p>
        {Array.from({ length: EDITOR_CONDITIONS }, (_, i) => {
          const c = conditions[i];
          return (
            <div key={i} className="grid gap-2 sm:grid-cols-4" data-testid="editor-condition">
              <select
                name={`cond.${i}.kind`}
                defaultValue={c?.kind ?? ""}
                className={inputClass}
                aria-label={t("automations.editor.condition")}
              >
                <option value="">{t("automations.editor.noCondition")}</option>
                {AUTOMATION_CONDITIONS.map((k) => (
                  <option key={k} value={k}>
                    {t(enumKey("automations.conditions", k))}
                  </option>
                ))}
              </select>
              {groupSelect(`cond.${i}.group`, c && "group" in c ? refText(c.group) : "", {
                any: true,
              })}
              {roleSelect(`cond.${i}.role`, c && "role" in c ? refText(c.role) : "", true)}
              <span className="flex gap-2">
                <input
                  name={`cond.${i}.min`}
                  type="number"
                  min={0}
                  max={120}
                  placeholder={t("automations.editor.ageMin")}
                  defaultValue={c?.kind === "age" ? num(c.min) : ""}
                  className={inputClass}
                />
                <input
                  name={`cond.${i}.max`}
                  type="number"
                  min={0}
                  max={120}
                  placeholder={t("automations.editor.ageMax")}
                  defaultValue={c?.kind === "age" ? num(c.max) : ""}
                  className={inputClass}
                />
              </span>
            </div>
          );
        })}
      </fieldset>

      {/* Gör */}
      <fieldset className="space-y-4 rounded-lg border border-border p-4" data-testid="editor-do">
        <legend className="px-1 text-lg font-semibold">{t("automations.editor.do")}</legend>
        <p className="text-sm text-muted">{t("automations.editor.doHelp")}</p>
        {Array.from({ length: EDITOR_STEPS }, (_, i) => {
          const s = steps[i];
          const title = s && "title" in s ? texts(s.title) : {};
          const body =
            s && "body" in s ? texts(s.body) : s && "description" in s ? texts(s.description) : {};
          return (
            <div
              key={i}
              className="space-y-3 rounded-md border border-border p-3"
              data-testid="editor-step"
            >
              <div className="flex flex-wrap items-end gap-2">
                <label className="space-y-1">
                  <span className="block text-sm font-medium">{t("automations.editor.order")}</span>
                  <select
                    name={`step.${i}.order`}
                    defaultValue={String(i + 1)}
                    className={inputClass}
                  >
                    {Array.from({ length: EDITOR_STEPS }, (_, n) => (
                      <option key={n} value={n + 1}>
                        {n + 1}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="min-w-48 flex-1 space-y-1">
                  <span className="block text-sm font-medium">
                    {t("automations.editor.action")}
                  </span>
                  <select
                    name={`step.${i}.action`}
                    defaultValue={s?.action ?? ""}
                    className={inputClass}
                    data-testid="editor-step-action"
                  >
                    <option value="">{t("automations.editor.noStep")}</option>
                    {AUTOMATION_ACTIONS.map((a) => (
                      <option key={a} value={a}>
                        {t(enumKey("automations.actions", a))}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="min-w-48 flex-1 space-y-1">
                  <span className="block text-sm font-medium">
                    {t("automations.editor.target")}
                  </span>
                  <select
                    name={`step.${i}.target`}
                    defaultValue={s ? targetOf(s) : "subject"}
                    className={inputClass}
                  >
                    <option value="subject">{t("automations.view.toSubject")}</option>
                    <option value="club">{t("automations.view.toClub")}</option>
                    <option value="group:trigger">
                      {t("automations.editor.targetTriggerGroup")}
                    </option>
                    <option value="owners:trigger">
                      {t("automations.editor.targetTriggerOwners")}
                    </option>
                    <option value="role:param">{t("automations.editor.targetRoleParam")}</option>
                    <option value="group:param">{t("automations.editor.targetGroupParam")}</option>
                    <optgroup label={t("automations.editor.roles")}>
                      {roleOptions.map((r) => (
                        <option key={r.id} value={`role:${r.id}`}>
                          {r.name}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label={t("automations.editor.groups")}>
                      {groupOptions.map((g) => (
                        <option key={g.id} value={`group:${g.id}`}>
                          {g.name}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </label>
              </div>
              <p className="text-sm font-medium">{t("automations.editor.title")}</p>
              <TemplateField
                name={`step.${i}.title`}
                values={title}
                multiline={false}
                maxLength={AUTOMATION_LIMITS.title}
                texts={{
                  ...variables,
                  variables: variables.variables.filter((v) => v.name !== "person_givenName"),
                }}
                testId={`step-${i}-title`}
              />
              <p className="text-sm font-medium">{t("automations.editor.body")}</p>
              <TemplateField
                name={`step.${i}.body`}
                values={body}
                multiline
                maxLength={AUTOMATION_LIMITS.body}
                texts={variables}
                testId={`step-${i}-body`}
              />
              <details className="text-sm">
                <summary className="cursor-pointer text-accent underline">
                  {t("automations.editor.more")}
                </summary>
                <div className="mt-2 grid gap-2 sm:grid-cols-3">
                  <label className="space-y-1">
                    <span className="block">{t("automations.editor.dueInDays")}</span>
                    <input
                      name={`step.${i}.dueInDays`}
                      type="number"
                      min={0}
                      max={365}
                      defaultValue={s?.action === "task" ? num(s.dueInDays) : ""}
                      className={inputClass}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block">{t("automations.editor.waitDays")}</span>
                    <input
                      name={`step.${i}.days`}
                      type="number"
                      min={0}
                      max={60}
                      defaultValue={s?.action === "wait" ? num(s.days) : ""}
                      className={inputClass}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block">{t("automations.editor.waitHours")}</span>
                    <input
                      name={`step.${i}.hours`}
                      type="number"
                      min={0}
                      max={23}
                      defaultValue={s?.action === "wait" ? num(s.hours) : ""}
                      className={inputClass}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="block">{t("automations.editor.waitAt")}</span>
                    <input
                      name={`step.${i}.at`}
                      type="time"
                      defaultValue={s?.action === "wait" ? (s.at ?? "") : ""}
                      className={inputClass}
                    />
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      name={`step.${i}.welcome`}
                      defaultChecked={s?.action === "message" && s.welcome === true}
                    />
                    {t("automations.editor.welcome")}
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      name={`step.${i}.send`}
                      defaultChecked={s?.action === "announcement" && s.send === true}
                    />
                    {t("automations.editor.sendAtOnce")}
                  </label>
                </div>
              </details>
            </div>
          );
        })}
      </fieldset>

      <p className="text-sm text-muted">{t("automations.editor.saveHelp")}</p>
      <button type="submit" className={buttonClass} data-testid="applet-save">
        {appletId ? t("automations.editor.saveVersion") : t("automations.editor.save")}
      </button>
    </ActionForm>
  );
}
