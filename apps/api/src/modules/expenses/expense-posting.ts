// SPDX-License-Identifier: AGPL-3.0-only
// The books' side of expense claims (P3.9, ADR 0048 and 0063), series D:
// - with the accrual method an approval posts the claim's costs against
//   what the club owes its people (`member_payables`); paying it then posts
//   that against the bank (or the till);
// - a claim without such a voucher (the cash method, no books then) posts
//   its costs when it is paid.
// Texts carry the batch's label or the claim's kind, never a name. The
// books never stop a claim: what cannot be posted is logged by ID.

import { getCountryPack, isSupportedCountry } from "@laganda/country-packs";
import type { PostingRole } from "@laganda/shared";

import type { PostingInput } from "../accounting/index.ts";
import type { ClaimRow } from "./expenses.repository.ts";

/** The voucher series "Utlägg" (P3.5 decision 7). */
export const CLAIM_SERIES = "D";

export type PostingLine = PostingInput["lines"][number];

/** What a cost category says about its account (from the cash desks module). */
export interface CostCategory {
  accountNumber: string | null;
  postingRole: PostingRole | null;
  vatCode: string;
}

/**
 * The claim's costs (debit) by account, VAT split out where the claimant
 * gave it, on its cost centre and its project (the VAT on neither).
 */
export function costLines(
  claim: Pick<ClaimRow, "lines" | "projectId">,
  categories: ReadonlyMap<string, CostCategory>,
  country: string,
  costCentreId: string | null,
): PostingLine[] {
  const vatCodes = isSupportedCountry(country) ? getCountryPack(country).accounting.vatCodes : [];
  const { projectId } = claim;
  return claim.lines.flatMap((line): PostingLine[] => {
    if (line.amountMinor === 0) return [];
    if (line.kind === "drive") {
      return [{ role: "mileage", amountMinor: line.amountMinor, costCentreId, projectId }];
    }
    const category = line.categoryId ? categories.get(line.categoryId) : undefined;
    const target = category?.accountNumber
      ? { accountNumber: category.accountNumber }
      : { role: category?.postingRole ?? ("cash_desk_costs" as const) };
    const code = vatCodes.find((v) => v.code === category?.vatCode);
    // VAT is only deducted when the claimant gave it and the category has input VAT.
    if (line.vatMinor > 0 && code?.kind === "input" && code.vatRole) {
      return [
        {
          ...target,
          amountMinor: line.amountMinor - line.vatMinor,
          vatCode: code.code,
          costCentreId,
          projectId,
        },
        { role: code.vatRole as PostingRole, amountMinor: line.vatMinor, vatCode: code.code },
      ];
    }
    return [
      {
        ...target,
        amountMinor: line.amountMinor,
        vatCode: code?.kind === "exempt" ? code.code : null,
        costCentreId,
        projectId,
      },
    ];
  });
}

/** Lines to the same account, VAT code, cost centre and project as one. */
export function mergeLines(lines: readonly PostingLine[]): PostingLine[] {
  const merged = new Map<string, PostingLine>();
  for (const line of lines) {
    const key = [
      line.role ?? "",
      line.accountNumber ?? "",
      line.vatCode ?? "",
      line.costCentreId ?? "",
      line.projectId ?? "",
      line.text ?? "",
    ].join("|");
    const before = merged.get(key);
    merged.set(
      key,
      before ? { ...before, amountMinor: before.amountMinor + line.amountMinor } : line,
    );
  }
  return [...merged.values()].filter((l) => l.amountMinor !== 0);
}
