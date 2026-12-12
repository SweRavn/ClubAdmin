// SPDX-License-Identifier: AGPL-3.0-only
// Shared parts of the fee screens (P3.7, ADR 0065): an invoice's state in
// words and whether it can still be paid. Amounts through `useMoney`.

import { enumKey } from "@clubadmin/i18n";
import { useTranslations } from "use-intl";

import type { FeeInvoiceSummary } from "../api/queries.ts";

/** Can the payer still pay it (something left, not credited)? */
export const payable = (i: Pick<FeeInvoiceSummary, "kind" | "status" | "balanceMinor">) =>
  i.kind === "invoice" && i.status !== "credited" && i.balanceMinor > 0;

/** "Förfallen", "Delvis betald", ... (overdue before the stored status). */
export function useInvoiceStateText() {
  const t = useTranslations();
  return (i: Pick<FeeInvoiceSummary, "kind" | "status" | "overdue">): string => {
    if (i.kind === "credit_note") return t("fees.creditNote");
    if (i.overdue) return t("fees.overdue");
    return t(enumKey("fees.status", i.status));
  };
}
