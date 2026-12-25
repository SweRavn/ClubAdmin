// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of the budgets (P3.10, ADR 0076): the treasurer makes a
// budget (empty, from last year's outcome or from an earlier version),
// fills in a unit's lines, accepts a group's lines with one tap, proposes a
// version, records its adoption (a second factor; with the meeting's
// decision from its agenda) and asks for the meeting's papers; a team's
// keeper fills in the team's lines. Only rows that were changed are sent,
// so two people can work in the same budget. The API checks the values.

import {
  ADOPTION_BODIES,
  BUDGET_KINDS,
  BUDGET_MAX_MONTHS,
  BUDGET_METHODS,
  BUDGET_PAPER_KINDS,
  BUDGET_SOURCES,
  isUuid,
  scaleMonths,
} from "@laganda/shared";

import { parseAmount as parseMinor } from "./accounting-actions.ts";
import { categoryNames } from "./cash-desk-actions.ts";
import type { FormAction, InvalidForm } from "./form-action.ts";
import { safeReturnTo } from "./return-to.ts";

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};
const id = (form: FormData, name: string): string | null => {
  const value = text(form, name);
  return isUuid(value) ? value : null;
};
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
const withParam = (path: string, key: string, value: string) =>
  `${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;
const base = (form: FormData) => `/clubs/${text(form, "clubId")}/budget`;
const back = (form: FormData) => safeReturnTo(text(form, "back"), base(form));
const saved = (form: FormData) => withParam(back(form), "saved", "1");
const versionPath = (form: FormData): string | null => {
  const clubId = id(form, "clubId");
  const versionId = id(form, "versionId");
  return clubId && versionId ? `/api/v1/clubs/${clubId}/budget-versions/${versionId}` : null;
};
const invalid = (field: string, code = "invalid"): InvalidForm => ({
  invalid: "invalid_input",
  fields: { [field]: code },
});

/** An amount as typed or as the form showed it (a negative one with the language's minus sign). */
const parseAmount = (value: string) => parseMinor(value.replace("\u2212", "-"));

/** Rows a form may have: a chart's accounts and the new ones. */
const MAX_ROWS = 500;

interface FormLine {
  accountId?: string;
  categoryId?: string;
  amountMinor: number | null;
  months?: number[] | null;
}

/**
 * The changed rows `line.<n>.*`: `item` (`account:<id>` or `category:<id>`),
 * `amount` and, opened, `m.<0..>` per month; `was` and `monthsWas` are the
 * values shown. An empty amount removes the line. A changed amount keeps the
 * months' proportions; changed months decide the amount; both must agree.
 */
export function budgetLines(form: FormData): FormLine[] | InvalidForm {
  const lines: FormLine[] = [];
  for (let n = 0; n < MAX_ROWS; n++) {
    const field = (name: string) => `line.${n}.${name}`;
    if (!form.has(field("amount"))) continue;
    const typed = text(form, field("amount"));
    const [mode, itemId] = text(form, field("item")).split(":");
    if (!itemId) {
      if (typed) return invalid(field("item"), "required");
      continue;
    }
    if (!isUuid(itemId) || (mode !== "account" && mode !== "category"))
      return invalid(field("item"));
    const amount = typed === "" ? null : parseAmount(typed);
    if (typed !== "" && amount === null) return invalid(field("amount"));
    const wasText = text(form, field("was"));
    const was = wasText === "" ? null : Number(wasText);
    const monthTexts = Array.from({ length: BUDGET_MAX_MONTHS }, (_, m) => field(`m.${m}`))
      .filter((name) => form.has(name))
      .map((name) => [name, text(form, name)] as const);
    const monthsWas = text(form, field("monthsWas"))
      .split(",")
      .filter((x) => x !== "")
      .map(Number);
    let months: number[] | null = null;
    if (monthTexts.some(([, value]) => value !== "")) {
      months = [];
      for (const [name, value] of monthTexts) {
        const minor = parseAmount(value);
        if (minor === null) return invalid(name);
        months.push(minor);
      }
    }
    const amountChanged = amount !== was;
    const monthsChanged = (months ?? []).join(",") !== monthsWas.join(",");
    if (!amountChanged && !monthsChanged) continue;
    const item = mode === "account" ? { accountId: itemId } : { categoryId: itemId };
    if (amount === null && !(monthsChanged && months)) {
      if (was !== null) lines.push({ ...item, amountMinor: null });
      continue;
    }
    if (!monthsChanged) {
      lines.push({
        ...item,
        amountMinor: amount,
        months: months ? scaleMonths(months, amount!) : null,
      });
      continue;
    }
    const sum = months?.reduce((total, m) => total + m, 0) ?? null;
    if (sum !== null && amountChanged && amount !== null && sum !== amount) {
      return invalid(field("amount"), "budget_months_invalid");
    }
    lines.push({ ...item, amountMinor: sum ?? amount, months });
  }
  return lines;
}

/** A category's accounts, as people write a list of numbers. */
function accountNumbers(form: FormData): string[] | null {
  const numbers = text(form, "accountNumbers")
    .split(/[\s,;]+/)
    .filter((x) => x !== "");
  return numbers.every((n) => /^[0-9]{1,10}$/.test(n)) ? [...new Set(numbers)].slice(0, 100) : null;
}
const sources = (form: FormData) => BUDGET_SOURCES.filter((s) => form.getAll("source").includes(s));

const meetingOf = (form: FormData) => {
  const [kind, meetingId] = text(form, "meeting").split(":");
  return (kind === "event" || kind === "activity") && meetingId && isUuid(meetingId)
    ? { kind, id: meetingId }
    : null;
};

export const BUDGET_ACTIONS: Record<string, FormAction> = {
  // Leads to the new draft (ADR 0055).
  "budget-create": {
    call: (form) => {
      const clubId = id(form, "clubId");
      if (!clubId) return null;
      const startsOn = text(form, "startsOn");
      const endsOn = text(form, "endsOn");
      if ((startsOn || endsOn) && !(isDate(startsOn) && isDate(endsOn))) {
        return invalid(isDate(startsOn) ? "endsOn" : "startsOn", "invalid_date");
      }
      const start = text(form, "startFrom");
      const name = text(form, "name").slice(0, 100);
      const method = BUDGET_METHODS.find((m) => m === text(form, "method"));
      return {
        path: `/api/v1/clubs/${clubId}/budgets`,
        method: "POST",
        body: {
          ...(name ? { name } : {}),
          ...(startsOn ? { startsOn, endsOn } : {}),
          ...(text(form, "byCategory") === "true" ? { mode: "categories" } : {}),
          ...(method ? { method } : {}),
          startFrom: isUuid(start)
            ? { kind: "version", versionId: start }
            : { kind: start === "outcome" ? "outcome" : "empty" },
        },
      };
    },
    done: (form, result) => {
      const version = (result as { versions?: { id?: unknown }[] } | null)?.versions?.[0]?.id;
      return typeof version === "string" && isUuid(version)
        ? `${base(form)}/versions/${version}?created=1`
        : withParam(base(form), "created", "1");
    },
  },
  // One tap: who adopts the club's budget.
  "budget-settings": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const adoptingBody = ADOPTION_BODIES.find((b) => b === text(form, "adoptingBody"));
      if (!clubId || !adoptingBody) return null;
      return {
        path: `/api/v1/clubs/${clubId}/budget-settings`,
        method: "PATCH",
        body: { adoptingBody },
      };
    },
    done: saved,
  },
  // Leads to the new draft (ADR 0055).
  "budget-version-create": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const budgetId = id(form, "budgetId");
      if (!clubId || !budgetId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/budgets/${budgetId}/versions`,
        method: "POST",
        body: {},
      };
    },
    done: (form, result) => {
      const version = (result as { id?: unknown } | null)?.id;
      return typeof version === "string" && isUuid(version)
        ? `${base(form)}/versions/${version}?created=1`
        : saved(form);
    },
  },
  "budget-version-delete": {
    call: (form) => {
      const path = versionPath(form);
      return path ? { path, method: "DELETE" } : null;
    },
    done: (form) => withParam(base(form), "deleted", "1"),
  },
  "budget-lines": {
    call: (form) => {
      const path = versionPath(form);
      if (!path) return null;
      const lines = budgetLines(form);
      if (!Array.isArray(lines)) return lines;
      const groupId = id(form, "groupId");
      const costCentreId = id(form, "costCentreId");
      const unit = groupId ? { groupId } : costCentreId ? { costCentreId } : {};
      return lines.length === 0
        ? []
        : {
            path: `${path}/lines`,
            method: "PUT",
            body: { lines: lines.map((l) => ({ ...unit, ...l })) },
          };
    },
    done: saved,
  },
  "budget-group-lines": {
    call: (form) => {
      const groupId = id(form, "groupId");
      const versionId = id(form, "versionId");
      if (!groupId || !versionId) return null;
      const lines = budgetLines(form);
      if (!Array.isArray(lines)) return lines;
      const unitId = id(form, "unitId");
      return lines.length === 0
        ? []
        : {
            path: `/api/v1/groups/${groupId}/budget-versions/${versionId}/lines`,
            method: "PUT",
            body: { lines: lines.map((l) => ({ ...(unitId ? { groupId: unitId } : {}), ...l })) },
          };
    },
    done: saved,
  },
  // One tap: accept a group's lines, or let the group change them again.
  "budget-group-lock": {
    call: (form) => {
      const path = versionPath(form);
      const groupId = id(form, "groupId");
      if (!path || !groupId) return null;
      return {
        path: `${path}/group-lock`,
        method: "PUT",
        body: { groupId, locked: text(form, "locked") === "true" },
      };
    },
    done: saved,
  },
  "budget-propose": {
    call: (form) => {
      const path = versionPath(form);
      if (!path) return null;
      const note = text(form, "note").slice(0, 2000);
      return { path: `${path}/proposal`, method: "POST", body: note ? { note } : {} };
    },
    done: saved,
  },
  "budget-adopt": {
    call: (form) => {
      const path = versionPath(form);
      if (!path) return null;
      const adoptedOn = text(form, "adoptedOn");
      if (!isDate(adoptedOn)) return invalid("adoptedOn", "invalid_date");
      const body = ADOPTION_BODIES.find((b) => b === text(form, "body"));
      const meeting = meetingOf(form);
      const agendaItemId = id(form, "agendaItemId");
      const decisionId = id(form, "decisionId");
      const decision = text(form, "decisionText").slice(0, 5000);
      if (agendaItemId && form.has("decisionText") && !decision) {
        return invalid("decisionText", "required");
      }
      return {
        path: `${path}/adoption`,
        method: "POST",
        body: {
          ...(body ? { body } : {}),
          adoptedOn,
          ...(meeting ? { meeting } : {}),
          ...(decisionId
            ? { decisionId }
            : meeting && agendaItemId && decision
              ? { decision: { agendaItemId, text: decision } }
              : {}),
        },
      };
    },
    done: (form) => withParam(back(form), "adopted", "1"),
  },
  "budget-papers": {
    call: (form) => {
      const path = versionPath(form);
      if (!path) return null;
      const meeting = meetingOf(form);
      if (!meeting) return invalid("meeting", "required");
      const kinds = BUDGET_PAPER_KINDS.filter((k) => form.getAll("kind").includes(k));
      if (kinds.length === 0) return { invalid: "budget_paper_kind_required" };
      return {
        path: `${path}/papers`,
        method: "POST",
        body: { meeting, kinds, includeTeams: text(form, "includeTeams") === "true" },
      };
    },
    done: (form) => withParam(back(form), "requested", "1"),
  },
  "budget-category-create": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const kind = BUDGET_KINDS.find((k) => k === text(form, "kind"));
      const names = categoryNames(form);
      const numbers = accountNumbers(form);
      if (!clubId || !kind || !names) return null;
      if (!numbers) return invalid("accountNumbers");
      return {
        path: `/api/v1/clubs/${clubId}/budget-categories`,
        method: "POST",
        body: { kind, names, accountNumbers: numbers },
      };
    },
    done: (form) => withParam(back(form), "added", "1"),
  },
  "budget-category-update": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const categoryId = id(form, "categoryId");
      const names = categoryNames(form);
      const numbers = accountNumbers(form);
      if (!clubId || !categoryId || !names) return null;
      if (!numbers) return invalid("accountNumbers");
      return {
        path: `/api/v1/clubs/${clubId}/budget-categories/${categoryId}`,
        method: "PATCH",
        body: { names, accountNumbers: numbers, sources: sources(form) },
      };
    },
    done: saved,
  },
  // One tap: in use, or not.
  "budget-category-active": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const categoryId = id(form, "categoryId");
      if (!clubId || !categoryId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/budget-categories/${categoryId}`,
        method: "PATCH",
        body: { active: text(form, "active") === "true" },
      };
    },
    done: saved,
  },
};
