// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of the club's cases with the support (P3.26 part D).
import { isUuid, SUPPORT_ACCESS_HOURS } from "@laganda/shared";

import type { ApiCall, FormAction } from "./form-action.ts";

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};
const id = (form: FormData, name: string): string | null => {
  const value = text(form, name);
  return isUuid(value) ? value : null;
};
/** Null: no access. */
const hoursOf = (form: FormData): number | null =>
  SUPPORT_ACCESS_HOURS.find((h) => String(h) === text(form, "hours")) ?? null;

const createdId = (answer: unknown): string | null => {
  const created = (answer as { id?: unknown } | null)?.id;
  return typeof created === "string" && isUuid(created) ? created : null;
};
const casePage = (clubId: string, caseId: string | null, done?: string) =>
  `/clubs/${clubId}/support${caseId ? `/${caseId}` : ""}${done ? `?done=${done}` : ""}`;

const onCase = (
  path: string,
  method: ApiCall["method"],
  done: string,
  body?: (form: FormData) => unknown,
): FormAction => ({
  call: (form) => {
    const clubId = id(form, "clubId");
    const caseId = id(form, "caseId");
    const sent = body?.(form);
    if (!clubId || !caseId || sent === null) return null;
    return {
      path: `/api/v1/clubs/${clubId}/support-cases/${caseId}/${path}`,
      method,
      ...(sent === undefined ? {} : { body: sent }),
    };
  },
  done: (form) => casePage(text(form, "clubId"), text(form, "caseId"), done),
});

export const SUPPORT_ACTIONS: Record<string, FormAction> = {
  // Sends the case and, if chosen, gives access to it. If only the second
  // fails the case is there, and its page says why.
  "support-create": {
    call: (form) => {
      const clubId = id(form, "clubId");
      if (!clubId) return null;
      const cases = `/api/v1/clubs/${clubId}/support-cases`;
      const page = text(form, "page");
      const hours = hoursOf(form);
      return [
        {
          path: cases,
          method: "POST",
          body: {
            subject: text(form, "subject"),
            body: text(form, "body"),
            ...(page ? { page } : {}),
          },
        },
        ...(hours
          ? [
              {
                path: "",
                pathFrom: (answer: unknown) => {
                  const caseId = createdId(answer);
                  return caseId && `${cases}/${caseId}/access`;
                },
                method: "PUT" as const,
                body: { hours },
                failedAt: (answer: unknown) => casePage(clubId, createdId(answer)),
              },
            ]
          : []),
      ];
    },
    done: (form, _result, answers) =>
      casePage(text(form, "clubId"), createdId(answers?.[0]), "created"),
  },
  "support-answer": onCase("messages", "POST", "answered", (form) => ({
    body: text(form, "body"),
  })),
  "support-close": onCase("close", "POST", "closed"),
  "support-access": onCase("access", "PUT", "access", (form) => {
    const hours = hoursOf(form);
    return hours ? { hours } : null;
  }),
  "support-access-end": onCase("access", "DELETE", "revoked"),
};
