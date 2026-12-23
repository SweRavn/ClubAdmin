// SPDX-License-Identifier: AGPL-3.0-only
// Counters the security alerts are built on (S.3, docs/ncsc.md, measure 1;
// infra/docker/observability/alerts.yml): how often each kind of audit event
// is written and how often the API refuses a request. Action and problem
// names only: never a club, a person, an address or a path.

import { type Counter, metrics } from "@opentelemetry/api";

// Made at the first use: a meter fetched before telemetry starts counts nothing.
let auditEvents: Counter | undefined;
let refusals: Counter | undefined;

/** An audit event was written. A transaction that is rolled back later still counts. */
export function countAuditEvent(action: string, count = 1): void {
  auditEvents ??= metrics.getMeter("laganda").createCounter("laganda.audit.events", {
    description: "Audit events written, by action",
  });
  auditEvents.add(count, { action });
}

/** The API refused a request; `problem` is the problem's slug, or `row-security`. */
export function countRefusal(problem: string): void {
  refusals ??= metrics.getMeter("laganda").createCounter("laganda.refusals", {
    description:
      "Requests refused (unauthorized, forbidden, not-found, rate limits, row-security), by reason",
  });
  refusals.add(1, { problem });
}
