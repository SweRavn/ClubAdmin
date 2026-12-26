// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { contentSecurityPolicy, newNonce, SECURITY_HEADERS } from "./security-headers.ts";

const directives = (policy: string) =>
  new Map(
    policy.split("; ").map((d) => {
      const [name = "", ...values] = d.split(" ");
      return [name, values] as const;
    }),
  );

describe("content security policy", () => {
  const nonce = newNonce();
  const production = directives(
    contentSecurityPolicy({ nonce, development: false, formActions: ["https://auth.example"] }),
  );

  it("allows scripts and styles only with the request's nonce, never inline or eval", () => {
    expect(production.get("script-src")).toEqual([
      "'self'",
      `'nonce-${nonce}'`,
      "'strict-dynamic'",
    ]);
    expect(production.get("style-src")).toEqual(["'self'", `'nonce-${nonce}'`]);
    for (const values of production.values()) {
      expect(values).not.toContain("'unsafe-inline'");
      expect(values).not.toContain("'unsafe-eval'");
    }
  });

  it("forbids framing, plugins and base changes; enforces Trusted Types", () => {
    expect(production.get("frame-ancestors")).toEqual(["'none'"]);
    expect(production.get("object-src")).toEqual(["'none'"]);
    expect(production.get("base-uri")).toEqual(["'none'"]);
    expect(production.get("form-action")).toEqual(["'self'", "https://auth.example"]);
    expect(production.get("require-trusted-types-for")).toEqual(["'script'"]);
  });

  it("lets the text editor read what is pasted on signed-in pages only (ADR 0088)", () => {
    expect(production.get("trusted-types")).toContain("ProseMirrorClipboard");
    const open = directives(
      contentSecurityPolicy({ nonce, development: false, formActions: [], publicPage: true }),
    );
    expect(open.get("trusted-types")).toEqual(["nextjs", "nextjs#bundler", "'allow-duplicates'"]);
  });

  it("relaxes only next dev (eval and the error overlay's styles), never inline scripts", () => {
    const dev = directives(contentSecurityPolicy({ nonce, development: true, formActions: [] }));
    expect(dev.get("script-src")).toContain("'unsafe-eval'");
    expect(dev.get("script-src")).not.toContain("'unsafe-inline'");
    expect(dev.get("style-src")).toContain("'unsafe-inline'");
    expect(dev.has("require-trusted-types-for")).toBe(false);
  });

  it("uses a fresh 128-bit nonce", () => {
    expect(Buffer.from(nonce, "base64")).toHaveLength(16);
    expect(newNonce()).not.toBe(nonce);
  });

  it("sets the other security headers", () => {
    const names = SECURITY_HEADERS.map((h) => h.key);
    expect(names).toEqual(
      expect.arrayContaining(["X-Frame-Options", "X-Content-Type-Options", "Referrer-Policy"]),
    );
  });
});

describe("the chat's WebSocket (P2.1)", () => {
  it("lets scripts connect to the API's WebSocket origin only", () => {
    const csp = contentSecurityPolicy({
      nonce: "n",
      development: false,
      formActions: [],
      connectSources: ["wss://api.example"],
    });
    expect(csp).toContain("connect-src 'self' wss://api.example;");
  });
});

describe("profile pictures (P3.3)", () => {
  it("lets images load from the object storage's origin only", () => {
    const csp = contentSecurityPolicy({
      nonce: "n",
      development: false,
      formActions: [],
      imageSources: ["https://s3.example"],
      mediaSources: ["https://s3.example"],
    });
    expect(csp).toContain("img-src 'self' data: blob: https://s3.example;");
    expect(csp).toContain("media-src 'self' https://s3.example;");
  });
});
