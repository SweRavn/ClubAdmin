// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of the guide for new clubs (ADR 0087): a step gone through,
// and finishing, hiding or opening the guide. What a step changes is saved by
// the actions of the pages the settings live on.

import { CLUB_SETUP_STATES, CLUB_SETUP_STEPS, isUuid } from "@laganda/shared";

import type { FormAction } from "./form-action.ts";

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};
const pathOf = (clubId: string) => `/api/v1/clubs/${clubId}/setup`;

export const SETUP_ACTIONS: Record<string, FormAction> = {
  "club-setup-step": {
    call: (form) => {
      const clubId = text(form, "clubId");
      const done = CLUB_SETUP_STEPS.find((s) => s === text(form, "step"));
      if (!isUuid(clubId) || !done) return null;
      const last = done === CLUB_SETUP_STEPS.at(-1);
      return {
        path: pathOf(clubId),
        method: "PATCH",
        body: { done, ...(last ? { state: "finished" } : {}) },
      };
    },
    done: (form) => {
      const club = `/clubs/${text(form, "clubId")}`;
      const next =
        CLUB_SETUP_STEPS[CLUB_SETUP_STEPS.findIndex((s) => s === text(form, "step")) + 1];
      return next ? `${club}/setup/${next}` : `${club}?setup=finished`;
    },
  },
  "club-setup-state": {
    call: (form) => {
      const clubId = text(form, "clubId");
      const state = CLUB_SETUP_STATES.find((s) => s === text(form, "state"));
      if (!isUuid(clubId) || !state) return null;
      return { path: pathOf(clubId), method: "PATCH", body: { state } };
    },
    done: (form) => {
      const club = `/clubs/${text(form, "clubId")}`;
      return text(form, "state") === "open"
        ? `${club}/setup`
        : `${club}?setup=${text(form, "state")}`;
    },
  },
};
