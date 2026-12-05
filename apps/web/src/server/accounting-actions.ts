// SPDX-License-Identifier: AGPL-3.0-only
// Form actions of the bookkeeping pages (P3.5): enabling the books, years,
// vouchers (a draft with its lines, posting, reversing, receipts), locking,
// closing, the adopting body's decision and reopening by signatures. Each
// turns a posted form into API calls and a redirect, as the other actions.

import { ADOPTION_BODIES, DISCHARGE_DECISIONS, isUuid, YEAR_LOCK_RULES } from "@clubadmin/shared";

import type { FormAction } from "./form-action.ts";
import { safeReturnTo } from "./return-to.ts";

/** Lines a voucher form shows at most (the API takes more, e.g. from SIE). */
export const VOUCHER_FORM_LINES = 40;

const text = (form: FormData, name: string): string => {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
};
const id = (form: FormData, name: string): string | null => {
  const value = text(form, name);
  return isUuid(value) ? value : null;
};
const back = (form: FormData) => safeReturnTo(text(form, "back"), "/");
const withParam = (path: string, key: string, value: string) =>
  `${path}${path.includes("?") ? "&" : "?"}${key}=${encodeURIComponent(value)}`;
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
const books = (clubId: string) => `/api/v1/clubs/${clubId}/accounting`;
const oneOf = <T extends string>(values: readonly T[], value: string): T | null =>
  values.find((v) => v === value) ?? null;

/**
 * An amount as people write it ("1 234,50", "1234.5", "-12") in minor units
 * (two decimals); null when it is not one, 0 when empty.
 */
