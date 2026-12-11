// SPDX-License-Identifier: AGPL-3.0-only
// Public interface of the payments module (P3.6, ADR 0064): event fees as
// payment requests, attempts through payment plugins, refunds and the job
// that asks providers about pending attempts.
export { PaymentsModule } from "./payments.module.ts";
export { PAYMENT_PERSON_REFERENCES } from "./payments.references.ts";
export type { RequestRow as PaymentRequestRow } from "./payments.repository.ts";
export {
  type PaymentPurposeHandler,
  PaymentsService,
  type PurposeRequestInput,
} from "./payments.service.ts";
