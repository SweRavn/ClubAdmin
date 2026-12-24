// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of the public pages' settings (P3.11, ADR 0077): the club's
// page on and off, its look, its blocks' order, what teams may show,
// contacts, a team's page, and single things shown or hidden. Single choices
// are saved with one tap (ADR 0055); the API checks the values.

import {
  isUuid,
  PUBLIC_CLUB_ITEMS,
  PUBLIC_GROUP_ITEMS,
  PUBLIC_MARK_ITEMS,
  type PublicBlock,
} from "@laganda/shared";

import type { ApiCall, FormAction } from "./form-action.ts";
import { safeReturnTo } from "./return-to.ts";

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};
const id = (form: FormData, name: string): string | null => {
  const value = text(form, name);
  return isUuid(value) ? value : null;
};
const isOneOf = <T extends string>(values: readonly T[], value: string): value is T =>
  (values as readonly string[]).includes(value);
const clubPage = (form: FormData) =>
  safeReturnTo(text(form, "back"), `/clubs/${text(form, "clubId")}/public-site`);
const groupPage = (form: FormData) =>
  safeReturnTo(text(form, "back"), `/groups/${text(form, "groupId")}/public-page`);

const patchSite = (form: FormData, body: Record<string, unknown> | null): ApiCall | null => {
  const clubId = id(form, "clubId");
  return clubId && body
    ? { path: `/api/v1/clubs/${clubId}/public-site`, method: "PATCH", body }
    : null;
};
const patchGroup = (form: FormData, body: Record<string, unknown> | null): ApiCall | null => {
  const groupId = id(form, "groupId");
  return groupId && body
    ? { path: `/api/v1/groups/${groupId}/public-page`, method: "PATCH", body }
    : null;
};

/** The list with `item` in it or not, as `on` says, in the registry's order. */
export function toggled(form: FormData, all: readonly string[]): string[] | null {
  const item = text(form, "item");
  if (!all.includes(item)) return null;
  const chosen = new Set(form.getAll("current").filter((v) => typeof v === "string"));
  if (text(form, "on") === "true") chosen.add(item);
  else chosen.delete(item);
  return all.filter((i) => chosen.has(i));
}

/**
 * The blocks after a button or a drop: `block` (repeated) is "key:shown" in
 * the order shown; `up`, `down` and `toggle` name a place; `dragged` and
 * `dropped` are the places before and after.
 */
export function changedBlocks(form: FormData): PublicBlock[] | null {
  const blocks: PublicBlock[] = [];
  for (const value of form.getAll("block")) {
    const [key = "", shown] = typeof value === "string" ? value.split(":") : [];
    if (!isOneOf(PUBLIC_CLUB_ITEMS, key)) return null;
    blocks.push({ key, shown: shown === "true" });
  }
  const place = (name: string): number | null => {
    const value = text(form, name);
    return /^\d{1,2}$/.test(value) && Number(value) < blocks.length ? Number(value) : null;
  };
  const move = (from: number, to: number) => {
    if (to < 0 || to >= blocks.length) return;
    blocks.splice(to, 0, ...blocks.splice(from, 1));
  };
  const [up, down, toggle] = [place("up"), place("down"), place("toggle")];
  const [dragged, dropped] = [place("dragged"), place("dropped")];
  if (up !== null) move(up, up - 1);
  else if (down !== null) move(down, down + 1);
  else if (toggle !== null) blocks[toggle]!.shown = !blocks[toggle]!.shown;
  else if (dragged !== null && dropped !== null) move(dragged, dropped);
  else return null;
  return blocks;
}

export const PUBLIC_SITE_ACTIONS: Record<string, FormAction> = {
  "public-site-turn": {
    call: (form) => {
      const clubId = id(form, "clubId");
      return clubId
        ? {
            path: `/api/v1/clubs/${clubId}/public-site/${text(form, "on") === "true" ? "on" : "off"}`,
            method: "POST",
          }
        : null;
    },
    done: clubPage,
  },
  "public-site-theme": {
    call: (form) => patchSite(form, { theme: text(form, "theme") }),
    done: clubPage,
  },
  "public-site-colours": {
    call: (form) =>
      patchSite(form, {
        primaryColour: text(form, "primaryColour"),
        accentColour: form.get("oneColour") === "on" ? null : text(form, "accentColour"),
      }),
    done: clubPage,
  },
  "public-site-about": {
    call: (form) => patchSite(form, { about: text(form, "about") || null }),
    done: clubPage,
  },
  "public-site-blocks": {
    call: (form) => {
      const blocks = changedBlocks(form);
      return patchSite(form, blocks && { blocks });
    },
    done: clubPage,
  },
  "public-site-group-item": {
    call: (form) => {
      const groupItems = toggled(form, PUBLIC_GROUP_ITEMS);
      return patchSite(form, groupItems && { groupItems });
    },
    done: clubPage,
  },
  "public-site-squads": {
    call: (form) => patchSite(form, { squads: text(form, "squads") }),
    done: clubPage,
  },
  "public-site-indexed": {
    call: (form) => patchSite(form, { indexed: text(form, "on") === "true" }),
    done: clubPage,
  },
  "public-site-remove-logo": {
    call: (form) => {
      const clubId = id(form, "clubId");
      return clubId ? { path: `/api/v1/clubs/${clubId}/public-site/logo`, method: "DELETE" } : null;
    },
    done: clubPage,
  },
  "public-contact-add": {
    call: (form) => {
      const clubId = id(form, "clubId");
      if (!clubId) return null;
      const roleId = id(form, "roleId");
      const label = text(form, "label");
      if (!roleId && !label) return { invalid: "invalid_input", fields: { label: "required" } };
      return {
        path: `/api/v1/clubs/${clubId}/public-contacts`,
        method: "POST",
        body: {
          groupId: id(form, "groupId"),
          // A role says who it is; a label is for a function without one ("Kansli").
          ...(roleId ? { roleId } : { label }),
          email: text(form, "email") || null,
          phone: text(form, "phone") || null,
          position: Number(text(form, "position") || "0"),
        },
      };
    },
    done: clubPage,
  },
  "public-contact-remove": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const contactId = id(form, "contactId");
      return clubId && contactId
        ? { path: `/api/v1/clubs/${clubId}/public-contacts/${contactId}`, method: "DELETE" }
        : null;
    },
    done: clubPage,
  },
  "group-public-item": {
    call: (form) => {
      const items = toggled(form, PUBLIC_GROUP_ITEMS);
      return patchGroup(form, items && { items });
    },
    done: groupPage,
  },
  "group-public-shows": {
    call: (form) => patchGroup(form, { shows: text(form, "shows") }),
    done: groupPage,
  },
  "group-public-introduction": {
    call: (form) => patchGroup(form, { introduction: text(form, "introduction") || null }),
    done: groupPage,
  },
  "public-mark": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const sourceId = id(form, "sourceId");
      const item = text(form, "item");
      return clubId && sourceId && isOneOf(PUBLIC_MARK_ITEMS, item)
        ? {
            path: `/api/v1/clubs/${clubId}/public-marks/${item}/${sourceId}`,
            method: "PUT",
            body: { shown: text(form, "on") === "true" },
          }
        : null;
    },
    done: clubPage,
  },
};
