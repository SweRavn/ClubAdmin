// SPDX-License-Identifier: AGPL-3.0-only
// Demo watches (P3.19 part A; docs/seed-data.md): the clubs follow their
// federations' news through the watches service as the clubs would.
// - The watch catalogue is loaded from the country packs (as the API does
//   at start; the bundled RF and NIF news plugins).
// - SVK (Sara) follows Riksidrottsförbundet (catalogue, no keywords) and
//   the fixture feed "Svenska Volleybollförbundet" by its URL, with the
//   keywords "ungdom", "domare" and "tävling" (one of its items matches
//   none and is not in the inbox). Sara and Mats have read some items;
//   Anna forwarded "Anmälan öppen till domarutbildning steg 1" to the club
//   as an announcement draft (handled).
// - IKN (Göran) follows Riksidrottsförbundet with "bidrag" and "LOK".
// - FIL (Kari) follows Norges idrettsforbund; Lars has read one item.
// The items come from docs/demodata/feeds (ADR 0026), stored directly (no
// fetch while seeding), with the publication times moved so each feed's
// newest item is two days old. The sources count as fetched just now, so
// the API's job fetches them next in an hour and raises no watch.item.new
// for the seeded items: the fixture feed served by Caddy holds the same
// items (guids), and RF and NIF are read by their plugins (in development
// from their real sites, when the network allows).

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { sql, type TenantContext } from "@clubadmin/db";
import { parseFeed } from "@clubadmin/server-kit/feeds";

import type { InstalledNewsSource } from "../../modules/plugins/index.ts";
import { loadWatchCatalogue, packCatalogue, WatchesService } from "../../modules/watches/index.ts";
import * as repo from "../../modules/watches/watches.repository.ts";
import { BUNDLED_PLUGINS } from "../../plugins.ts";
import { demoDataDir } from "../demodata.ts";
import type { DemoStep } from "../environment.ts";

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/** The fixture feed SVK follows by its URL (Caddy serves docs/demodata/feeds in development). */
export const DEMO_FEED_URL = "https://feeds.clubadmin.localhost/svenska-volleybollforbundet.xml";

/** The feed's items in the seed: the file's, the newest moved to two days ago. */
function demoItems(file: string, now: Date): repo.NewItem[] {
  const feed = parseFeed(readFileSync(join(demoDataDir(), "feeds", file), "utf8"));
  const newest = Math.max(...feed.items.map((i) => i.publishedAt?.getTime() ?? 0));
  const shift = now.getTime() - 2 * DAY_MS - newest;
  return feed.items.map((i) => ({
    guid: i.guid,
    title: i.title,
    link: i.link,
    publishedAt: i.publishedAt ? new Date(i.publishedAt.getTime() + shift) : null,
    summary: i.summary,
    categories: [...i.categories],
  }));
}

/** The bundled plugins' news sources (the seed installs every bundled plugin). */
function bundledNewsSources(): InstalledNewsSource[] {
  return BUNDLED_PLUGINS.flatMap((plugin) =>
    (plugin.newsSources?.sources ?? []).map((source) => ({
      pluginKey: plugin.manifest.id,
      source: { ...source, name: { ...source.name } },
    })),
  );
}

