// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of paying claims and buying out duties (P3.9): a person's
// account for payouts (a second factor), a claim paid by hand, the
// treasurer's payout batches (made after their preview, marked paid,
// cancelled, started), and a family's or a planner's buy-outs. Filing a
// purchase claim with receipts goes through its own route (the files are
// uploaded first), and so does the payment file. Account numbers are only
// passed on, never logged or sent back.

import { isUuid, PAYOUT_ACCOUNT_KINDS, PAYOUT_METHODS } from "@laganda/shared";

import { positiveAmount } from "./cash-desk-actions.ts";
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
const isoDate = (value: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null);
const withParam = (path: string, key: string, value: string) =>
  `${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;
const back = (form: FormData, fallback: string) => safeReturnTo(text(form, "back"), fallback);
const wrong = (field: string, code = "invalid_input"): InvalidForm => ({
  invalid: code,
  fields: { [field]: code },
});
const batches = (form: FormData) => `/clubs/${text(form, "clubId")}/payouts`;
const batchPath = (form: FormData): string | null => {
  const clubId = id(form, "clubId");
  const batchId = id(form, "batchId");
  return clubId && batchId ? `/api/v1/clubs/${clubId}/payout-batches/${batchId}` : null;
};

/** "1" or "2" shares of a quota, or one planned shift ("shift:<assignment>"). */
export function buyoutChoice(value: string): { shares: number } | { assignmentId: string } | null {
  if (/^[1-9]\d{0,1}$/.test(value)) return { shares: Number(value) };
  const shift = value.startsWith("shift:") ? value.slice(6) : "";
  return isUuid(shift) ? { assignmentId: shift } : null;
}

export const PAYOUT_ACTIONS: Record<string, FormAction> = {
  "payout-account-save": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const kind = PAYOUT_ACCOUNT_KINDS.find((k) => k === text(form, "kind"));
      if (!clubId || !kind) return null;
      const number = text(form, "number");
      const holder = text(form, "holder");
      if (number.length < 2) return wrong("number", "payout_account_invalid");
      if (!holder) return wrong("holder", "required");
      return {
        path: `/api/v1/me/payout-accounts/${clubId}`,
        method: "PUT",
        body: { kind, number, holder },
      };
    },
    done: (form) => withParam(back(form, "/me/expenses"), "accountSaved", "1"),
  },
  "payout-account-delete": {
    call: (form) => {
      const clubId = id(form, "clubId");
      return clubId ? { path: `/api/v1/me/payout-accounts/${clubId}`, method: "DELETE" } : null;
    },
    done: (form) => withParam(back(form, "/me/expenses"), "accountRemoved", "1"),
  },
  "expense-paid": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const claimId = id(form, "claimId");
      const paidOn = isoDate(text(form, "paidOn"));
      if (!clubId || !claimId) return null;
      if (!paidOn) return wrong("paidOn", "invalid_date");
      const note = text(form, "note");
      if (!note) return wrong("note", "required");
      return {
        path: `/api/v1/clubs/${clubId}/expense-claims/${claimId}/paid`,
        method: "POST",
        body: { paidOn, note, from: text(form, "from") === "cash" ? "cash" : "bank" },
      };
    },
    done: (form) =>
      withParam(back(form, `/clubs/${text(form, "clubId")}/expenses`), "claimPaid", "1"),
  },
  "payout-create": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const method = PAYOUT_METHODS.find((m) => m === text(form, "method"));
      const payOn = isoDate(text(form, "payOn"));
      if (!clubId || !method || !payOn) return null;
      const claimIds = [
        ...new Set(
          form.getAll("claimId").filter((v): v is string => typeof v === "string" && isUuid(v)),
        ),
      ];
      if (claimIds.length === 0) return { invalid: "payout_nothing_chosen" };
      return {
        path: `/api/v1/clubs/${clubId}/payout-batches`,
        method: "POST",
        body: {
          method,
          payOn,
          claimIds,
          confirm: true,
          ...(id(form, "idempotencyKey") ? { idempotencyKey: id(form, "idempotencyKey") } : {}),
        },
      };
    },
    done: (form, result) => {
      const batchId = (result as { batch?: { id?: unknown } } | null)?.batch?.id;
      return typeof batchId === "string" && isUuid(batchId)
        ? withParam(`${batches(form)}/${batchId}`, "created", "1")
        : batches(form);
    },
  },
  "payout-paid": {
    call: (form) => {
      const path = batchPath(form);
      const paidOn = isoDate(text(form, "paidOn"));
      if (!path) return null;
      if (!paidOn) return wrong("paidOn", "invalid_date");
      return { path: `${path}/paid`, method: "POST", body: { paidOn } };
    },
    done: (form) =>
      withParam(back(form, `${batches(form)}/${text(form, "batchId")}`), "payoutPaid", "1"),
  },
  "payout-cancel": {
    call: (form) => {
      const path = batchPath(form);
      const reason = text(form, "reason").slice(0, 200);
      return path
        ? { path: `${path}/cancellation`, method: "POST", body: { reason: reason || null } }
        : null;
    },
    done: (form) =>
      withParam(back(form, `${batches(form)}/${text(form, "batchId")}`), "payoutCancelled", "1"),
  },
  "payout-start": {
    call: (form) => {
      const path = batchPath(form);
      return path ? { path: `${path}/payouts`, method: "POST" } : null;
    },
    done: (form) => back(form, `${batches(form)}/${text(form, "batchId")}`),
  },
  // "Köp loss": the price shown is sent along, so a changed price stops it.
  "duty-buyout": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const groupId = id(form, "groupId");
      const seasonId = id(form, "seasonId");
      const personId = id(form, "personId");
      // The choice carries its own amount: "<choice>=<minor units>".
      const [choice = "", amount = ""] = text(form, "choice").split("=");
      const what = buyoutChoice(choice);
      const amountMinor = Number(amount);
      if (!clubId || !groupId || !seasonId || !personId || !what) return null;
      if (!Number.isInteger(amountMinor) || amountMinor <= 0) return null;
      return {
        path: `/api/v1/clubs/${clubId}/duty-buyouts`,
        method: "POST",
        body: {
          groupId,
          seasonId,
          countsForPersonId: personId,
          ...what,
          amountMinor,
          ...(id(form, "idempotencyKey") ? { idempotencyKey: id(form, "idempotencyKey") } : {}),
        },
      };
    },
    // On to the payment, where the rest is decided.
    done: (form, result) => {
      const requestId = (result as { paymentRequestId?: unknown } | null)?.paymentRequestId;
      return typeof requestId === "string" && isUuid(requestId)
        ? `/me/payments/${text(form, "clubId")}/${requestId}`
        : withParam(back(form, "/me/tasks"), "boughtOut", "1");
    },
  },
  "duty-buyout-cancel": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const buyoutId = id(form, "buyoutId");
      return clubId && buyoutId
        ? {
            path: `/api/v1/clubs/${clubId}/duty-buyouts/${buyoutId}/cancellation`,
            method: "POST",
          }
        : null;
    },
    done: (form) => withParam(back(form, "/me/tasks"), "buyoutCancelled", "1"),
  },
  "duty-buyout-mark": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const groupId = id(form, "groupId");
      const seasonId = id(form, "seasonId");
      const personId = id(form, "personId");
      const shares = Number(text(form, "shares"));
      if (!clubId || !groupId || !seasonId) return null;
      if (!personId) return wrong("personId", "required");
      if (!Number.isInteger(shares) || shares < 1 || shares > 100) return wrong("shares");
      const amountMinor = positiveAmount(form, "amount");
      if (amountMinor === null) return wrong("amount");
      const paidOn = isoDate(text(form, "paidOn"));
      if (!paidOn) return wrong("paidOn", "invalid_date");
      return {
        path: `/api/v1/clubs/${clubId}/groups/${groupId}/duty-buyouts`,
        method: "POST",
        body: {
          seasonId,
          countsForPersonId: personId,
          shares,
          amountMinor,
          paidOn,
          received: text(form, "received") === "bank" ? "bank" : "cash",
          ...(id(form, "idempotencyKey") ? { idempotencyKey: id(form, "idempotencyKey") } : {}),
        },
      };
    },
    done: (form) =>
      withParam(back(form, `/groups/${text(form, "groupId")}/duties`), "boughtOut", "1"),
    apiFields: { amountMinor: "amount", countsForPersonId: "personId" },
  },
};

/** The lines typed in the purchase form (`line.<n>.<field>`); empty rows are left out. */
export function purchaseLines(form: FormData):
  | {
      lines: {
        spentOn: string;
        description: string;
        amountMinor: number;
        categoryId: string;
        vatMinor?: number;
      }[];
    }
  | { field: string } {
  const lines = [];
  for (let n = 0; n < PURCHASE_ROWS; n += 1) {
    const name = (field: string) => `line.${n}.${field}`;
    const description = text(form, name("description")).slice(0, 200);
    const typed = text(form, name("amount"));
    // The first row is always meant; the others only once something is typed.
    if (n > 0 && !description && !typed) continue;
    const spentOn = isoDate(text(form, name("spentOn")));
    const amountMinor = positiveAmount(form, name("amount"));
    const categoryId = id(form, name("categoryId"));
    if (!description) return { field: name("description") };
    if (amountMinor === null) return { field: name("amount") };
    if (!spentOn) return { field: name("spentOn") };
    if (!categoryId) return { field: name("categoryId") };
    const vat = text(form, name("vat")) ? positiveAmount(form, name("vat")) : 0;
    if (vat === null || vat >= amountMinor) return { field: name("vat") };
    lines.push({
      spentOn,
      description,
      amountMinor,
      categoryId,
      ...(vat > 0 ? { vatMinor: vat } : {}),
    });
  }
  return { lines };
}
/** Rows in the purchase form: one open, the rest under "Fler rader". */
export const PURCHASE_ROWS = 5;
