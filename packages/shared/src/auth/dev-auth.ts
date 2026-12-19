// SPDX-License-Identifier: AGPL-3.0-only
// DEV_AUTH (docs/seed-data.md): log in as any person without the identity
// provider. Tokens are signed with a shared development key. Allowed only in
// development on a self-hosted deployment, or on a load-test stack
// (LOAD_TEST=true, P3.16) whose URLs are not public; the API and the web app
// refuse to start otherwise.

export const DEV_AUTH_ISSUER = "clubadmin-dev";
export const DEV_AUTH_AUDIENCE = "clubadmin-api";
/** Subject prefix of development tokens: `dev:<personId>`. */
export const DEV_AUTH_SUBJECT_PREFIX = "dev:";
/** Client (`azp`) of development tokens minted for the mobile app (POST /dev/tokens). */
export const DEV_AUTH_MOBILE_CLIENT = "clubadmin-dev-mobile";

export interface DevAuthSettings {
  DEV_AUTH: boolean;
  NODE_ENV: string;
  DEPLOYMENT_MODE: string;
  /**
   * A load-test stack (P3.16): DEV_AUTH in production, so the load tests
   * measure the API and not the identity provider. Only with URLs that are
   * not public (see `isPrivateUrl`).
   */
  LOAD_TEST?: boolean | undefined;
  PUBLIC_WEB_URL?: string | undefined;
  PUBLIC_API_URL?: string | undefined;
}

/** Why DEV_AUTH must not be on with these settings, or null if it is allowed (or off). */
export function devAuthViolation(settings: DevAuthSettings): string | null {
  if (settings.LOAD_TEST && settings.NODE_ENV === "development")
    return "LOAD_TEST=true is for a production stack (NODE_ENV=production)";
  if (settings.DEPLOYMENT_MODE === "hosted") {
    if (settings.LOAD_TEST) return "LOAD_TEST=true is not allowed with DEPLOYMENT_MODE=hosted";
    if (settings.DEV_AUTH) return "DEV_AUTH=true is not allowed with DEPLOYMENT_MODE=hosted";
  }
  if (settings.LOAD_TEST) {
    const urls = [settings.PUBLIC_WEB_URL, settings.PUBLIC_API_URL].filter(
      (url): url is string => typeof url === "string",
    );
    if (urls.length === 0) return "LOAD_TEST=true needs PUBLIC_WEB_URL or PUBLIC_API_URL";
    const open = urls.find((url) => !isPrivateUrl(url));
    if (open) return `LOAD_TEST=true is refused with a public URL (${open})`;
  }
  if (!settings.DEV_AUTH) return null;
  if (settings.NODE_ENV !== "development" && !settings.LOAD_TEST) {
    return `DEV_AUTH=true requires NODE_ENV=development or LOAD_TEST=true (is ${settings.NODE_ENV})`;
  }
  return null;
}

/** Names that never resolve on the public internet (RFC 2606, RFC 6761, RFC 8375). */
const PRIVATE_SUFFIXES = [".localhost", ".test", ".internal", ".invalid", ".example", ".home.arpa"];

/**
 * A URL whose host is not reachable from the public internet: localhost, a
 * reserved name, or a loopback, private or link-local IP address. Used to
 * keep LOAD_TEST (anyone may log in as anyone) off real installations.
 */
export function isPrivateUrl(value: string): boolean {
  let host: string;
  try {
    host = new URL(value).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (host.startsWith("[") && host.endsWith("]")) host = host.slice(1, -1);
  if (host === "localhost" || PRIVATE_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return (
      a === 10 ||
      a === 127 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  if (host.includes(":")) {
    return host === "::1" || /^f[cd][0-9a-f]{2}:/.test(host) || /^fe[89ab][0-9a-f]:/.test(host);
  }
  return false;
}

export const LOAD_TEST_WARNING =
  "LOAD_TEST is enabled: DEV_AUTH in production for load tests. Never on a machine with real members.";

export const DEV_AUTH_WARNING =
  "DEV_AUTH is enabled: anyone who can reach this server can log in as any person. Development only.";
