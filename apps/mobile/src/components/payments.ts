// SPDX-License-Identifier: AGPL-3.0-only
// Shared parts of the payment screens (P3.6): amounts formatted for the
// locale in the request's currency, and a request's state in words.

import { enumKey } from "@clubadmin/i18n";
import { useFormatter, useTranslations } from "use-intl";

import type { PaymentRequest } from "../api/queries.ts";

/** Amounts in minor units of a currency, formatted for the locale. */
export function useMoney() {
  const format = useFormatter();
  return (minor: number, currency: string) =>
    format.number(minor / 100, { style: "currency", currency });
}

/**
 * A request's title: a team cash desk's contribution (P3.8) says so
 * ("Lagkassa F2017: Cup i Göteborg"); others are their description.
 */
export function usePaymentTitle() {
  const t = useTranslations();
  return (r: Pick<PaymentRequest, "purpose" | "description">): string =>
    r.purpose === "cash_desk_contribution"
      ? t("cashDesks.contributionRequest", { description: r.description })
      : r.description;
}

/** What a request's latest attempt says, or the request's own status. */
export function usePaymentStateText() {
  const t = useTranslations();
  return (r: Pick<PaymentRequest, "status" | "payment">): string =>
    r.status === "open" && r.payment && r.payment.status !== "paid"
      ? t(enumKey("payments.attempt", r.payment.status))
      : t(enumKey("payments.status", r.status));
}
