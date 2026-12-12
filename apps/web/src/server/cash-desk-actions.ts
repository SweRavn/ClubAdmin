// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of the team cash desks (P3.8): the treasurer creates,
// changes and closes desks (a second factor), records transfers and
// reconciliations and keeps the categories; the keepers reverse their own
// entries, write an explanation for a missing receipt, ask for a
// contribution (after its preview), remind and cancel shares. Recording an
// entry with a receipt file goes through its own route (the file is
// uploaded first). Amounts are typed in kronor ("1 250,50"); the API checks
// the values.

import { CASH_DESK_HOLDINGS, CASH_DESK_RECEIPT_EXTENSIONS, isUuid } from "@clubadmin/shared";

import { parseAmount } from "./accounting-actions.ts";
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
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
const withParam = (path: string, key: string, value: string) =>
  `${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;
const back = (form: FormData, fallback: string) => safeReturnTo(text(form, "back"), fallback);
const overview = (form: FormData) => `/clubs/${text(form, "clubId")}/cash-desks`;
const deskPath = (clubId: string, deskId: string) => `/api/v1/clubs/${clubId}/cash-desks/${deskId}`;

const RECEIPT_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  pdf: "application/pdf",
};

/** A receipt's content type by its extension (JPEG, PNG or PDF), or null when not allowed. */
export function receiptContentType(fileName: string): string | null {
  const extension = fileName.slice(fileName.lastIndexOf(".") + 1).toLowerCase();
  return (CASH_DESK_RECEIPT_EXTENSIONS as readonly string[]).includes(extension)
    ? (RECEIPT_TYPES[extension] ?? null)
    : null;
}

/** A positive amount in minor units typed in kronor, or null. */
export function positiveAmount(form: FormData, name: string): number | null {
  const minor = parseAmount(text(form, name));
  return minor !== null && minor > 0 ? minor : null;
}

/** A category's names in all three languages, or null. */
export function categoryNames(form: FormData): { sv: string; en: string; nb: string } | null {
  const names = {
    sv: text(form, "nameSv").slice(0, 60),
    en: text(form, "nameEn").slice(0, 60),
    nb: text(form, "nameNb").slice(0, 60),
  };
  return names.sv && names.en && names.nb ? names : null;
}

/**
 * Who is left out of a contribution: the season's participants listed in
 * the form (`candidate`) whose box (`include`) is not ticked.
 */
export function excludedPeople(form: FormData): string[] {
  const included = new Set(form.getAll("include").filter((v) => typeof v === "string"));
  return form
    .getAll("candidate")
    .filter((v): v is string => typeof v === "string" && isUuid(v) && !included.has(v));
}

/** A transfer's side: "club" (null) or a desk's ID; undefined when not valid. */
function side(form: FormData, name: string): string | null | undefined {
  const value = text(form, name);
  if (value === "club") return null;
  return isUuid(value) ? value : undefined;
}

export const CASH_DESK_ACTIONS: Record<string, FormAction> = {
  // Leads to the new desk's page (ADR 0055).
  "cash-desk-create": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const groupId = id(form, "groupId");
      const holding = CASH_DESK_HOLDINGS.find((h) => h === text(form, "holding"));
      const account = text(form, "assetAccountNumber");
      const opening = parseAmount(text(form, "openingBalance"));
      const openingDate = text(form, "openingDate");
      if (!clubId) return null;
      if (!groupId) return { invalid: "invalid_input", fields: { groupId: "required" } };
      if (!holding) return { invalid: "invalid_input", fields: { holding: "required" } };
      if (account && !/^[0-9]{1,10}$/.test(account)) {
        return { invalid: "invalid_input", fields: { assetAccountNumber: "invalid" } };
      }
      if (opening === null) {
        return { invalid: "invalid_input", fields: { openingBalance: "invalid" } };
      }
      return {
        path: `/api/v1/clubs/${clubId}/cash-desks`,
        method: "POST",
        body: {
          groupId,
          holding,
          ...(account ? { assetAccountNumber: account } : {}),
          ...(opening !== 0 ? { openingBalanceMinor: opening } : {}),
          ...(isDate(openingDate) ? { openingDate } : {}),
          sharesSummary: text(form, "sharesSummary") === "true",
        },
      };
    },
    done: (form, result) => {
      const groupId = (result as { groupId?: unknown } | null)?.groupId;
      return typeof groupId === "string" && isUuid(groupId)
        ? `/groups/${groupId}/cash-desk?created=1`
        : withParam(overview(form), "created", "1");
    },
    apiFields: { openingBalanceMinor: "openingBalance" },
  },
  "cash-desk-update": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const deskId = id(form, "deskId");
      const holding = CASH_DESK_HOLDINGS.find((h) => h === text(form, "holding"));
      const account = text(form, "assetAccountNumber");
      if (!clubId || !deskId || !holding) return null;
      if (account && !/^[0-9]{1,10}$/.test(account)) {
        return { invalid: "invalid_input", fields: { assetAccountNumber: "invalid" } };
      }
      return {
        path: deskPath(clubId, deskId),
        method: "PATCH",
        body: { holding, assetAccountNumber: account || null },
      };
    },
    done: (form) => withParam(back(form, overview(form)), "saved", "1"),
  },
  // One tap: the families see the summary, or not.
  "cash-desk-share": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const deskId = id(form, "deskId");
      if (!clubId || !deskId) return null;
      return {
        path: deskPath(clubId, deskId),
        method: "PATCH",
        body: { sharesSummary: text(form, "sharesSummary") === "true" },
      };
    },
    done: (form) => withParam(back(form, overview(form)), "saved", "1"),
  },
  "cash-desk-close": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const deskId = id(form, "deskId");
      if (!clubId || !deskId) return null;
      return { path: deskPath(clubId, deskId), method: "PATCH", body: { status: "closed" } };
    },
    done: (form) => withParam(back(form, overview(form)), "closed", "1"),
  },
  "cash-desk-transfer": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const from = side(form, "from");
      const to = side(form, "to");
      const amountMinor = positiveAmount(form, "amount");
      const date = text(form, "date");
      const what = text(form, "text").slice(0, 200);
      if (!clubId) return null;
      if (from === undefined) return { invalid: "invalid_input", fields: { from: "required" } };
      if (to === undefined) return { invalid: "invalid_input", fields: { to: "required" } };
      if (amountMinor === null) return { invalid: "invalid_input", fields: { amount: "invalid" } };
      if (!isDate(date)) return { invalid: "invalid_input", fields: { date: "invalid_date" } };
      if (!what) return { invalid: "invalid_input", fields: { text: "required" } };
      return {
        path: `/api/v1/clubs/${clubId}/cash-desk-transfers`,
        method: "POST",
        body: {
          fromDeskId: from,
          toDeskId: to,
          amountMinor,
          date,
          text: what,
          ...(text(form, "held") === "true" ? { held: true } : {}),
        },
      };
    },
    done: (form) => withParam(back(form, overview(form)), "saved", "1"),
    apiFields: { fromDeskId: "from", toDeskId: "to", amountMinor: "amount" },
  },
  "cash-desk-reconcile": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const deskId = id(form, "deskId");
      const throughDate = text(form, "throughDate");
      const statement = parseAmount(text(form, "statement"));
      const note = text(form, "note").slice(0, 1000);
      if (!clubId || !deskId) return null;
      if (!isDate(throughDate)) {
        return { invalid: "invalid_input", fields: { throughDate: "invalid_date" } };
      }
      if (statement === null || text(form, "statement") === "") {
        return { invalid: "invalid_input", fields: { statement: "invalid" } };
      }
      return {
        path: `${deskPath(clubId, deskId)}/reconciliations`,
        method: "POST",
        body: { throughDate, statementMinor: statement, ...(note ? { note } : {}) },
      };
    },
    done: (form) => withParam(back(form, overview(form)), "saved", "1"),
    apiFields: { statementMinor: "statement" },
  },
  "cash-desk-category-create": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const kind = text(form, "kind");
      const names = categoryNames(form);
      const account = text(form, "accountNumber");
      if (!clubId || (kind !== "income" && kind !== "cost")) return null;
      if (!names) return { invalid: "invalid_input", fields: { nameSv: "required" } };
      if (account && !/^[0-9]{1,10}$/.test(account)) {
        return { invalid: "invalid_input", fields: { accountNumber: "invalid" } };
      }
      return {
        path: `/api/v1/clubs/${clubId}/cash-desk-categories`,
        method: "POST",
        body: { kind, names, ...(account ? { accountNumber: account } : {}) },
      };
    },
    done: (form) => withParam(back(form, `${overview(form)}/categories`), "added", "1"),
  },
  "cash-desk-category-update": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const categoryId = id(form, "categoryId");
      const names = categoryNames(form);
      const account = text(form, "accountNumber");
      if (!clubId || !categoryId) return null;
      if (!names) return { invalid: "invalid_input", fields: { nameSv: "required" } };
      if (account && !/^[0-9]{1,10}$/.test(account)) {
        return { invalid: "invalid_input", fields: { accountNumber: "invalid" } };
      }
      return {
        path: `/api/v1/clubs/${clubId}/cash-desk-categories/${categoryId}`,
        method: "PATCH",
        body: { names, accountNumber: account || null },
      };
    },
    done: (form) => withParam(back(form, `${overview(form)}/categories`), "saved", "1"),
  },
  // One tap: a category is offered to the keepers, or not.
  "cash-desk-category-active": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const categoryId = id(form, "categoryId");
      if (!clubId || !categoryId) return null;
      return {
        path: `/api/v1/clubs/${clubId}/cash-desk-categories/${categoryId}`,
        method: "PATCH",
        body: { active: text(form, "active") === "true" },
      };
    },
    done: (form) => withParam(back(form, `${overview(form)}/categories`), "saved", "1"),
  },
  "cash-desk-reverse": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const deskId = id(form, "deskId");
      const entryId = id(form, "entryId");
      const reason = text(form, "reason").slice(0, 200);
      if (!clubId || !deskId || !entryId) return null;
      if (!reason) return { invalid: "invalid_input", fields: { reason: "required" } };
      return {
        path: `${deskPath(clubId, deskId)}/entries/${entryId}/reversal`,
        method: "POST",
        body: { reason },
      };
    },
    done: (form) => withParam(back(form, overview(form)), "reversal", "1"),
  },
  // An own voucher instead of a lost receipt.
  "cash-desk-explain": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const deskId = id(form, "deskId");
      const entryId = id(form, "entryId");
      const explanation = text(form, "explanation").slice(0, 1000);
      if (!clubId || !deskId || !entryId) return null;
      if (!explanation) return { invalid: "invalid_input", fields: { explanation: "required" } };
      return {
        path: `${deskPath(clubId, deskId)}/entries/${entryId}/receipts`,
        method: "POST",
        body: { explanation },
      };
    },
    done: (form) => withParam(back(form, overview(form)), "saved", "1"),
  },
  // Confirmed after the preview; leads to the contribution's page.
  "cash-desk-contribute": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const deskId = id(form, "deskId");
      const title = text(form, "title").slice(0, 100);
      const description = text(form, "description").slice(0, 1000);
      const amountMinor = positiveAmount(form, "amount");
      const dueDate = text(form, "dueDate");
      const key = id(form, "idempotencyKey");
      if (!clubId || !deskId) return null;
      if (!title) return { invalid: "invalid_input", fields: { title: "required" } };
      if (amountMinor === null) return { invalid: "invalid_input", fields: { amount: "invalid" } };
      if (!isDate(dueDate))
        return { invalid: "invalid_input", fields: { dueDate: "invalid_date" } };
      return {
        path: `${deskPath(clubId, deskId)}/contributions`,
        method: "POST",
        body: {
          title,
          ...(description ? { description } : {}),
          amountMinor,
          dueDate,
          excludePersonIds: excludedPeople(form),
          confirm: true,
          ...(key ? { idempotencyKey: key } : {}),
        },
      };
    },
    done: (form, result) => {
      const contributionId = (result as { contributionId?: unknown } | null)?.contributionId;
      const groupId = text(form, "groupId");
      return typeof contributionId === "string" && isUuid(contributionId) && isUuid(groupId)
        ? `/groups/${groupId}/cash-desk/contributions/${contributionId}?created=1`
        : back(form, overview(form));
    },
    apiFields: { amountMinor: "amount" },
  },
  "cash-desk-remind": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const deskId = id(form, "deskId");
      const contributionId = id(form, "contributionId");
      if (!clubId || !deskId || !contributionId) return null;
      return {
        path: `${deskPath(clubId, deskId)}/contributions/${contributionId}/reminders`,
        method: "POST",
        body: {},
      };
    },
    done: (form) => withParam(back(form, overview(form)), "resent", "1"),
  },
  "cash-desk-cancel": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const deskId = id(form, "deskId");
      const contributionId = id(form, "contributionId");
      const shareId = id(form, "shareId");
      const reason = text(form, "reason").slice(0, 500);
      if (!clubId || !deskId || !contributionId) return null;
      if (shareId && !reason) return { invalid: "invalid_input", fields: { reason: "required" } };
      return {
        path: `${deskPath(clubId, deskId)}/contributions/${contributionId}/cancellations`,
        method: "POST",
        body: shareId ? { shareId, reason } : {},
      };
    },
    done: (form) => withParam(back(form, overview(form)), "updated", "1"),
  },
};
