// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from "node:fs";

import { buildHelp, readHelp } from "@laganda/help/build";
import { afterEach, describe, expect, it, vi } from "vitest";

// Built here, so that the test needs no build before it.
vi.mock("@laganda/help/built", () => ({ default: buildHelp(readHelp()) }));

import { helpFile, helpPage } from "./help.ts";
import { helpLocaleInPath, isHelpPath } from "./help-path.ts";

const get = (locale: string, file: string, headers: Record<string, string> = {}) =>
  helpFile(new Request("https://x.example/", { headers }), locale, file);

afterEach(() => vi.unstubAllEnvs());

describe("the help as JSON", () => {
  it("is cacheable, sets no cookie and stays out of search results", async () => {
    const res = get("sv", "take-attendance");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toContain("public");
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("x-robots-tag")).toBe("noindex");
    expect(await res.json()).toMatchObject({ id: "take-attendance", locale: "sv" });
    expect(await get("nb", "index").json()).toMatchObject({ locale: "nb" });
  });

  it("answers 304 to its ETag", async () => {
    const etag = get("sv", "chat").headers.get("etag")!;
    expect(etag).toMatch(/^"[\w-]{27}"$/);
    const again = get("sv", "chat", { "if-none-match": `"other", W/${etag}` });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe("");
    expect(get("en", "chat", { "if-none-match": etag }).status).toBe(200);
  });

  it("answers 404 to anything else", () => {
    for (const [locale, file] of [
      ["sv", "nowhere"],
      ["de", "chat"],
      ["sv", "constructor"],
      ["sv", "../chat"],
    ] as const) {
      expect(get(locale, file).status, `${locale}/${file}`).toBe(404);
    }
  });

  it("names the product as the installation does", async () => {
    expect(await get("sv", "roles").text()).not.toContain("{product}");
    vi.stubEnv("PRODUCT_NAME", "Testklubben");
    vi.resetModules();
    const fresh = await import("./help.ts");
    expect(JSON.stringify(fresh.helpPage("sv", "roles"))).toContain("Testklubben bestämmer");
    expect(helpPage("sv", "nowhere")).toBeNull();
  });
});

describe("public pages", () => {
  it.each([
    ["/help", true],
    ["/help/sv/chat?x=1", true],
    ["/help?x=/clubs", true],
    ["/helpers", false],
    ["/", false],
    ["/clubs/1/help", false],
    ["/?returnTo=/help/sv", false],
    ["/clubs/1#/help", false],
  ])("%s: %s", (path, expected) => {
    expect(isHelpPath(path)).toBe(expected);
  });

  it("take their language from the address", () => {
    expect(helpLocaleInPath("/help/nb/chat")).toBe("nb");
    expect(helpLocaleInPath("/help/sv?x")).toBe("sv");
    expect(helpLocaleInPath("/help/chat")).toBeNull();
    expect(helpLocaleInPath("/clubs/sv")).toBeNull();
  });

  it("never ask for a login or for anything about the reader on the server", () => {
    // The whole help: its routes, their components and the texts' source.
    const files = [
      "../app/help/page.tsx",
      "../app/help/[locale]/page.tsx",
      "../app/help/[locale]/[page]/page.tsx",
      "../app/help-files/[locale]/[file]/route.ts",
      "../components/help/blocks.tsx",
      "../components/help/frame.tsx",
      "../components/help/metadata.ts",
      "../components/help/page-details.tsx",
      "./help.ts",
    ];
    for (const file of files) {
      const source = readFileSync(new URL(file, import.meta.url), "utf8");
      expect(source, file).not.toMatch(
        /server\/(data|sessions|context|session-store)|next\/headers/,
      );
    }
  });
});
