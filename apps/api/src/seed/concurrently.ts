// SPDX-License-Identifier: AGPL-3.0-only
// The demo seed within its time budget (docs/seed-data.md): almost all of it
// is waiting for one statement at a time, so what does not depend on each
// other runs side by side, each in its own transactions.

/** Runs `fn` over independent items, at most `size` at once, started in their order. */
export async function concurrently<T>(
  items: Iterable<T>,
  fn: (item: T) => Promise<unknown>,
  size = 4,
): Promise<void> {
  // One iterator shared by the runners: each takes the next item.
  const rest = Array.from(items).values();
  const runner = async () => {
    for (const item of rest) await fn(item);
  };
  await Promise.all(Array.from({ length: size }, runner));
}

/** The items of each key, in their order: `concurrently` over keys, one after the other within. */
export function grouped<T>(items: Iterable<T>, key: (item: T) => string): T[][] {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return [...groups.values()];
}
