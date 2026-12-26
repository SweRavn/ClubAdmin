// SPDX-License-Identifier: AGPL-3.0-only
// What this phone has recorded of a match, its events and notes, is on the
// disk before the tap is over (P3.22, ADR 0072 decision 4). The persisted
// queries follow within a second; after a restart what is kept here is
// newer, and goes before them.

import type { QueryClient } from "@tanstack/react-query";

import { dropUnsent, keepUnsent, keptUnsent } from "../cache/account-cache.ts";

export function setUnsent<T>(
  client: QueryClient,
  personId: string,
  key: readonly string[],
  change: (old: T | undefined) => T,
): void {
  const data = client.setQueryData<T>(key, change);
  if (data !== undefined) keepUnsent(personId, { key, data });
}

/** How much of the matches waits to be sent, for saying so before the app starts again (S.4). */
export function unsentInMatches(): number {
  let count = 0;
  for (const { data } of keptUnsent()) {
    const { setup, unsent, deleted } = (data ?? {}) as {
      setup?: unknown;
      unsent?: unknown[];
      deleted?: unknown[];
    };
    count += (setup ? 1 : 0) + (unsent?.length ?? 0) + (deleted?.length ?? 0);
  }
  return count;
}

/** After the persisted queries are restored, also when they could not be. */
export function restoreUnsent(client: QueryClient): void {
  for (const { key, data } of keptUnsent()) {
    if (data !== null) client.setQueryData(key, data);
    const { setup, unsent, deleted } = (data ?? {}) as {
      setup?: unknown;
      unsent?: unknown[];
      deleted?: unknown[];
    };
    if (!setup && !unsent?.length && !deleted?.length) dropUnsent(key);
  }
}