export const watchesDemoStep: DemoStep = {
  name: "watches",
  async run(env, _data, core) {
    const id = (key: string) => {
      const value = core.ids.get(key);
      if (!value) throw new Error(`watches seed: no id for ${key}`);
      return value;
    };
    const as = (persona: string, club: string, time?: `-${number}${"d" | "h"}`): TenantContext => ({
      actorKind: "person",
      personId: id(persona),
      clubId: id(club),
      requestId: "seed:watches",
      ...(time ? { seedTime: env.clock.at(time) } : {}),
    });
    const now = env.clock.now;
    const watches = new WatchesService(env.db, { announcements: env.services.announcements });

    await loadWatchCatalogue(env.db, packCatalogue(), bundledNewsSources());
    const catalogue = await env.db.withSystem("seed:watches", {}, (tx) =>
      tx.execute<{ key: string; id: string }>(sql`
        SELECT catalogue_key AS key, id FROM public.watch_sources
        WHERE catalogue_key IN ('se.rf', 'no.nif')`),
    );
    const source = (key: string) => {
      const row = catalogue.rows.find((r) => r.key === key);
      if (!row) throw new Error(`watches seed: no catalogue source ${key}`);
      return row.id;
    };

    // --- The clubs follow their sources -----------------------------------------------
    await watches.follow(as("sara", "svk", "-30d"), { sourceId: source("se.rf"), keywords: [] });
    const feed = await watches.follow(as("sara", "svk", "-30d"), {
      url: DEMO_FEED_URL,
      keywords: ["ungdom", "domare", "tävling"],
    });
    await watches.follow(as("goran", "ikn", "-20d"), {
      sourceId: source("se.rf"),
      keywords: ["bidrag", "LOK"],
    });
    await watches.follow(as("kari", "fil", "-25d"), { sourceId: source("no.nif"), keywords: [] });

    // --- Their items, as a fetch just now stored them (no events: not news) ----------
    const items = new Map<string, string>();
    for (const [sourceId, file, title] of [
      [source("se.rf"), "riksidrottsforbundet.xml", null],
      [feed.sourceId, "svenska-volleybollforbundet.xml", "Svenska Volleybollförbundet"],
      [source("no.nif"), "norges-idrettsforbund.xml", null],
    ] as const) {
      await env.db.withSystem("seed:watches", {}, async (tx) => {
        const added = await repo.insertItems(tx, {
          sourceId,
          items: demoItems(file, now),
          now,
        });
        await repo.recordSuccess(tx, {
          sourceId,
          now,
          nextAt: new Date(now.getTime() + HOUR_MS),
          cache: null,
          title,
        });
        const guids = await tx.execute<{ id: string; guid: string }>(sql`
          SELECT id, guid FROM public.watch_items WHERE source_id = ${sourceId}::uuid`);
        for (const r of guids.rows) items.set(r.guid, r.id);
        if (added.length === 0) throw new Error(`watches seed: no items from ${file}`);
      });
    }
    const item = (guid: string) => {
      const value = items.get(guid);
      if (!value) throw new Error(`watches seed: no item ${guid}`);
      return value;
    };

    // --- Read, handled and forwarded -----------------------------------------------
    /** Through the service, then dated when it happened (the service stamps the transaction's time). */
    const mark = async (
      persona: string,
      club: string,
      time: `-${number}${"d" | "h"}`,
      guid: string,
      how: "read" | "handled" | "forwarded",
    ) => {
      const ctx = as(persona, club, time);
      const itemId = item(guid);
      if (how === "forwarded") await watches.forward(ctx, itemId, {});
      else await watches.mark(ctx, itemId, how === "handled");
      const at = env.clock.at(time).toISOString();
      await env.db.withTenant(ctx, (tx) =>
        tx.execute(sql`
          UPDATE public.club_watch_item_states SET read_at = ${at}::timestamptz,
            handled_at = CASE WHEN handled_at IS NULL THEN NULL ELSE ${at}::timestamptz END
          WHERE club_id = ${ctx.clubId}::uuid AND item_id = ${itemId}::uuid`),
      );
    };
    await mark("sara", "svk", "-5d", "rf-2026-idrottslyftet-2027", "read");
    await mark("sara", "svk", "-5d", "svbf-2026-svenska-cupen-juniorer", "read");
    await mark("mats", "svk", "-4d", "svbf-2026-utvecklingsbidrag-ungdom", "read");
    await mark("anna", "svk", "-1d", "svbf-2026-domarutbildning-steg-1", "forwarded");
    await mark("goran", "ikn", "-6d", "rf-2026-idrottslyftet-2027", "handled");
    await mark("lars", "fil", "-1d", "nif-2026-samordnet-rapportering", "read");
  },
};
