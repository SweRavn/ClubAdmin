// SPDX-License-Identifier: AGPL-3.0-only
// What was tapped on the test server but belongs to production (S.4, ADR 0086
// decision 6): a notice, or a link into the app. Its path is kept here while
// the app starts again for production, and opened there. The test server is
// never asked about it. In the secure store, since an invitation's link holds
// its secret.

import { secureStorage } from "../auth/secure-storage.ts";
import { named } from "../server.ts";

const KEY = named("laganda.kept-link", "production");
/** Older than this it is not what the person is waiting for. */
const KEPT_MS = 10 * 60_000;

export const keepLink = (path: string, now = Date.now()): Promise<void> =>
  secureStorage.set(KEY, JSON.stringify({ path, at: now }));

/** Once: forgotten as it is read. `wanted` leaves the others for later (before logging in). */
export async function takeLink(
  wanted: (path: string) => boolean = () => true,
  now = Date.now(),
): Promise<string | null> {
  const raw = await secureStorage.get(KEY).catch(() => null);
  if (!raw) return null;
  const kept = parse(raw);
  const fresh = kept !== null && Math.abs(now - kept.at) < KEPT_MS;
  if (fresh && !wanted(kept.path)) return null;
  await secureStorage.delete(KEY);
  return fresh ? kept.path : null;
}

function parse(raw: string): { path: string; at: number } | null {
  try {
    const { path, at } = JSON.parse(raw) as { path?: unknown; at?: unknown };
    return typeof path === "string" && path.startsWith("/") && typeof at === "number"
      ? { path, at }
      : null;
  } catch {
    return null;
  }
}

/** The path in the app of a link from outside: https://<host>/join/x or <scheme>://join/x. */
export function pathOfLink(link: string): string | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return link.startsWith("/") ? link : null;
  }
  const web = url.protocol === "https:" || url.protocol === "http:";
  const path = web ? url.pathname : `/${url.host}${url.pathname}`;
  return `/${path.replace(/^\/+|\/+$/g, "")}${url.search}`;
}

// --- Links that arrive on the test server --------------------------------------------------

let waiting: string | null = null;
const listeners = new Set<() => void>();

export const linkFromOutside = {
  /** The path to offer in production; null: none waits. */
  get: () => waiting,
  set: (path: string | null) => {
    waiting = path;
    for (const listener of listeners) listener();
  },
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
