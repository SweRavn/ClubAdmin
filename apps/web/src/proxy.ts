// SPDX-License-Identifier: AGPL-3.0-only
// Runs before every page request: a fresh CSP nonce (Next.js reads it from
// the request's Content-Security-Policy header and adds it to its scripts),
// and the requested path for the server components (returnTo after login,
// the current club).

import { type NextRequest, NextResponse } from "next/server";

import { checkoutOrigins, isTestServer } from "./server/config.ts";
import { PATH_HEADER } from "./server/data.ts";
import {
  isPublicPagePath,
  isPublicReportPath,
  isPublicTrainingPath,
  PUBLIC_PAGE_HEADER,
} from "./server/public-path.ts";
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

/**
 * A club's public page (P3.11, ADR 0077) is the same for everyone: the
 * request's cookies are taken away before anything can read them, so no page
 * under /c/ can know who the visitor is, and the layout is told not to ask.
 * It loads nothing from other addresses, connects nowhere and posts nothing,
 * except the report form (part B). The same for what clubs share with everyone
 * (P3.13, /training), whose search and report form go to this site.
 */
function publicPage(request: NextRequest): NextResponse {
  const csp = contentSecurityPolicy({
    nonce: newNonce(),
    development: process.env.NODE_ENV === "development",
    formActions: [],
    publicPage: true,
    publicForm: isPublicReportPath(request.nextUrl.pathname),
    publicForms: isPublicTrainingPath(request.nextUrl.pathname),
  });
  const requestHeaders = new Headers(request.headers);
  requestHeaders.delete("cookie");
  requestHeaders.delete("authorization");
  requestHeaders.set("content-security-policy", csp);
  requestHeaders.set(PATH_HEADER, `${request.nextUrl.pathname}${request.nextUrl.search}`);
  requestHeaders.set(PUBLIC_PAGE_HEADER, "1");
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("content-security-policy", csp);
  if (isTestServer()) response.headers.set("x-robots-tag", "noindex, nofollow");
  return response;
}

export function proxy(request: NextRequest): NextResponse {
  if (isPublicPagePath(request.nextUrl.pathname)) return publicPage(request);
  // A browser guessing what is opened next (from the address bar): a page
  // here belongs to one moment and opening it chooses its club, so nothing
  // is prepared. The browser then asks as usual when the page is opened.
  if (
    /\bprefetch\b/.test(request.headers.get("sec-purpose") ?? request.headers.get("purpose") ?? "")
  )
    return new NextResponse(null, { status: 503, headers: { "cache-control": "no-store" } });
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
  // Only this file says that a page is public.
  requestHeaders.delete(PUBLIC_PAGE_HEADER);
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("content-security-policy", csp);
  if (isTestServer()) response.headers.set("x-robots-tag", "noindex, nofollow");
  return response;
}

export const config = {
  matcher: [
    // Every request for a club's public pages, prefetches too: their cookies are taken away.
    { source: "/c/:path*" },
    { source: "/training/:path*" },
    // Pages only: not the API proxy or static files. No request is left out: one without
    // the path header would be shown as the start page, with its menu.
    "/((?!api/|_next/static|_next/image|favicon.ico|robots.txt).*)",
    // Public pages always: the server must know that the page is public
    // before anything asks for the session (src/server/help-path.ts).
    "/help/:path*",
  ],
};
