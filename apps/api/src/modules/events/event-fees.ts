// SPDX-License-Identifier: AGPL-3.0-only
// An event's fee (P3.6, ADR 0064): the payments module registers a handler
// here, so a confirmed place gets a payment request in the registration's
// own transaction without the events module depending on payments (the
// payments module depends on events). Without a handler nothing is charged.

import type { Tx } from "@clubadmin/db";
import type { PaymentRequestStatus } from "@clubadmin/shared";

import type { EventRow, RegistrationRow } from "./events.repository.ts";

/** Where a registration's fee stands, for the event page. */
export interface RegistrationFee {
  requestId: string;
  status: PaymentRequestStatus;
  /** An attempt is under way. */
  pending: boolean;
  amountMinor: number;
  currency: string;
  personId: string;
  payerPersonId: string | null;
}

export interface EventFeeHandler {
  /** A registration's place changed (in the change's transaction, the event locked). */
  placeChanged(tx: Tx, event: EventRow, registration: RegistrationRow): Promise<void>;
  /**
   * The fee was set, changed or removed, or the event was cancelled (its
   * fee then counts as removed); `confirmed` are the places that pay.
   */
  feeChanged(
    tx: Tx,
    event: EventRow,
    before: { priceMinor: number | null; currency: string | null },
    confirmed: readonly RegistrationRow[],
  ): Promise<void>;
  /** The latest request of each registration, by registration ID. */
  feesOf(tx: Tx, registrationIds: readonly string[]): Promise<Map<string, RegistrationFee>>;
}