export function parseAmount(value: string): number | null {
  const cleaned = value.replace(/\s/g, "").replace(",", ".");
  if (cleaned === "") return 0;
  if (!/^-?\d{1,13}(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, fraction = ""] = cleaned.replace("-", "").split(".");
  const minor = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return cleaned.startsWith("-") ? -minor : minor;
}

/** A rate as people write it ("1,55"): the API's decimal string, or null. */
function parseRate(value: string): string | null {
  const cleaned = value.replace(/\s/g, "").replace(",", ".");
  return /^\d{1,10}(\.\d{1,10})?$/.test(cleaned) && Number(cleaned) > 0 ? cleaned : null;
}

/** The voucher form's lines (line.<i>.<field>); blank lines are skipped. */
function voucherLines(
  form: FormData,
  date: string,
): Record<string, unknown>[] | { invalid: string } {
  const lines: Record<string, unknown>[] = [];
  for (let i = 0; i < VOUCHER_FORM_LINES; i++) {
    const field = (name: string) => text(form, `line.${i}.${name}`);
    const debit = parseAmount(field("debit"));
    const credit = parseAmount(field("credit"));
    const accountId = field("accountId");
    if (!accountId && !debit && !credit) continue;
    if (debit === null || credit === null || debit < 0 || credit < 0) {
      return { invalid: "voucher_amount_invalid" };
    }
    if (!isUuid(accountId) || debit > 0 === credit > 0) {
      return { invalid: "voucher_line_invalid" };
    }
    const line: Record<string, unknown> = { accountId, debitMinor: debit, creditMinor: credit };
    const costCentreId = field("costCentreId");
    if (isUuid(costCentreId)) line.costCentreId = costCentreId;
    const projectId = field("projectId");
    if (isUuid(projectId)) line.projectId = projectId;
    if (field("text")) line.text = field("text").slice(0, 200);
    const currency = field("currency").toUpperCase();
    if (currency) {
      const amount = parseAmount(field("foreignAmount"));
      const rate = field("rate") ? parseRate(field("rate")) : undefined;
      if (!/^[A-Z]{3}$/.test(currency) || !amount || amount <= 0 || rate === null) {
        return { invalid: "voucher_foreign_invalid" };
      }
      // A rate by hand is the voucher date's; without one the API takes the Riksbank's.
      line.foreign = { amountMinor: amount, currency, ...(rate ? { rate, rateDate: date } : {}) };
    }
    lines.push(line);
  }
  return lines.length > 0 ? lines : { invalid: "voucher_line_invalid" };
}

const voucherBody = (form: FormData) => {
  const date = text(form, "date");
  const lines = voucherLines(form, date);
  if (!Array.isArray(lines)) return lines;
  const seriesId = id(form, "seriesId");
  const description = text(form, "text").slice(0, 200);
  if (!seriesId || !isDate(date) || !description) return null;
  const counterpart = text(form, "counterpartName").slice(0, 120);
  return {
    seriesId,
    date,
    text: description,
    ...(counterpart ? { counterpartName: counterpart } : {}),
    lines,
  };
};

const voucherPage = (clubId: string, voucherId: string) =>
  `/clubs/${clubId}/accounting/vouchers/${voucherId}`;
const resultId = (result: unknown): string | null => {
  const value = (result as { id?: unknown } | null)?.id;
  return typeof value === "string" && isUuid(value) ? value : null;
};

export const ACCOUNTING_ACTIONS: Record<string, FormAction> = {
  "accounting-enable": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const startsOn = text(form, "startsOn");
      const endsOn = text(form, "endsOn");
      const currency = text(form, "currency").toUpperCase();
      const method = text(form, "method");
      if (!clubId || !isDate(startsOn) || !isDate(endsOn) || !/^[A-Z]{3}$/.test(currency)) {
        return null;
      }
      if (method !== "cash" && method !== "accrual") return null;
      return {
        path: `${books(clubId)}/enable`,
        method: "POST",
        body: {
          template: text(form, "template") || null,
          fiscalYear: { startsOn, endsOn, currency, method },
        },
      };
    },
    done: (form) => withParam(back(form), "enabled", "1"),
  },
  "accounting-create-year": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const startsOn = text(form, "startsOn");
      const endsOn = text(form, "endsOn");
      const currency = text(form, "currency").toUpperCase();
      const method = text(form, "method");
      if (!clubId || !isDate(startsOn) || !isDate(endsOn) || !/^[A-Z]{3}$/.test(currency)) {
        return null;
      }
      if (method !== "cash" && method !== "accrual") return null;
      return {
        path: `${books(clubId)}/fiscal-years`,
        method: "POST",
        body: { startsOn, endsOn, currency, method },
      };
    },
    done: (form) => withParam(back(form), "created", "1"),
  },
  "accounting-locking": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const lockRule = oneOf(YEAR_LOCK_RULES, text(form, "lockRule"));
      const signatures = Number(text(form, "reopenSignatures"));
      if (!clubId || !lockRule || !Number.isInteger(signatures)) return null;
      return {
        path: `${books(clubId)}/settings/locking`,
        method: "PATCH",
        body: {
          lockRule,
          reopenSignatures: signatures,
          reopenRequiresAuditor: text(form, "reopenRequiresAuditor") === "true",
        },
      };
    },
    done: (form) => withParam(back(form), "updated", "1"),
  },
  "accounting-voucher-create": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const body = voucherBody(form);
      if (!clubId || !body || "invalid" in body) return body && "invalid" in body ? body : null;
      return { path: `${books(clubId)}/vouchers`, method: "POST", body };
    },
    done: (form, result) => {
      const clubId = text(form, "clubId");
      const voucherId = resultId(result);
      return voucherId ? voucherPage(clubId, voucherId) : back(form);
    },
  },
  "accounting-voucher-update": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const voucherId = id(form, "voucherId");
      const body = voucherBody(form);
      if (!clubId || !voucherId || !body || "invalid" in body) {
        return body && "invalid" in body ? body : null;
      }
      return { path: `${books(clubId)}/vouchers/${voucherId}`, method: "PUT", body };
    },
    done: (form) =>
      withParam(voucherPage(text(form, "clubId"), text(form, "voucherId")), "saved", "1"),
  },
  "accounting-voucher-post": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const voucherId = id(form, "voucherId");
      return clubId && voucherId
        ? { path: `${books(clubId)}/vouchers/${voucherId}/post`, method: "POST" }
        : null;
    },
    done: (form) => withParam(back(form), "posted", "1"),
  },
  "accounting-voucher-delete": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const voucherId = id(form, "voucherId");
      return clubId && voucherId
        ? { path: `${books(clubId)}/vouchers/${voucherId}`, method: "DELETE" }
        : null;
    },
    done: (form) => {
      const clubId = text(form, "clubId");
      const yearId = text(form, "fiscalYearId");
      return withParam(
        `/clubs/${clubId}/accounting/vouchers${isUuid(yearId) ? `?fiscalYearId=${yearId}` : ""}`,
        "deleted",
        "1",
      );
    },
  },
  "accounting-voucher-reverse": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const voucherId = id(form, "voucherId");
      const date = text(form, "date");
      if (!clubId || !voucherId || (date && !isDate(date))) return null;
      return {
        path: `${books(clubId)}/vouchers/${voucherId}/reverse`,
        method: "POST",
        body: date ? { date } : {},
      };
    },
    done: (form, result) => {
      const voucherId = resultId(result);
      return voucherId
        ? withParam(voucherPage(text(form, "clubId"), voucherId), "reversal", "1")
        : back(form);
    },
  },
  "accounting-voucher-detach": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const voucherId = id(form, "voucherId");
      const documentId = id(form, "documentId");
      return clubId && voucherId && documentId
        ? {
            path: `${books(clubId)}/vouchers/${voucherId}/attachments/${documentId}`,
            method: "DELETE",
          }
        : null;
    },
    done: (form) => back(form),
  },
  "accounting-lock": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const yearId = id(form, "fiscalYearId");
      const through = text(form, "through");
      if (!clubId || !yearId || (through && !isDate(through))) return null;
      return {
        path: `${books(clubId)}/fiscal-years/${yearId}/lock`,
        method: "PUT",
        body: { through: through || null },
      };
    },
    done: (form) => withParam(back(form), "locked", "1"),
  },
  "accounting-close": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const yearId = id(form, "fiscalYearId");
      return clubId && yearId
        ? { path: `${books(clubId)}/fiscal-years/${yearId}/close`, method: "POST" }
        : null;
    },
    done: (form) => withParam(back(form), "closed", "1"),
  },
  "accounting-reopen": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const yearId = id(form, "fiscalYearId");
      return clubId && yearId
        ? { path: `${books(clubId)}/fiscal-years/${yearId}/reopen`, method: "POST" }
        : null;
    },
    done: (form) => withParam(back(form), "reopened", "1"),
  },
  "accounting-adopt": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const yearId = id(form, "fiscalYearId");
      const body = oneOf(ADOPTION_BODIES, text(form, "body"));
      const adoptedOn = text(form, "adoptedOn");
      const discharge = text(form, "discharge");
      if (!clubId || !yearId || !body || !isDate(adoptedOn)) return null;
      return {
        path: `${books(clubId)}/fiscal-years/${yearId}/adoption`,
        method: "POST",
        body: {
          body,
          adoptedOn,
          discharge: oneOf(DISCHARGE_DECISIONS, discharge),
          minutesDocumentId: id(form, "minutesDocumentId"),
          auditReportDocumentId: id(form, "auditReportDocumentId"),
        },
      };
    },
    done: (form) => withParam(back(form), "adopted", "1"),
  },
  "accounting-reopening-request": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const yearId = id(form, "fiscalYearId");
      const reason = text(form, "reason");
      const signers = [
        ...new Set(form.getAll("signer").filter((v): v is string => typeof v === "string")),
      ].filter(isUuid);
      if (!clubId || !yearId) return null;
      if (reason.length < 10)
        return { invalid: "reopening_reason_short", fields: { reason: "required" } };
      if (signers.length === 0) return { invalid: "reopening_signers_invalid" };
      return {
        path: `${books(clubId)}/fiscal-years/${yearId}/reopenings`,
        method: "POST",
        body: { reason: reason.slice(0, 2000), signers: signers.slice(0, 4) },
      };
    },
    done: (form) => withParam(back(form), "requested", "1"),
  },
  "accounting-reopening-sign": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const reopeningId = id(form, "reopeningId");
      const decision = text(form, "decision");
      if (!clubId || !reopeningId || (decision !== "approve" && decision !== "refuse")) {
        return null;
      }
      return {
        path: `${books(clubId)}/reopenings/${reopeningId}/signatures`,
        method: "POST",
        body: { decision },
      };
    },
    done: (form) => withParam(back(form), "signed", text(form, "decision")),
  },
  "accounting-reopening-withdraw": {
    call: (form) => {
      const clubId = id(form, "clubId");
      const reopeningId = id(form, "reopeningId");
      return clubId && reopeningId
        ? { path: `${books(clubId)}/reopenings/${reopeningId}/withdraw`, method: "POST" }
        : null;
    },
    done: (form) => withParam(back(form), "withdrawn", "1"),
  },
};
