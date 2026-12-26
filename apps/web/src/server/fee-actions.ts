// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of the fee pages (P3.7): the treasurer's settings, plans
// (create, change, turn off), exemptions, confirming a run, sending
// reminders, registering a bank payment and crediting an invoice (the API
// asks for a second factor); a family choosing who pays a child's fees.
// Each turns a posted form into one API call and a redirect, as the other
// actions. Amounts are typed in kronor (or kroner) and sent in minor units.

import { FEE_BANK_ACCOUNT_KINDS, FEE_KINDS, isUuid, MEMBERSHIP_TYPES } from "@laganda/shared";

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
const ids = (form: FormData, name: string): string[] =>
  form
    .getAll(name)
    .filter((v): v is string => typeof v === "string" && isUuid(v))
    .slice(0, 200);
const isoDate = (value: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null);
const runPath = (form: FormData): string | null => {
  const clubId = id(form, "clubId");
  const runId = id(form, "runId");
  return clubId && runId ? `/api/v1/clubs/${clubId}/invoice-runs/${runId}` : null;
};
const withParam = (path: string, key: string, value: string) =>
  `${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;
const fees = (form: FormData) => `/clubs/${text(form, "clubId")}/fees`;
const back = (form: FormData, fallback: string) => safeReturnTo(text(form, "back"), fallback);
/** A positive whole number, or null when empty or not one. */
const count = (form: FormData, name: string): number | null => {
  const value = text(form, name);
  return /^\d{1,4}$/.test(value) ? Number(value) : null;
};
/** An amount field: minor units, null when empty, "invalid" when not an amount. */
const amountOf = (form: FormData, name: string): number | null | "invalid" => {
  const value = text(form, name);
  if (value === "") return null;
  const minor = parseAmount(value);
  return minor === null || minor < 0 ? "invalid" : minor;
};

export const FEE_ACTIONS: Record<string, FormAction> = {
  "save-fee-settings": {
    call: (form) => {
      const clubId = id(form, "clubId");
      if (!clubId) return null;
      const kind = FEE_BANK_ACCOUNT_KINDS.find((k) => k === text(form, "bankKind"));
      const number = text(form, "bankNumber");
      const reminderFee = amountOf(form, "reminderFee");
      if (reminderFee === "invalid") {
        return { invalid: "invalid_input", fields: { reminderFee: "invalid_input" } };
      }
      const days = text(form, "reminderDays");
      const reminderDays =
        days === ""
          ? null
          : days
              .split(/[\s,;]+/)
              .filter(Boolean)
              .map(Number);
      if (reminderDays?.some((d) => !Number.isInteger(d))) {
        return { invalid: "invalid_input", fields: { reminderDays: "invalid_input" } };
      }
      const notice = text(form, "dueNoticeDays");
      return {
        path: `/api/v1/clubs/${clubId}/fee-settings`,
        method: "PUT",
        body: {
          bankAccount: kind && number !== "" ? { kind, number } : null,
          reminderFeeMinor: reminderFee === 0 ? null : reminderFee,
          terms: text(form, "terms") || null,
          leaderView: form.get("leaderView") === "on",
          reminderDays,
          dueNoticeDays: notice === "" ? null : Number(notice),
        },
      };
    },
    done: (form) => withParam(`${fees(form)}/settings`, "saved", "1"),
    apiFields: { bankAccount: "bankNumber", reminderFeeMinor: "reminderFee" },
  },
  "create-fee-plan": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const kind = FEE_KINDS.find((k) => k === text(form, "kind"));
      if (!clubId || !kind) return null;
      const amount = amountOf(form, "amount");
      if (amount === null || amount === "invalid") {
        return { invalid: "invalid_input", fields: { amount: "invalid_input" } };
      }
      const cap = amountOf(form, "familyCap");
      if (cap === "invalid")
        return { invalid: "invalid_input", fields: { familyCap: "invalid_input" } };
      const membershipTypes = MEMBERSHIP_TYPES.filter((m) =>
        form.getAll("membershipType").includes(m),
      );
      const groupIds = ids(form, "groupId");
      if (membershipTypes.length + groupIds.length === 0) {
        return { invalid: "fee_plan_targets_invalid", fields: { membershipType: "required" } };
      }
      const periodKind = text(form, "period");
      const startsOn = isoDate(text(form, "startsOn"));
      const endsOn = isoDate(text(form, "endsOn"));
      const period =
        periodKind === "dates"
          ? startsOn && endsOn
            ? { kind: "dates", startsOn, endsOn }
            : null
          : ["calendar_year", "fiscal_year", "season", "group_season"].includes(periodKind)
            ? { kind: periodKind }
            : null;
      if (!period) return { invalid: "invalid_input", fields: { startsOn: "invalid_date" } };
      const dueDays = count(form, "dueDays");
      const sibling = count(form, "siblingDiscount");
      return {
        path: `/api/v1/clubs/${clubId}/fee-plans`,
        method: "POST",
        body: {
          name: text(form, "name"),
          kind,
          targets: { membershipTypes, groupIds },
          period,
          instalments: Number(text(form, "instalments") || "1"),
          amountMinor: amount,
          dueRule: { kind: "days", days: dueDays ?? 30 },
          siblingDiscountPercent: sibling && sibling > 0 ? sibling : null,
          familyCapMinor: cap,
        },
      };
    },
    done: (form) => withParam(`${fees(form)}/plans`, "created", "1"),
    apiFields: {
      amountMinor: "amount",
      familyCapMinor: "familyCap",
      siblingDiscountPercent: "siblingDiscount",
    },
  },
  "update-fee-plan": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const planId = id(form, "planId");
      if (!clubId || !planId) return null;
      const amount = amountOf(form, "amount");
      if (amount === null || amount === "invalid") {
        return { invalid: "invalid_input", fields: { amount: "invalid_input" } };
      }
      return {
        path: `/api/v1/clubs/${clubId}/fee-plans/${planId}`,
        method: "PATCH",
        body: {
          name: text(form, "name"),
          amountMinor: amount,
          active: form.get("active") === "on",
        },
      };
    },
    done: (form) => withParam(`${fees(form)}/plans`, "saved", "1"),
    apiFields: { amountMinor: "amount" },
  },
  "grant-fee-exemption": {
    call: (form) => {
      const clubId = id(form, "clubId");
      // "<person>:<plan>" of the invoice line chosen.
      const [personId, planId] = text(form, "line").split(":");
      if (!clubId || !personId || !planId || !isUuid(personId) || !isUuid(planId)) return null;
      return {
        path: `/api/v1/clubs/${clubId}/fee-exemptions`,
        method: "POST",
        body: { personId, planId, periodStart: null, reason: text(form, "reason") },
      };
    },
    done: (form) => withParam(`${fees(form)}/plans`, "exempted", "1"),
  },
  "remove-fee-exemption": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const exemptionId = id(form, "exemptionId");
      return clubId && exemptionId
        ? { path: `/api/v1/clubs/${clubId}/fee-exemptions/${exemptionId}`, method: "DELETE" }
        : null;
    },
    done: (form) => `${fees(form)}/plans`,
  },
  // A run is worked out by the server, shown, and sent when confirmed (P3.10).
  "create-fee-run": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const onDate = isoDate(text(form, "onDate"));
      const planIds = ids(form, "planId");
      if (!clubId || !onDate || planIds.length === 0) return null;
      return {
        path: `/api/v1/clubs/${clubId}/invoice-runs/previews`,
        method: "POST",
        body: {
          name: text(form, "name"),
          planIds,
          onDate,
          grouping: text(form, "grouping") || "per_payer",
        },
      };
    },
    done: (form, result) => {
      const created = (result as { id?: unknown } | null)?.id;
      return typeof created === "string" && isUuid(created)
        ? `${fees(form)}/runs/${created}`
        : `${fees(form)}/runs`;
    },
  },
  "confirm-fee-run": {
    call: (form) => {
      const path = runPath(form);
      return path ? { path: `${path}/confirmation`, method: "POST", body: {} } : null;
    },
    done: (form) => `${fees(form)}/runs/${text(form, "runId")}`,
  },
  "cancel-fee-run": {
    call: (form) => {
      const path = runPath(form);
      return path ? { path, method: "DELETE" } : null;
    },
    done: (form) => withParam(`${fees(form)}/runs`, "cancelled", "1"),
  },
  "send-fee-reminders": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const invoiceIds = ids(form, "invoiceId");
      if (!clubId || invoiceIds.length === 0) return null;
      return {
        path: `/api/v1/clubs/${clubId}/invoice-reminders`,
        method: "POST",
        body: { invoiceIds, send: true },
      };
    },
    done: (form) => withParam(`${fees(form)}/reminders`, "sent", "1"),
  },
  "register-fee-payment": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const invoiceId = id(form, "invoiceId");
      if (!clubId || !invoiceId) return null;
      const amount = amountOf(form, "amount");
      if (amount === null || amount === "invalid" || amount === 0) {
        return { invalid: "invalid_input", fields: { amount: "invalid_input" } };
      }
      const paidOn = isoDate(text(form, "paidOn"));
      if (!paidOn) return { invalid: "invalid_date", fields: { paidOn: "invalid_date" } };
      return {
        path: `/api/v1/clubs/${clubId}/fee-invoices/${invoiceId}/payments`,
        method: "POST",
        body: {
          amountMinor: amount,
          paidOn,
          // What is paid too much (P3.9): kept for the next invoice, or refunded.
          ...(form.has("overpayment")
            ? { keepAsCredit: text(form, "overpayment") !== "refund" }
            : {}),
        },
      };
    },
    done: (form) =>
      withParam(`${fees(form)}/invoices/${text(form, "invoiceId")}`, "registered", "1"),
    apiFields: { amountMinor: "amount" },
  },
  "credit-fee-invoice": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const invoiceId = id(form, "invoiceId");
      if (!clubId || !invoiceId) return null;
      const lines = ids(form, "lineId").map((lineId) => ({ lineId }));
      return {
        path: `/api/v1/clubs/${clubId}/fee-invoices/${invoiceId}/credit-notes`,
        method: "POST",
        body: {
          reason: text(form, "reason"),
          ...(lines.length > 0 ? { lines } : {}),
          ...(form.get("keepAsCredit") === "on" ? { keepAsCredit: true } : {}),
        },
      };
    },
    done: (form) => withParam(`${fees(form)}/invoices/${text(form, "invoiceId")}`, "credited", "1"),
  },
  "refund-fee-credit": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const creditId = id(form, "creditId");
      const refundedOn = isoDate(text(form, "refundedOn"));
      if (!clubId || !creditId) return null;
      if (!refundedOn) return { invalid: "invalid_date", fields: { refundedOn: "invalid_date" } };
      return {
        path: `/api/v1/clubs/${clubId}/fee-credits/${creditId}/refund`,
        method: "POST",
        body: { refundedOn },
      };
    },
    done: (form) => withParam(`${fees(form)}/credits`, "refunded", "1"),
  },
  "set-fee-payer": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const personId = id(form, "personId");
      const payerPersonId = id(form, "payerPersonId");
      if (!clubId || !personId || !payerPersonId) return null;
      return {
        path: `/api/v1/people/${personId}/fee-payer?clubId=${clubId}`,
        method: "PUT",
        body: { payerPersonId },
      };
    },
    done: (form) => withParam(back(form, "/me/payments"), "payer", "1"),
  },
};
