// SPDX-License-Identifier: AGPL-3.0-only
// Runs before every page request: a fresh CSP nonce (Next.js reads it from
// the request's Content-Security-Policy header and adds it to its scripts),
// and the requested path for the server components (returnTo after login,
// the current club).

import { type NextRequest, NextResponse } from "next/server";

import { checkoutOrigins, isTestServer } from "./server/config.ts";
import { PATH_HEADER } from "./server/data.ts";
import { contentSecurityPolicy, newNonce } from "./server/security-headers.ts";

/**
 * The WebSocket origins of the chat's real-time connection (P2.1): the
 * site's own (the connection goes there since P2.7b; some browsers do not
 * count wss: as 'self') and the API's.
 */
export const realtimeOrigins = (): string[] =>
  [process.env.PUBLIC_WEB_URL, process.env.PUBLIC_API_URL].flatMap((url) => {
    try {
      if (!url) return [];
      const origin = new URL(url);
      origin.protocol = origin.protocol === "http:" ? "ws:" : "wss:";
      return [origin.origin];
    } catch {
      return [];
    }
  });

/**
 * The object storage's public origin: profile pictures (P3.3) and spoken
 * match notes (P3.22) are pre-signed links to it.
 */
export const storageOrigins = (): string[] =>
  [process.env.S3_PUBLIC_ENDPOINT ?? process.env.S3_ENDPOINT].flatMap((url) => {
    try {
      return url ? [new URL(url).origin] : [];
    } catch {
      return [];
    }
  });

const formActions = (): string[] => {
  const issuer = process.env.AUTH_ISSUER;
  try {
    return issuer ? [new URL(issuer).origin] : [];
  } catch {
    return [];
  }
};

export function proxy(request: NextRequest): NextResponse {
  const csp = contentSecurityPolicy({
    nonce: newNonce(),
    development: process.env.NODE_ENV === "development",
    formActions: [...formActions(), ...checkoutOrigins()],
    connectSources: realtimeOrigins(),
    imageSources: storageOrigins(),
    mediaSources: storageOrigins(),
  });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("content-security-policy", csp);
  requestHeaders.set(PATH_HEADER, `${request.nextUrl.pathname}${request.nextUrl.search}`);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("content-security-policy", csp);
  if (isTestServer()) response.headers.set("x-robots-tag", "noindex, nofollow");
  return response;
}

export const config = {
  matcher: [
    {
      // Pages only: not the API proxy, static files or prefetches.
      source: "/((?!api/|_next/static|_next/image|favicon.ico|robots.txt).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
