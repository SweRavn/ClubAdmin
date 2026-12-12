// SPDX-License-Identifier: AGPL-3.0-only
// Checks of an applet's manifest beyond its schema (P3.18, ADR 0066): the
// trigger offers the filters used, parameters referenced exist with the
// right kind, templates use only the trigger's variables, and a person's
// name appears only in the body of a message to the person themselves.

import { templateProblem } from "@clubadmin/server-kit/automations";
import {
  type AppletManifest,
  type AutomationParameterKind,
  type AutomationStep,
  automationTrigger,
  type AutomationVariable,
} from "@clubadmin/shared";

type Localized = { sv?: string | undefined; en?: string | undefined; nb?: string | undefined };
type Ref<T> = T | { param: string };

const isRef = (v: unknown): v is { param: string } =>
  typeof v === "object" && v !== null && "param" in v;

/** The first problem of a manifest (a code), or null. */
export function manifestProblem(manifest: AppletManifest): string | null {
  const trigger = automationTrigger(manifest.trigger.key);
  if (!trigger) return "unknown_trigger";
  const params = new Map(manifest.parameters.map((p) => [p.key, p]));
  if (params.size !== manifest.parameters.length) return "duplicate_parameter";

  const ref = (value: unknown, kinds: readonly AutomationParameterKind[]): string | null => {
    if (!isRef(value)) return null;
    const param = params.get(value.param);
    if (!param) return "unknown_parameter";
    return kinds.includes(param.kind) ? null : "parameter_kind";
  };

  const t = manifest.trigger;
  const filters: [unknown, string, readonly AutomationParameterKind[]][] = [
    [t.group, "group", ["group"]],
    [t.role, "role", ["role"]],
    [t.offsetDays, "offset", ["offset"]],
    [t.offsetBefore, "offset", ["boolean"]],
    [t.weekday, "weekday", ["weekday"]],
    [t.dayOfMonth, "day_of_month", ["day_of_month"]],
    [t.source, "source", ["watch_source"]],
    [t.keyword, "keyword", ["text"]],
  ];
  for (const [value, filter, kinds] of filters) {
    if (value === undefined) continue;
    if (!(trigger.filters as readonly string[]).includes(filter)) return "filter_not_offered";
    const problem = ref(value, kinds);
    if (problem) return problem;
  }
  if ((t.ageMin !== undefined || t.ageMax !== undefined) && !trigger.filters.includes("age"))
    return "filter_not_offered";
  if (t.time !== undefined) {
    if (trigger.kind !== "schedule") return "filter_not_offered";
    const problem = ref(t.time, ["time"]);
    if (problem) return problem;
  }
  if (trigger.kind === "schedule") {
    const needed = trigger.key === "schedule.weekly" ? t.weekday : t.dayOfMonth;
    if (needed === undefined) return "schedule_incomplete";
  }

  for (const condition of manifest.conditions) {
    if (!trigger.personSubject) return "conditions_need_person";
    if ("group" in condition) {
      const problem = ref(condition.group, ["group"]);
      if (problem) return problem;
    }
    if ("role" in condition) {
      const problem = ref(condition.role, ["role"]);
      if (problem) return problem;
    }
  }

  const variables = trigger.variables;
  const text = (value: Ref<Localized> | undefined, persons: boolean): string | null => {
    if (value === undefined) return null;
    if (isRef(value)) {
      const problem = ref(value, ["text", "markdown"]);
      if (problem) return problem;
      // A parameter's default texts are templates too.
      const fallback = params.get(value.param)?.default;
      return typeof fallback === "object" && fallback !== null
        ? texts(fallback, variables, persons)
        : null;
    }
    return texts(value, variables, persons);
  };

  for (const step of manifest.steps) {
    if (step.when !== undefined) {
      const param = params.get(step.when);
      if (!param) return "unknown_parameter";
      if (param.kind !== "boolean") return "parameter_kind";
    }
    const problem = stepProblem(step, trigger.personSubject, text, ref);
    if (problem) return problem;
  }
  return null;
}

function texts(
  value: Localized,
  variables: readonly AutomationVariable[],
  persons: boolean,
): string | null {
  for (const template of Object.values(value)) {
    if (typeof template !== "string") continue;
    const problem = templateProblem(template, variables, { persons });
    if (problem) return `template_${problem}`;
  }
  return null;
}

function stepProblem(
  step: AutomationStep,
  personSubject: boolean,
  text: (value: Ref<Localized> | undefined, persons: boolean) => string | null,
  ref: (value: unknown, kinds: readonly AutomationParameterKind[]) => string | null,
): string | null {
  switch (step.action) {
    case "message":
      if (!personSubject) return "message_needs_person";
      return (
        text(step.title, false) ??
        // Only the body of a message to the person may name them.
        text(step.body, true) ??
        ref(step.documents, ["documents"])
      );
    case "notify":
      return (
        text(step.title, false) ??
        text(step.body, false) ??
        ("role" in step.to ? ref(step.to.role, ["role"]) : ref(step.to.groupOwners, ["group"]))
      );
    case "announcement":
      return (
        text(step.title, false) ??
        text(step.body, false) ??
        (step.audience === "club" ? null : ref(step.audience.group, ["group"])) ??
        ref(step.send, ["boolean"])
      );
    case "chat_post":
      return text(step.body, false) ?? ref(step.group, ["group"]);
    case "task":
      return (
        text(step.title, false) ??
        (step.description ? text(step.description, false) : null) ??
        ref(step.to.role, ["role"])
      );
    case "wait":
      return null;
  }
}
