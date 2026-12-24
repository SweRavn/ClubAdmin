// SPDX-License-Identifier: AGPL-3.0-only
// The public answers in Valkey (P3.11, ADR 0077, decision 16). Each carries
// the club's and the global version it was made under; a consent, a protected
// identity or a setting that changes bumps the version right after its commit
// (@laganda/db invalidateOnCommit), so the next request, on any instance,
// makes the answer again. If a bump is lost, an answer lives at most a minute.
// Without Valkey every request reads the database: never stale.

import {
  PROTECTED_GLOBAL_VERSION_KEY,
  PUBLIC_CACHE_TTL_SECONDS,
  publicSitePageKey,
  publicSiteSlugKey,
  publicSiteVersionKey,
} from "@laganda/shared";

import type { ValkeyClient } from "../../platform/infra/valkey.ts";

interface Entry<T> {
  v: string;
  g: string;
  value: T;
}

export class PublicPagesCache {
  private readonly valkey: ValkeyClient;
  /** Answers being made now, by page and version: many visitors at once make one. */
  private readonly flights = new Map<string, Promise<unknown>>();

  constructor(valkey: ValkeyClient) {
    this.valkey = valkey;
  }

  private get client() {
    return this.valkey?.status === "ready" ? this.valkey : undefined;
  }

  /** The club of an address; whether its page is on is asked every time. */
  async club(slug: string, load: () => Promise<string | null>): Promise<string | null> {
    const client = this.client;
    const cached = await client?.get(publicSiteSlugKey(slug)).catch(() => null);
    if (cached) return cached;
    const clubId = await load();
    if (clubId) {
      await client
        ?.set(publicSiteSlugKey(slug), clubId, "EX", PUBLIC_CACHE_TTL_SECONDS)
        .catch(() => undefined);
    }
    return clubId;
  }

  /** A page's answer; null (nothing to show) is not kept. */
  async page<T>(clubId: string, page: string, load: () => Promise<T | null>): Promise<T | null> {
    const client = this.client;
    const key = publicSitePageKey(clubId, page);
    const read = await client
      ?.mget(publicSiteVersionKey(clubId), PROTECTED_GLOBAL_VERSION_KEY, key)
      .catch(() => undefined);
    if (!client || !read) return load();
    const [v, g] = [read[0] ?? "0", read[1] ?? "0"];
    if (read[2]) {
      try {
        const cached = JSON.parse(read[2]) as Entry<T>;
        if (cached.v === v && cached.g === g) return cached.value;
      } catch {
        // Not readable: made again.
      }
    }
    // The version is part of the flight: a request after a change never gets
    // an answer that was begun before it.
    const flight = `${key}@${v}.${g}`;
    const running = this.flights.get(flight) as Promise<T | null> | undefined;
    if (running) return running;
    const made = (async () => {
      const value = await load();
      if (value !== null) {
        // Under the version read before loading, as the authorization caches.
        await client
          .set(
            key,
            JSON.stringify({ v, g, value } satisfies Entry<T>),
            "EX",
            PUBLIC_CACHE_TTL_SECONDS,
          )
          .catch(() => undefined);
      }
      return value;
    })().finally(() => this.flights.delete(flight));
    this.flights.set(flight, made);
    return made;
  }
}
