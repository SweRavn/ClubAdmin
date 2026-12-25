// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of the payment pages (P3.6, ADR 0064): paying a request with
// the chosen method (Swish with the payer's number, used for the call and
// never stored), asking about a pending payment again, and a treasurer's
// refund (the API asks for a second factor), or word about how a payment or
// refund without an answer ended. Each turns a posted form into
// one API call and a redirect, as the other actions.

import { isUuid, MEMBER_PAYMENT_METHODS, swishPhone } from "@laganda/shared";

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
const back = (form: FormData) => safeReturnTo(text(form, "back"), "/me/payments");
const withParam = (path: string, key: string, value: string) =>
  `${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;

export const PAYMENT_ACTIONS: Record<string, FormAction> = {
  "pay-request": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const requestId = id(form, "requestId");
      const method = MEMBER_PAYMENT_METHODS.find((m) => m === text(form, "method"));
      if (!clubId || !requestId || !method) return null;
      const phone = text(form, "payerPhone");
      if (method === "swish" && (phone === "" || swishPhone(phone) === null)) {
        return {
          invalid: "payment_phone_invalid",
          fields: { payerPhone: "payment_phone_invalid" },
        };
      }
      return {
        path: `/api/v1/clubs/${clubId}/payment-requests/${requestId}/payments`,
        method: "POST",
        body: { method, ...(phone !== "" && method === "swish" ? { payerPhone: phone } : {}) },
      };
    },
    // Back to the request's page, which follows the payment until it is done.
    done: (form) => back(form),
  },
  "refresh-payment": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const paymentId = id(form, "paymentId");
      return clubId && paymentId
        ? { path: `/api/v1/clubs/${clubId}/payments/${paymentId}/refresh`, method: "POST" }
        : null;
    },
    done: (form) => back(form),
  },
  "settle-payment": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const paymentId = id(form, "paymentId");
      const outcome = text(form, "outcome");
      if (!clubId || !paymentId || (outcome !== "paid" && outcome !== "not_paid")) return null;
      const reference = text(form, "paymentReference");
      return {
        path: `/api/v1/clubs/${clubId}/payments/${paymentId}/settle`,
        method: "POST",
        body: { outcome, ...(reference ? { paymentReference: reference } : {}) },
      };
    },
    done: (form) => back(form),
  },
  "settle-refund": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const paymentId = id(form, "paymentId");
      const refundId = id(form, "refundId");
      const outcome = text(form, "outcome");
      if (!clubId || !paymentId || !refundId) return null;
      if (outcome !== "refunded" && outcome !== "not_refunded") return null;
      return {
        path: `/api/v1/clubs/${clubId}/payments/${paymentId}/refunds/${refundId}/settle`,
        method: "POST",
        body: { outcome },
      };
    },
    done: (form) => back(form),
  },
  "refund-payment": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const paymentId = id(form, "paymentId");
      if (!clubId || !paymentId) return null;
      const amountMinor = parseAmount(text(form, "amount"));
      if (amountMinor === null || amountMinor <= 0) {
        return { invalid: "refund_amount_invalid", fields: { amount: "refund_amount_invalid" } };
      }
      return {
        path: `/api/v1/clubs/${clubId}/payments/${paymentId}/refunds`,
        method: "POST",
        body: { amountMinor, reason: text(form, "reason") },
      };
    },
    done: (form) => withParam(back(form), "refunded", "1"),
  },
};
