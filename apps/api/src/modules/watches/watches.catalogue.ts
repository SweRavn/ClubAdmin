// SPDX-License-Identifier: AGPL-3.0-only
// The watch catalogue (P3.19 part A): each country pack lists its
// federations' and umbrella bodies' news sources (feeds, or reviewed
// news-source plugins for sites without one). The API loads them into
// `watch_sources` when it starts, as it loads the official applets, so a
// self-hosted installation gets them with its next deploy. Idempotent; a
// plugin source only when its plugin is installed (its page URL comes from
// the plugin). A club's feed with the same URL joins the catalogue.

import { COUNTRY_PACKS, type WatchSourceEntry } from "@clubadmin/country-packs";
import { type Database, sql } from "@clubadmin/db";

import type { InstalledNewsSource } from "../plugins/index.ts";
import * as repo from "./watches.repository.ts";

export interface CatalogueEntry {
  key: string;
  country: string;
  entry: WatchSourceEntry;
}

/** Every country pack's catalogue entries. */
export function packCatalogue(): CatalogueEntry[] {
  return Object.values(COUNTRY_PACKS).flatMap((pack) =>
    (pack.watchSources ?? []).map((entry) => ({ key: entry.key, country: pack.code, entry })),
  );
}

/**
 * Adds or updates the catalogue's sources (the system's transaction, one
 * instance at a time). Returns how many were added or changed.
 */
export async function loadWatchCatalogue(
  db: Database,
  entries: readonly CatalogueEntry[],
  installed: readonly InstalledNewsSource[],
): Promise<number> {
  return db.withSystem("watches:catalogue", {}, async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('watches:catalogue'))`);
    let changed = 0;
    for (const { key, country, entry } of entries) {
      let url: string;
      let plugin: { key: string; source: string } | null = null;
      if (entry.kind === "plugin") {
        const source = installed.find(
          (s) => s.pluginKey === entry.plugin.key && s.source.key === entry.plugin.source,
        );
        if (!source) continue;
        url = source.source.url;
        plugin = entry.plugin;
      } else {
        url = entry.url;
      }
      const existing = await repo.findCatalogueMatch(tx, {
        key,
        url: entry.kind === "feed" ? url : null,
        plugin,
      });
      if (!existing) {
        await repo.insertCatalogueSource(tx, {
          key,
          kind: entry.kind,
          url,
          plugin,
          country,
          name: entry.name,
        });
        changed++;
      } else if (
        await repo.updateCatalogueSource(tx, existing.id, { key, url, country, name: entry.name })
      ) {
        changed++;
      }
    }
    return changed;
  });
}
