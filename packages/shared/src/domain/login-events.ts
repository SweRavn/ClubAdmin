// SPDX-License-Identifier: AGPL-3.0-only
// The login events Zitadel tells the API about (S.3, docs/ncsc.md, measure
// 1): counted for the alerts, never stored. infra/zitadel/laganda.json lists
// the same events (`loginEvents.events`; a test compares them).

/** Where Zitadel's Actions v2 target calls the API (through Caddy's internal port only). */
export const LOGIN_EVENTS_PATH = "/internal/zitadel/login-events";

export const LOGIN_EVENT_KINDS = [
  "password_failed",
  "second_factor_failed",
  "locked",
  "second_factor_removed",
] as const;
export type LoginEventKind = (typeof LOGIN_EVENT_KINDS)[number];

/** Zitadel's event types and what they count as. */
export const ZITADEL_LOGIN_EVENTS: Readonly<Record<string, LoginEventKind>> = {
  "user.human.password.check.failed": "password_failed",
  "user.human.mfa.otp.check.failed": "second_factor_failed",
  "user.human.mfa.otp.sms.check.failed": "second_factor_failed",
  "user.human.mfa.otp.email.check.failed": "second_factor_failed",
  "user.human.mfa.u2f.token.check.failed": "second_factor_failed",
  "user.human.passwordless.token.check.failed": "second_factor_failed",
  "user.locked": "locked",
  "user.human.mfa.otp.removed": "second_factor_removed",
  "user.human.mfa.u2f.token.removed": "second_factor_removed",
  "user.human.passwordless.token.removed": "second_factor_removed",
};
