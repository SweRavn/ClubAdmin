// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of the club's look (P3.32, ADR 0092): its colours, the
// ready-made variant (one tap), the logo away, and back to the variant. The
// API checks the values.

import { HEX_COLOUR, isUuid } from "@laganda/shared";

import type { ApiCall, FormAction } from "./form-action.ts";
import { safeReturnTo } from "./return-to.ts";

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};
const lookPage = (form: FormData) =>
  safeReturnTo(text(form, "back"), `/clubs/${text(form, "clubId")}/look`);
const look = (
  form: FormData,
  method: "PUT" | "DELETE",
  body?: Record<string, unknown>,
  path = "",
): ApiCall | null => {
  const clubId = text(form, "clubId");
  return isUuid(clubId)
    ? { path: `/api/v1/clubs/${clubId}/look${path}`, method, ...(body ? { body } : {}) }
    : null;
};

/** A colour as people write it: with or without #, in capitals or not; null: not one. */
export function typedColour(value: string): string | null {
  const colour = `#${value.trim().replace(/^#/, "").toLowerCase()}`;
  return HEX_COLOUR.test(colour) ? colour : null;
}

export const CLUB_LOOK_ACTIONS: Record<string, FormAction> = {
  "club-look-colours": {
    call: (form) => {
      const primaryColour = typedColour(text(form, "primaryColour"));
      const one = form.get("oneColour") === "on";
      const accentColour = one ? null : typedColour(text(form, "accentColour"));
      const fields = {
        ...(primaryColour ? {} : { primaryColour: "colour" }),
        ...(one || accentColour ? {} : { accentColour: "colour" }),
      };
      if (Object.keys(fields).length > 0) return { invalid: "invalid_input", fields };
      return look(form, "PUT", { primaryColour, accentColour });
    },
    done: lookPage,
  },
  "club-look-variant": {
    call: (form) => look(form, "PUT", { variant: text(form, "variant") || null }),
    done: lookPage,
  },
  "club-look-reset": { call: (form) => look(form, "DELETE"), done: lookPage },
  // The person's own (me/preferences): the product's colours in every club.
  "same-colours": {
    call: (form) => ({
      path: "/api/v1/me/preferences",
      method: "PATCH",
      body: { sameColours: text(form, "on") === "true" },
    }),
    done: () => "/me/preferences",
  },
  "club-look-remove-logo": {
    call: (form) => look(form, "DELETE", undefined, "/logo"),
    done: lookPage,
  },
};
