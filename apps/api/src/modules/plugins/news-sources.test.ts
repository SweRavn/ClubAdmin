// SPDX-License-Identifier: AGPL-3.0-only
/* eslint-disable @typescript-eslint/require-await -- fake sites and plugins answer at once */
// News sources on the host (plugin API 1.2.0, P3.19 part A): the installed
// sources, a fetch with a neutral context (no club, no secrets, no state)
// through the restricted HTTP client, items checked against the contract
// (invalid ones dropped, the rest kept), failures contained as
// `plugin_unavailable`, and logs with keys and counts only. No database:
// news sources never touch it.

import type { Database } from "@clubadmin/db";
import {
  definePlugin,
  type NewsItem,
  type Plugin,
  type PluginContext,
  type PluginHttpResponse,
} from "@clubadmin/plugin-api";
import { noNifNews } from "@clubadmin/plugin-no-nif-news";
import { seRfNews } from "@clubadmin/plugin-se-rf-news";
import type { Logger } from "@clubadmin/server-kit";
import { describe, expect, it } from "vitest";

import type { FieldEncryption } from "../../platform/crypto/field-encryption.ts";
import { DomainError } from "../../platform/domain/domain-error.ts";
import { BUNDLED_PLUGINS } from "../../plugins.ts";
import type { ClubsService } from "../clubs/index.ts";
import { PluginRegistry } from "./plugins.registry.ts";
import { clubScoped, type HostHttpRequest, PluginsService } from "./plugins.service.ts";

const HOST = "news.example.org";

const item = (i: number, over: Partial<NewsItem> = {}): NewsItem => ({
  guid: `g${i}`,
  title: `Rubrik ${i}`,
  link: `https://${HOST}/a/${i}`,
  publishedAt: "2026-12-07T00:00:00+01:00",
  summary: null,
  categories: [],
  ...over,
});

/** A news plugin whose fetch is given by the test; it records the context it got. */
function fakeNews(fetch: (ctx: PluginContext) => Promise<{ items: unknown[] }>): Plugin {
  return definePlugin({
    manifest: {
      id: "org.example.news",
      version: "1.0.0",
      publisher: "Example",
      licence: "AGPL-3.0-only",
      pluginApi: "^1.2.0",
      capabilities: ["news-source"],
      regions: ["SE"],
      data: [],
      network: [HOST],
      texts: { sv: {}, en: {}, nb: {} },
    },
    newsSources: {
      sources: [
        {
          key: "news",
          country: "SE",
          name: { sv: "Nyheter", en: "News", nb: "Nyheter" },
          url: `https://${HOST}/news`,
        },
      ],
      fetch: fetch as never,
    },
  });
}

function service(
  plugins: Plugin[],
  send: (url: string, init: HostHttpRequest) => Promise<PluginHttpResponse> = async () => ({
    status: 503,
    headers: {},
    body: "",
  }),
) {
  const logs: { level: string; fields: Record<string, unknown>; message: string }[] = [];
  const logger = {
    info: (fields: Record<string, unknown>, message: string) =>
      logs.push({ level: "info", fields, message }),
    warn: (fields: Record<string, unknown>, message: string) =>
      logs.push({ level: "warn", fields, message }),
  } as unknown as Logger;
  const plugins_ = new PluginsService({} as Database, {
    registry: new PluginRegistry(plugins),
    clubs: {} as ClubsService,
    encryption: {} as FieldEncryption,
    logger,
    send,
    timeoutMs: 1_000,
  });
  return { plugins: plugins_, logs };
}

const code = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return "ok";
  } catch (error) {
    return error instanceof DomainError ? error.code : String(error);
  }
};

describe("the installed news sources", () => {
  it("lists the bundled sources of Riksidrottsförbundet and Norges idrettsforbund", () => {
    const { plugins } = service([...BUNDLED_PLUGINS]);
    expect(plugins.newsSources().map((s) => [s.pluginKey, s.source.key, s.source.url])).toEqual([
      ["no.nif.news", "nyheter", "https://www.idrettsforbundet.no/nyheter/"],
      ["se.rf.news", "nyhetsarkiv", "https://www.rf.se/nyhetsarkiv"],
    ]);
  });

  it("are not plugins clubs turn on", () => {
    expect(clubScoped(seRfNews)).toBe(false);
    expect(clubScoped(noNifNews)).toBe(false);
    expect(BUNDLED_PLUGINS.filter(clubScoped).map((p) => p.manifest.id)).not.toContain(
      "se.rf.news",
    );
  });
});

