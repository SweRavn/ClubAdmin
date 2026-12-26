// SPDX-License-Identifier: AGPL-3.0-only
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import robots from "../app/robots.ts";
import { config, proxy } from "../proxy.ts";
import { isPublicPagePath, PUBLIC_PAGE_HEADER, publicPath } from "./public-path.ts";
import { themeClass, themeHref, themeStylesheet } from "./public-theme.ts";

vi.mock("next/headers", () => ({ headers: vi.fn(), cookies: vi.fn() }));
afterEach(() => vi.unstubAllEnvs());

/** What the page's server components get to see of a request. */
function forwarded(path: string, headers: Record<string, string> = {}) {
  const response = proxy(new NextRequest(`https://laganda.example${path}`, { headers }));
  const names = (response.headers.get("x-middleware-override-headers") ?? "").split(",");
  return {
    response,
    request: new Map(
      names.map((n) => [n, response.headers.get(`x-middleware-request-${n}`)] as const),
    ),
  };
}

describe("the proxy and the public pages", () => {
  const session = { cookie: "__Host-ca-session=secret; ca-tz=Europe%2FStockholm" };

  it("takes the cookies away before a public page can read them, and sets none", () => {
    for (const path of ["/c/strandvikens-vk", "/c/strandvikens-vk/teams/f2017/squad", "/c"]) {
      const { request, response } = forwarded(path, { ...session, authorization: "Bearer x" });
      expect(request.has("cookie"), path).toBe(false);
      expect(request.has("authorization"), path).toBe(false);
      expect(request.get(PUBLIC_PAGE_HEADER)).toBe("1");
      expect(response.headers.get("set-cookie")).toBeNull();
    }
  });

  it("leaves the member pages as they were, whatever the browser says", () => {
    for (const path of ["/", "/clubs/x", "/calendar", "/c-other"]) {
      const { request } = forwarded(path, { ...session, [PUBLIC_PAGE_HEADER]: "1" });
      expect(request.get("cookie"), path).toBe(session.cookie);
      expect(request.has(PUBLIC_PAGE_HEADER), path).toBe(false);
    }
  });

  it("prepares no page of a member that nobody has opened, and leaves no request out", () => {
    const speculative = { ...session, "sec-purpose": "prefetch;prerender" };
    expect(forwarded("/me", speculative).response.status).toBe(503);
    expect(forwarded("/", { ...session, purpose: "prefetch" }).response.status).toBe(503);
    expect(forwarded("/c/strandvikens-vk", speculative).response.status).toBe(200);
    expect(forwarded("/me", session).response.status).toBe(200);
    // A page left out of the matcher would be shown as the start page.
    expect(config.matcher.some((m) => typeof m === "object" && "missing" in m)).toBe(false);
  });

  it("a public page loads from this site only, connects nowhere and posts nothing", () => {
    vi.stubEnv("S3_PUBLIC_ENDPOINT", "https://files.example");
    vi.stubEnv("NODE_ENV", "production");
    const csp = forwarded("/c/svk").response.headers.get("content-security-policy")!;
    expect(csp).toContain("img-src 'self';");
    expect(csp).toContain("connect-src 'none'");
    expect(csp).toContain("form-action 'none'");
    expect(csp).not.toContain("files.example");
    expect(forwarded("/me").response.headers.get("content-security-policy")).toContain(
      "files.example",
    );
  });

  it("only the report form may post, and only to this site", () => {
    vi.stubEnv("NODE_ENV", "production");
    const csp = (path: string) =>
      forwarded(path).response.headers.get("content-security-policy")!.split("; ");
    expect(csp("/c/svk/report")).toContain("form-action 'self'");
    expect(csp("/c/svk/report")).toContain("connect-src 'none'");
    for (const path of ["/c/svk/news", "/c/svk/news/report", "/c/report", "/c/svk/report/send"]) {
      expect(csp(path), path).toContain("form-action 'none'");
    }
  });

  it("shared training content is read without cookies too, and only a report is posted", () => {
    for (const path of ["/training", "/training/pass-0a1b2c3d", "/training/pass-0a1b2c3d/report"]) {
      const { request, response } = forwarded(path, session);
      expect(request.has("cookie"), path).toBe(false);
      expect(request.get(PUBLIC_PAGE_HEADER), path).toBe("1");
      expect(response.headers.get("set-cookie"), path).toBeNull();
      const csp = response.headers.get("content-security-policy")!;
      expect(csp, path).toContain("img-src 'self'");
      expect(csp, path).toContain("form-action 'self'");
    }
    expect(forwarded("/training-other", session).request.has("cookie")).toBe(true);
  });

  it("runs for prefetches of public pages too", () => {
    expect(config.matcher[0]).toEqual({ source: "/c/:path*" });
    expect(isPublicPagePath("/clubs")).toBe(false);
    expect(publicPath("svk", "teams/f2017")).toBe("/c/svk/teams/f2017");
  });
});

describe("the colours' stylesheet", () => {
  it("holds computed colours, and nothing for another address", () => {
    const colours = { primary: "#0b4f9c", accent: "#ffd200" };
    expect(themeHref(colours)).toBe("/public-theme/0b4f9c-ffd200.css");
    const css = themeStylesheet("0b4f9c-ffd200.css")!;
    expect(css.startsWith(`.${themeClass(colours)}{`)).toBe(true);
    expect(css).toContain("--pp-primary:#0b4f9c");
    // The yellow is made darker, to be seen on white.
    expect(css).not.toContain("--pp-line:#ffd200");
    for (const bad of ["red.css", "0b4f9c-ffd200.css;x", "0B4F9C-FFD200.css", "0b4f9c.css", ""]) {
      expect(themeStylesheet(bad), bad).toBeNull();
    }
  });
});

describe("robots.txt", () => {
  it("refuses collectors of training data and leaves the public pages to the others", () => {
    const { rules } = robots();
    const [collectors, everyone] = rules as { userAgent: string | string[]; disallow: string[] }[];
    expect(collectors).toMatchObject({ disallow: "/" });
    expect(collectors!.userAgent).toContain("GPTBot");
    expect(everyone!.disallow.some((d) => "/c/svk/teams/f2017/squad".startsWith(d))).toBe(false);
  });
});
