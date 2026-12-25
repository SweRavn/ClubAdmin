// SPDX-License-Identifier: AGPL-3.0-only
// Where to go after login or logout. Only paths on this site are accepted,
// so the parameter cannot be used as an open redirect.

import { isUuid } from "@laganda/shared";

export function safeReturnTo(value: string | null | undefined, fallback = "/"): string {
  if (!value) return fallback;
  // A single leading slash, no scheme-relative (//host) or backslash tricks, no control characters.
  // eslint-disable-next-line no-control-regex -- refusing control characters is the point
  if (!/^\/(?![/\\])/.test(value) || /[\\\u0000-\u001f\u007f]/.test(value)) return fallback;
  try {
    const url = new URL(value, "https://internal.invalid");
    if (url.origin !== "https://internal.invalid") return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}

/**
 * A new login although there is one, for what needs a recent one, and then on
 * to `returnTo`. In development (DEV_AUTH) by the login page, which has the
 * personas, with the second factor these pages ask for as well.
 */
export function loginAgainPath(returnTo: string, devAuth: boolean): string {
  const query = new URLSearchParams({ reauthenticate: "1", returnTo: safeReturnTo(returnTo) });
  if (!devAuth) return `/auth/login/start?${query}`;
  query.set("mfa", "1");
  return `/login?${query}`;
}

/** Back to `page` when a download there needs a recent login; DownloadNow goes on with it. */
export const downloadAgain = (page: string, id: string) => `${page}?download=${id}`;

/** A search parameter that is one ID, or null. */
export const idParam = (value: string | string[] | undefined): string | null =>
  typeof value === "string" && isUuid(value) ? value : null;
