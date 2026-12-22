// SPDX-License-Identifier: AGPL-3.0-only
// The breached-password check (S.1 part A, ADR 0005): what our API, `pnpm
// auth:configure` and the login UI's build agree on.

/** Where Zitadel's Actions v2 target calls the API (through Caddy's internal port only). */
export const PASSWORD_CHECK_PATH = "/internal/zitadel/password-check";

/**
 * Starts the refusal Zitadel forwards to its caller. The login UI recognises
 * it and shows its own translated text (infra/zitadel/login-image/patch.mjs);
 * other callers (Zitadel's console) see the English sentence after it.
 */
export const PASSWORD_BREACHED = "password_breached";