describe("fetching a source", () => {
  it("calls the plugin with a neutral context and the restricted client", async () => {
    const sent: string[] = [];
    const page = `<script>AppRegistry.registerInitialState('12.1',{"articles":[
      {"title":"Nyhet","preamble":"","uri":"/nyhetsarkiv/nyheter/2026-12-07-nyhet","date":"07 dec 2026 15:26"}
    ]});</script>`;
    const { plugins, logs } = service([seRfNews], async (url) => {
      sent.push(url);
      return { status: 200, headers: {}, body: page };
    });
    expect(await plugins.fetchNews("se.rf.news", "nyhetsarkiv")).toEqual([
      {
        guid: "https://www.rf.se/nyhetsarkiv/nyheter/2026-12-07-nyhet",
        title: "Nyhet",
        link: "https://www.rf.se/nyhetsarkiv/nyheter/2026-12-07-nyhet",
        publishedAt: "2026-12-07T15:26:00+01:00",
        summary: null,
        categories: ["Nyheter"],
      },
    ]);
    expect(sent).toEqual(["https://www.rf.se/nyhetsarkiv"]);
    expect(logs).toEqual([
      {
        level: "info",
        message: "news source fetched",
        fields: expect.objectContaining({
          pluginId: "se.rf.news",
          source: "nyhetsarkiv",
          items: 1,
          dropped: 0,
        }) as unknown,
      },
    ]);
  });

  it("gives the plugin no club, configuration, secrets or state", async () => {
    let seen: PluginContext | undefined;
    const { plugins } = service([
      fakeNews(async (ctx) => {
        seen = ctx;
        return { items: [item(1)] };
      }),
    ]);
    await plugins.fetchNews("org.example.news", "news");
    expect(seen?.club).toEqual({
      id: "00000000-0000-0000-0000-000000000000",
      country: "SE",
      timeZone: "UTC",
      locale: "en",
    });
    expect(seen?.config).toEqual({});
    expect(seen?.secrets).toEqual({});
    expect(await seen?.state.get("x")).toBeNull();
    await expect(seen?.state.set("x", 1)).rejects.toThrow();
  });

  it("drops invalid items, keeps the rest, and logs counts only", async () => {
    const { plugins, logs } = service([
      fakeNews(async () => ({
        items: [
          item(1),
          item(2, { link: "https://evil.example.com/a" }),
          item(3, { title: "" }),
          item(4, { summary: "<script>x</script>" }),
          item(1, { title: "Repeated" }),
          { nonsense: true },
          ...Array.from({ length: 60 }, (_, i) => item(100 + i)),
        ],
      })),
    ]);
    const items = await plugins.fetchNews("org.example.news", "news");
    expect(items).toHaveLength(50);
    expect(items[0]?.guid).toBe("g1");
    expect(items[1]?.guid).toBe("g100");
    expect(logs).toHaveLength(1);
    expect(logs[0]?.level).toBe("warn");
    expect(logs[0]?.fields).toMatchObject({
      pluginId: "org.example.news",
      source: "news",
      items: 50,
      dropped: 16,
    });
    expect(JSON.stringify(logs)).not.toMatch(/Rubrik|evil|script/);
  });

  it("contains a failing plugin, a refused host and output outside the contract", async () => {
    const failing = service([
      fakeNews(async () => {
        throw new Error("boom");
      }),
    ]);
    expect(await code(failing.plugins.fetchNews("org.example.news", "news"))).toBe(
      "plugin_unavailable",
    );
    expect(failing.logs[0]?.fields).toMatchObject({ error: "plugin_failed", detail: "Error" });

    const elsewhere = service([
      fakeNews(async (ctx) => {
        await ctx.http.request("https://elsewhere.example.org/");
        return { items: [] };
      }),
    ]);
    expect(await code(elsewhere.plugins.fetchNews("org.example.news", "news"))).toBe(
      "plugin_unavailable",
    );

    const wrongShape = service([fakeNews(async () => ({ items: "no" }) as never)]);
    expect(await code(wrongShape.plugins.fetchNews("org.example.news", "news"))).toBe(
      "plugin_unavailable",
    );
    expect(wrongShape.logs[0]?.fields).toMatchObject({ error: "plugin_invalid_output" });

    const down = service([seRfNews]);
    expect(await code(down.plugins.fetchNews("se.rf.news", "nyhetsarkiv"))).toBe(
      "plugin_unavailable",
    );
  });

  it("refuses unknown plugins and sources", async () => {
    const { plugins } = service([...BUNDLED_PLUGINS]);
    expect(await code(plugins.fetchNews("se.nope", "x"))).toBe("plugin_not_installed");
    expect(await code(plugins.fetchNews("se.rf.lok", "x"))).toBe("plugin_not_installed");
    expect(await code(plugins.fetchNews("se.rf.news", "x"))).toBe("not_found");
  });
});
