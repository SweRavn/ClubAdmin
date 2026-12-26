// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of the automation pages (P3.18, ADR 0066): switching an
// automation on or off with one tap, installing one from the catalogue
// with its settings, saving the settings, moving to a newer version,
// "Testa", removing it, letting a large run go ahead; building the club's
// own applet in the editor (När / Om / Gör) and offering it to the
// catalogue; reading one from a file and approving it, and the same for one
// group's automations (P3.10); the operators' review decision. Each turns a posted form into
// API calls and a redirect, as the other actions; the API checks the
// manifest and the values.

import {
  type AppletManifest,
  AppletManifestSchema,
  AUTOMATION_ACTIONS,
  AUTOMATION_LIMITS,
  AUTOMATION_LOCALES,
  type AutomationCondition,
  type AutomationParameter,
  type AutomationParameterValues,
  type AutomationStep,
  automationTrigger,
  isUuid,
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
const int = (form: FormData, name: string, min: number, max: number): number | undefined => {
  const value = text(form, name);
  if (!/^\d{1,3}$/.test(value)) return undefined;
  const n = Number(value);
  return n >= min && n <= max ? n : undefined;
};
const withParam = (path: string, key: string, value: string) =>
  `${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;
/** The pages of the club's automations, or of one group's (P3.10: a form with `groupId`). */
const place = (form: FormData): string | null => {
  const groupId = id(form, "groupId");
  if (groupId) return `/groups/${groupId}`;
  const clubId = id(form, "clubId");
  return clubId ? `/clubs/${clubId}` : null;
};
const automations = (form: FormData) => `${place(form) ?? ""}/automations`;
const automation = (form: FormData) => `${automations(form)}/${text(form, "automationId")}`;
const automationPath = (form: FormData) => {
  const at = place(form);
  const automationId = id(form, "automationId");
  return at && automationId ? `/api/v1${at}/automations/${automationId}` : null;
};

type Localized = Partial<Record<(typeof AUTOMATION_LOCALES)[number], string>>;

/** `${name}.sv`, `.en`, `.nb`: the languages written, or null when none is. */
export function localizedField(form: FormData, name: string, max: number): Localized | null {
  const out: Localized = {};
  for (const l of AUTOMATION_LOCALES) {
    const value = text(form, `${name}.${l}`).slice(0, max);
    if (value !== "") out[l] = value;
  }
  return Object.keys(out).length > 0 ? out : null;
}

/** The installer's values: `paramKeys` lists "key:kind", each field is `param.<key>`. */
export function parameterValues(form: FormData): AutomationParameterValues {
  const values: AutomationParameterValues = {};
  for (const entry of text(form, "paramKeys").split(",").filter(Boolean)) {
    const [key = "", kind = ""] = entry.split(":");
    if (!/^[a-z][a-zA-Z0-9]{0,39}$/.test(key)) continue;
    const name = `param.${key}`;
    switch (kind) {
      case "text":
      case "markdown": {
        const value = localizedField(form, name, AUTOMATION_LIMITS.body);
        if (value) values[key] = value;
        break;
      }
      case "boolean":
        values[key] = form.get(name) === "on";
        break;
      case "group":
      case "role":
      case "watch_source": {
        const value = id(form, name);
        if (value) values[key] = value;
        break;
      }
      case "documents":
        values[key] = form
          .getAll(name)
          .filter((v): v is string => typeof v === "string" && isUuid(v))
          .slice(0, AUTOMATION_LIMITS.documents);
        break;
      case "offset":
      case "weekday":
      case "day_of_month": {
        const value = int(form, name, 0, 365);
        if (value !== undefined) values[key] = value;
        break;
      }
      case "time": {
        const value = text(form, name);
        if (/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) values[key] = value;
        break;
      }
    }
  }
  return values;
}

// --- The editor -------------------------------------------------------------------

/** Rows the editor shows (an empty row is not used). */
export const EDITOR_CONDITIONS = 3;
export const EDITOR_STEPS = 5;

/**
 * A manifest from the editor's form. A group or role "chosen when
 * installing" becomes a parameter, labelled with the texts the page put in
 * `label.group.<lang>` and `label.role.<lang>` (the server translated them).
 */
export function manifestFromForm(form: FormData): AppletManifest | { invalid: string } {
  const name = localizedField(form, "name", AUTOMATION_LIMITS.name);
  const description = localizedField(form, "description", AUTOMATION_LIMITS.description);
  const triggerKey = text(form, "trigger");
  const trigger = automationTrigger(triggerKey);
  if (!name) return { invalid: "automation_name_required" };
  if (!trigger) return { invalid: "automation_trigger_required" };

  const parameters: AutomationParameter[] = [];
  const paramFor = (kind: "group" | "role"): { param: string } => {
    const key = `${kind}${parameters.filter((p) => p.kind === kind).length + 1}`;
    parameters.push({
      key,
      kind,
      label: localizedField(form, `label.${kind}`, AUTOMATION_LIMITS.title) ?? { en: kind },
    });
    return { param: key };
  };
  /** A group or role field: an ID of the club's, chosen when installing, or (groups) the trigger's. */
  const ref = (value: string, kind: "group" | "role", trigger?: boolean) => {
    if (value === "param") return paramFor(kind);
    if (trigger && value === "trigger") return "trigger" as const;
    return isUuid(value) ? value : undefined;
  };

  // När: the trigger and the filters it offers.
  const config: AppletManifest["trigger"] = {
    key: trigger.key,
  };
  const offers = new Set(trigger.filters);
  if (offers.has("group")) {
    const group = ref(text(form, "filter.group"), "group");
    if (group && group !== "trigger") config.group = group;
  }
  if (offers.has("role")) {
    const role = ref(text(form, "filter.role"), "role");
    if (role && role !== "trigger") config.role = role;
  }
  if (offers.has("age")) {
    config.ageMin = int(form, "filter.ageMin", 0, 120);
    config.ageMax = int(form, "filter.ageMax", 0, 120);
  }
  if (offers.has("offset")) config.offsetDays = int(form, "filter.offsetDays", 0, 365);
  if (offers.has("weekday")) config.weekday = int(form, "filter.weekday", 1, 7);
  if (offers.has("day_of_month")) config.dayOfMonth = int(form, "filter.dayOfMonth", 1, 28);
  // A watched source (P3.19): any, one of the club's, or chosen when installing.
  if (offers.has("source")) {
    const value = text(form, "filter.source");
    if (value === "param") {
      parameters.push({
        key: "source",
        kind: "watch_source",
        label: localizedField(form, "label.source", AUTOMATION_LIMITS.title) ?? { en: "source" },
      });
      config.source = { param: "source" };
    } else if (isUuid(value)) {
      config.source = value;
    }
  }
  if (offers.has("keyword")) {
    const keyword = text(form, "filter.keyword").slice(0, 40);
    if (keyword) config.keyword = keyword;
  }
  if (trigger.kind === "schedule") {
    const time = text(form, "filter.time");
    if (/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) config.time = time;
  }
  if (form.get("filter.includeBulk") === "on") config.includeBulk = true;
  for (const k of Object.keys(config) as (keyof typeof config)[]) {
    if (config[k] === undefined) delete config[k];
  }

  // Om: conditions on the subject person.
  const conditions: AutomationCondition[] = [];
  for (let i = 0; i < EDITOR_CONDITIONS; i++) {
    const kind = text(form, `cond.${i}.kind`);
    if (kind === "in_group" || kind === "not_in_group") {
      const group = ref(text(form, `cond.${i}.group`), "group");
      if (group && group !== "trigger") conditions.push({ kind, group });
    } else if (kind === "has_role") {
      const role = ref(text(form, `cond.${i}.role`), "role");
      if (role && role !== "trigger") conditions.push({ kind, role });
    } else if (kind === "age") {
      const min = int(form, `cond.${i}.min`, 0, 120);
      const max = int(form, `cond.${i}.max`, 0, 120);
      if (min !== undefined || max !== undefined) {
        conditions.push({
          kind,
          ...(min !== undefined ? { min } : {}),
          ...(max !== undefined ? { max } : {}),
        });
      }
    }
  }

  // Gör: the steps in their chosen order.
  const rows: { order: number; step: AutomationStep }[] = [];
  for (let i = 0; i < EDITOR_STEPS; i++) {
    const action = AUTOMATION_ACTIONS.find((a) => a === text(form, `step.${i}.action`));
    if (!action) continue;
    const order = int(form, `step.${i}.order`, 1, EDITOR_STEPS) ?? i + 1;
    const title = localizedField(form, `step.${i}.title`, AUTOMATION_LIMITS.title);
    const body = localizedField(form, `step.${i}.body`, AUTOMATION_LIMITS.body);
    const target = text(form, `step.${i}.target`);
    const [targetKind = "", targetValue = ""] = target.split(":");
    let step: AutomationStep | null = null;
    switch (action) {
      case "message":
        if (title && body) {
          step = { action, to: "subject", title, body };
          if (form.get(`step.${i}.welcome`) === "on") step.welcome = true;
        }
        break;
      case "notify": {
        if (!title || !body) break;
        if (targetKind === "owners") {
          const group = ref(targetValue, "group", true);
          if (group) step = { action, to: { groupOwners: group }, title, body };
        } else {
          const role = ref(targetValue, "role");
          if (role && role !== "trigger") step = { action, to: { role }, title, body };
        }
        break;
      }
      case "task": {
        const role = ref(targetValue, "role");
        if (title && role && role !== "trigger") {
          step = { action, to: { role }, title };
          if (body) step.description = body;
          const due = int(form, `step.${i}.dueInDays`, 0, 365);
          if (due !== undefined) step.dueInDays = due;
        }
        break;
      }
      case "announcement": {
        if (!title || !body) break;
        const audience =
          targetKind === "group" ? ref(targetValue, "group", true) : ("club" as const);
        if (audience === undefined) break;
        step = {
          action,
          audience: audience === "club" && targetKind !== "group" ? "club" : { group: audience },
          title,
          body,
        };
        if (form.get(`step.${i}.send`) === "on") step.send = true;
        break;
      }
      case "chat_post": {
        const group = ref(targetValue, "group", true);
        if (body && group) step = { action, group, body };
        break;
      }
      case "wait": {
        const days = int(form, `step.${i}.days`, 0, 60);
        const hours = int(form, `step.${i}.hours`, 0, 23);
        const at = text(form, `step.${i}.at`);
        step = { action };
        if (days) step.days = days;
        if (hours) step.hours = hours;
        if (/^([01]\d|2[0-3]):[0-5]\d$/.test(at)) step.at = at;
        break;
      }
    }
    if (!step) return { invalid: "automation_step_incomplete" };
    rows.push({ order, step });
  }
  if (rows.length === 0) return { invalid: "automation_steps_required" };
  rows.sort((a, b) => a.order - b.order);

  return {
    schemaVersion: 1,
    key: text(form, "key"),
    version: text(form, "version") || "1.0.0",
    name,
    description: description ?? name,
    trigger: config,
    parameters,
    conditions,
    steps: rows.map((r) => r.step),
  };
}

export const AUTOMATION_ACTIONS_MAP: Record<string, FormAction> = {
  "set-automation-enabled": {
    call: (form) => {
      const path = automationPath(form);
      if (!path) return null;
      return { path, method: "PATCH", body: { enabled: text(form, "enabled") === "true" } };
    },
    done: (form) => safeReturnTo(text(form, "back"), automations(form)),
  },
  "install-automation": {
    call: (form) => {
      const at = place(form);
      const appletVersionId = id(form, "appletVersionId");
      if (!at || !appletVersionId) return null;
      const name = text(form, "name");
      return {
        path: `/api/v1${at}/automations`,
        method: "POST",
        body: {
          appletVersionId,
          ...(name ? { name: name.slice(0, AUTOMATION_LIMITS.name) } : {}),
          parameters: parameterValues(form),
          enabled: form.get("enabled") !== "off",
        },
      };
    },
    done: (form, result) => {
      const created = (result as { id?: unknown } | null)?.id;
      return typeof created === "string" && isUuid(created)
        ? withParam(`${automations(form)}/${created}`, "created", "1")
        : automations(form);
    },
  },
  "save-automation": {
    call: (form) => {
      const path = automationPath(form);
      if (!path) return null;
      const name = text(form, "name");
      return {
        path,
        method: "PATCH",
        body: {
          ...(name ? { name: name.slice(0, AUTOMATION_LIMITS.name) } : {}),
          parameters: parameterValues(form),
        },
      };
    },
    done: (form) => withParam(automation(form), "saved", "1"),
  },
  "update-automation-version": {
    call: (form) => {
      const path = automationPath(form);
      const appletVersionId = id(form, "appletVersionId");
      if (!path || !appletVersionId) return null;
      return { path, method: "PATCH", body: { appletVersionId } };
    },
    done: (form) => withParam(automation(form), "updated", "1"),
  },
  "test-automation": {
    call: (form) => {
      const path = automationPath(form);
      return path ? { path: `${path}/test`, method: "POST", body: {} } : null;
    },
    done: (form) => withParam(automation(form), "tested", "1"),
  },
  "remove-automation": {
    call: (form) => {
      const path = automationPath(form);
      return path ? { path, method: "DELETE" } : null;
    },
    done: (form) => withParam(automations(form), "removed", "1"),
  },
  "confirm-automation-run": {
    call: (form) => {
      const path = automationPath(form);
      const runId = id(form, "runId");
      return path && runId
        ? { path: `${path}/runs/${runId}/confirm`, method: "POST", body: {} }
        : null;
    },
    done: (form) => withParam(automation(form), "confirmed", "1"),
  },
  "save-applet": {
    call: (form) => {
      const clubId = id(form, "clubId");
      if (!clubId) return null;
      const manifest = manifestFromForm(form);
      if ("invalid" in manifest) return manifest;
      const appletId = id(form, "appletId");
      return {
        path: appletId
          ? `/api/v1/clubs/${clubId}/applets/${appletId}/versions`
          : `/api/v1/clubs/${clubId}/applets`,
        method: "POST",
        body: { manifest },
      };
    },
    done: (form, result) => {
      const saved = (result as { id?: unknown } | null)?.id;
      return typeof saved === "string" && isUuid(saved)
        ? withParam(`${automations(form)}/applets/${saved}`, "saved", "1")
        : `${automations(form)}/applets`;
    },
  },
  // P3.10: an applet from a file (`asText:manifest`), which the API checks as
  // it does the editor's, and the approval of the version that was read.
  "import-applet": {
    call: (form) => {
      const clubId = id(form, "clubId");
      if (!clubId) return null;
      let manifest: unknown;
      try {
        manifest = JSON.parse(text(form, "manifest"));
      } catch {
        return { invalid: "applet_file_invalid" };
      }
      if (!AppletManifestSchema.safeParse(manifest).success) {
        return { invalid: "applet_file_invalid" };
      }
      return { path: `/api/v1/clubs/${clubId}/applets/import`, method: "POST", body: { manifest } };
    },
    done: (form, result) => {
      const saved = (result as { id?: unknown } | null)?.id;
      return typeof saved === "string" && isUuid(saved)
        ? withParam(`${automations(form)}/applets/${saved}`, "imported", "1")
        : `${automations(form)}/applets`;
    },
  },
  "approve-applet": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const appletId = id(form, "appletId");
      const versionId = id(form, "versionId");
      return clubId && appletId && versionId
        ? {
            path: `/api/v1/clubs/${clubId}/applets/${appletId}/approval`,
            method: "POST",
            body: { versionId },
          }
        : null;
    },
    done: (form) =>
      withParam(`${automations(form)}/applets/${text(form, "appletId")}`, "approved", "1"),
  },
  "submit-applet": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const appletId = id(form, "appletId");
      return clubId && appletId
        ? { path: `/api/v1/clubs/${clubId}/applets/${appletId}/submit`, method: "POST", body: {} }
        : null;
    },
    done: (form) =>
      withParam(`${automations(form)}/applets/${text(form, "appletId")}`, "submitted", "1"),
  },
  "withdraw-applet": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const appletId = id(form, "appletId");
      return clubId && appletId
        ? { path: `/api/v1/clubs/${clubId}/applets/${appletId}/withdraw`, method: "POST", body: {} }
        : null;
    },
    done: (form) =>
      withParam(`${automations(form)}/applets/${text(form, "appletId")}`, "withdrawn", "1"),
  },
  "decide-applet": {
    call: (form) => {
      const appletId = id(form, "appletId");
      const decision = ["approve", "reject", "request_changes", "block", "unblock"].find(
        (d) => d === text(form, "decision"),
      );
      if (!appletId || !decision) return null;
      const note = text(form, "note").slice(0, AUTOMATION_LIMITS.description);
      return {
        path: `/api/v1/ops/applet-reviews/${appletId}/decision`,
        method: "POST",
        body: { decision, ...(note ? { note } : {}) },
      };
    },
    done: (form) => withParam("/ops/applet-reviews", "decided", text(form, "decision")),
  },
};
