// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of the watch pages (P3.19 part A): an item marked read or
// handled with one tap, "Skicka vidare" (the audience, then the
// announcement draft it made), following a catalogue source with one tap
// or a feed by its URL, a watch's keywords, and the operators' catalogue
// (a feed added, a source switched off or on). Each turns a posted form
// into an API call and a redirect, as the other actions; the API checks
// the values.

import { isUuid, WATCH_LIMITS } from "@clubadmin/shared";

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
const withParam = (path: string, key: string, value: string) =>
  `${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;
const watchesPath = (form: FormData) => `/clubs/${text(form, "clubId")}/watches`;
const back = (form: FormData, fallback: string) => safeReturnTo(text(form, "back"), fallback);

/**
 * Keywords as typed: separated by commas (or new lines), trimmed, each at
 * most 40 characters, the first of words that differ only in case, at
 * most ten. Null when there are more than ten (the form says so).
 */
export function keywordsOf(form: FormData, name = "keywords"): string[] | null {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of text(form, name).split(/[,\n]/)) {
    const word = raw.trim().replace(/\s+/g, " ").slice(0, WATCH_LIMITS.keyword).trim();
    const folded = word.toLocaleLowerCase();
    if (!word || seen.has(folded)) continue;
    seen.add(folded);
    out.push(word);
  }
  return out.length > WATCH_LIMITS.keywords ? null : out;
}

/**
 * "Skicka vidare"'s audience: the whole club, or one of the club's groups
 * (`audience` is "club" or the group's ID).
 */
export function forwardAudience(
  form: FormData,
): [{ kind: "club" }] | [{ kind: "group"; groupId: string }] | null {
  const value = text(form, "audience");
  if (value === "club" || value === "") return [{ kind: "club" }];
  return isUuid(value) ? [{ kind: "group", groupId: value }] : null;
}

/** A catalogue feed's names from the operators' form (all three languages). */
export function catalogueNames(form: FormData): { sv: string; en: string; nb: string } | null {
  const names = {
    sv: text(form, "name.sv").slice(0, 200),
    en: text(form, "name.en").slice(0, 200),
    nb: text(form, "name.nb").slice(0, 200),
  };
  return names.sv && names.en && names.nb ? names : null;
}

const itemCall = (form: FormData, what: "read" | "handled") => {
  const clubId = id(form, "clubId");
  const itemId = id(form, "itemId");
  return clubId && itemId
    ? {
        path: `/api/v1/clubs/${clubId}/watches/items/${itemId}/${what}`,
        method: "POST" as const,
        body: {},
      }
    : null;
};

export const WATCH_ACTIONS: Record<string, FormAction> = {
  "watch-item-read": {
    call: (form) => itemCall(form, "read"),
    done: (form) => back(form, watchesPath(form)),
  },
  "watch-item-handled": {
    call: (form) => itemCall(form, "handled"),
    done: (form) => back(form, watchesPath(form)),
  },
  // Leads to another resource (ADR 0055): the announcement draft it made.
  "watch-item-forward": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const itemId = id(form, "itemId");
      const audience = forwardAudience(form);
      if (!clubId || !itemId || !audience) return null;
      return {
        path: `/api/v1/clubs/${clubId}/watches/items/${itemId}/forward`,
        method: "POST",
        body: { audience },
      };
    },
    done: (form, result) => {
      const announcementId = (result as { announcementId?: unknown } | null)?.announcementId;
      return typeof announcementId === "string" && isUuid(announcementId)
        ? `/clubs/${text(form, "clubId")}/announcements/${announcementId}`
        : back(form, watchesPath(form));
    },
  },
  "watch-follow": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const sourceId = id(form, "sourceId");
      return clubId && sourceId
        ? { path: `/api/v1/clubs/${clubId}/watches`, method: "POST", body: { sourceId } }
        : null;
    },
    done: (form) => back(form, `${watchesPath(form)}/sources`),
  },
  "watch-unfollow": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const watchId = id(form, "watchId");
      return clubId && watchId
        ? { path: `/api/v1/clubs/${clubId}/watches/${watchId}`, method: "DELETE" }
        : null;
    },
    done: (form) => back(form, `${watchesPath(form)}/sources`),
  },
  "watch-keywords": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const watchId = id(form, "watchId");
      const keywords = keywordsOf(form);
      if (!clubId || !watchId) return null;
      if (!keywords) return { invalid: "invalid_input", fields: { keywords: "watch_keywords" } };
      return {
        path: `/api/v1/clubs/${clubId}/watches/${watchId}`,
        method: "PATCH",
        body: { keywords },
      };
    },
    done: (form) => withParam(back(form, `${watchesPath(form)}/sources`), "saved", "1"),
  },
  "watch-add-feed": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const url = text(form, "url");
      const keywords = keywordsOf(form);
      if (!clubId) return null;
      if (!url) return { invalid: "watch_url_invalid", fields: { url: "required" } };
      if (!keywords) return { invalid: "invalid_input", fields: { keywords: "watch_keywords" } };
      return {
        path: `/api/v1/clubs/${clubId}/watches`,
        method: "POST",
        body: { url: url.slice(0, WATCH_LIMITS.url), keywords },
      };
    },
    done: (form) => withParam(back(form, `${watchesPath(form)}/sources`), "added", "1"),
  },
  "ops-watch-source-enabled": {
    call: (form) => {
      const sourceId = id(form, "sourceId");
      return sourceId
        ? {
            path: `/api/v1/ops/watch-sources/${sourceId}`,
            method: "PATCH",
            body: { enabled: text(form, "enabled") === "true" },
          }
        : null;
    },
    done: (form) => back(form, "/ops/watch-sources"),
  },
  "ops-suspicious-network-add": {
    call: (form) => ({
      path: "/api/v1/ops/suspicious-networks",
      method: "POST",
      body: {
        network: text(form, "network"),
        note: text(form, "note"),
        days: Number(text(form, "days") || "30"),
      },
    }),
    done: () => "/ops/suspicious-networks?added=1",
  },
  "ops-suspicious-network-remove": {
    call: (form) => {
      const networkId = id(form, "networkId");
      return networkId
        ? { path: `/api/v1/ops/suspicious-networks/${networkId}`, method: "DELETE" }
        : null;
    },
    done: () => "/ops/suspicious-networks",
  },
  "ops-watch-source-add": {
    call: (form) => {
      const url = text(form, "url");
      const name = catalogueNames(form);
      const country = text(form, "country");
      if (!url) return { invalid: "watch_url_invalid", fields: { url: "required" } };
      if (!name) return { invalid: "invalid_input", fields: { "name.sv": "required" } };
      return {
        path: "/api/v1/ops/watch-sources",
        method: "POST",
        body: {
          url: url.slice(0, WATCH_LIMITS.url),
          country: /^[A-Z]{2}$/.test(country) ? country : null,
          name,
        },
      };
    },
    done: () => "/ops/watch-sources?added=1",
  },
};
