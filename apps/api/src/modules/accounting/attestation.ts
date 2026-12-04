// SPDX-License-Identifier: AGPL-3.0-only
// Attestation of vouchers (P3.5, ADR 0063 decision 17): prepared, not built.
// Every posting asks the gate first; with the club's attestation `off` (the
// only mode today) it lets everything through. Full attestation adds modes
// and rules here (by amount, account, cost centre or series; never one's
// own voucher; two attesters over a limit), the `submitted` and `attested`
// statuses and their queue, without changing the posting code's callers.
import type { AttestationSettings } from "@clubadmin/shared";

import { DomainError } from "../../platform/domain/domain-error.ts";

export interface AttestationCheck {
  settings: AttestationSettings;
  voucher: {
    id: string;
    totalMinor: number;
    /** Automatic postings name their source (they are attested in their own flow, e.g. claims). */
    source: string | null;
    registeredByPersonId: string | null;
  };
  /** Who posts it now. */
  posterPersonId: string | null;
}

export interface AttestationGate {
  /** Throws `voucher_needs_attestation` when the voucher may not be posted yet. */
  assertMayPost(check: AttestationCheck): void;
}

export const attestationGate: AttestationGate = {
  assertMayPost(check) {
    switch (check.settings.mode) {
      case "off":
        return;
      default: {
        // A mode this build does not know (a newer setting): refuse rather than post unattested.
        const unknown: never = check.settings.mode;
        void unknown;
        throw new DomainError("voucher_needs_attestation");
      }
    }
  },
};
