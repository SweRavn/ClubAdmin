// SPDX-License-Identifier: AGPL-3.0-only
// Content Security Policy and other security headers (docs/security.md,
// "Application hardening"). Pages get a fresh nonce per request from the
// proxy (src/proxy.ts); Next.js puts it on its own scripts. No inline
// scripts or styles without the nonce, no eval (except `next dev`), no
// framing, and Trusted Types for DOM script sinks (production; `next dev`
// evaluates code for hot reloading, which Trusted Types would block).

export interface CspOptions {
  nonce: string;
  /**
   * `next dev` only: eval and inline styles for React's error overlay and hot
   * reloading. Production never has them (tested against the production build).
   */
  development: boolean;
  /** Origins forms may submit or redirect to besides this site (the identity provider's logout). */
  formActions: readonly string[];
  /** Origins scripts may connect to besides this site (the chat's WebSocket on the API, P2.1). */
  connectSources?: readonly string[];
  /** Origins images may load from besides this site (profile pictures' pre-signed links, P3.3). */
  imageSources?: readonly string[];
  /** Origins sound may play from besides this site (spoken match notes' pre-signed links, P3.22). */
  mediaSources?: readonly string[];
  /** A club's public page (P3.11): images from this site only, no connections, no forms. */
  publicPage?: boolean;
  /** Its one form, "Anmäl innehåll" (part B): it posts to this site. */
  publicForm?: boolean;
  /** A public page with a form or a live search of its own (P3.13): both to this site only. */
  publicForms?: boolean;
}

export function contentSecurityPolicy({
  nonce,
  development,
  formActions,
  connectSources = [],
  imageSources = [],
  mediaSources = [],
  publicPage = false,
  publicForm = false,
  publicForms = false,
}: CspOptions): string {
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": [
      "'self'",
      `'nonce-${nonce}'`,
      "'strict-dynamic'",
      ...(development ? ["'unsafe-eval'"] : []),
    ],
    // `next dev` injects its error overlay's styles without a nonce.
    "style-src": ["'self'", ...(development ? ["'unsafe-inline'"] : [`'nonce-${nonce}'`])],
    "img-src": ["'self'", "data:", "blob:", ...imageSources],
    "media-src": ["'self'", ...mediaSources],
    "font-src": ["'self'"],
    "connect-src": ["'self'", ...connectSources, ...(development ? ["ws:", "wss:"] : [])],
    "object-src": ["'none'"],
    "base-uri": ["'none'"],
    "form-action": ["'self'", ...formActions],
    "frame-ancestors": ["'none'"],
    "manifest-src": ["'self'"],
    "worker-src": ["'self'"],
    "upgrade-insecure-requests": [],
  };
  if (publicPage) {
    directives["img-src"] = ["'self'"];
    directives["media-src"] = ["'none'"];
    if (!publicForms) {
      directives["connect-src"] = development ? ["'self'", "ws:", "wss:"] : ["'none'"];
      directives["form-action"] = [publicForm ? "'self'" : "'none'"];
    }
    directives["worker-src"] = ["'none'"];
    directives["manifest-src"] = ["'none'"];
  }
  if (!development) {
    // DOM script sinks (innerHTML, script.src, eval) only through these
    // policies: Next.js and its bundler's chunk loader, and, on signed-in
    // pages, the text editor (ADR 0088), which reads pasted rich text in a
    // document of its own that runs no scripts and fetches nothing.
    directives["require-trusted-types-for"] = ["'script'"];
    directives["trusted-types"] = [
      "nextjs",
      "nextjs#bundler",
      ...(publicPage ? [] : ["ProseMirrorClipboard"]),
      "'allow-duplicates'",
    ];
  }
  return Object.entries(directives)
    .map(([name, values]) => [name, ...values].join(" "))
    .join("; ");
}

/** Headers on every response (also static files and route handlers). */
export const SECURITY_HEADERS: readonly { key: string; value: string }[] = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
  { key: "Cross-Origin-Resource-Policy", value: "same-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
  },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
];

/** A random nonce (128 bits, base64). */
export function newNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Buffer.from(bytes).toString("base64");
}
