// SPDX-License-Identifier: AGPL-3.0-only
// Counts the SQL statements `fn` sends (performance budgets: queries per
// request, docs/performance.md), and not those that a timer of the same
// process happens to send meanwhile. Transaction control (BEGIN with the
// context settings, COMMIT, ROLLBACK) is not counted.

import { AsyncLocalStorage } from "node:async_hooks";

import pg from "pg";

const CONTROL = /^\s*(BEGIN;\s*SELECT set_config|COMMIT\b|ROLLBACK\b)/i;

const counting = new AsyncLocalStorage<string[]>();

export async function countQueries<T>(
  fn: () => Promise<T>,
): Promise<{ result: T; queries: number; statements: string[] }> {
  const statements: string[] = [];
  const prototype = pg.Client.prototype as unknown as { query: (...args: unknown[]) => unknown };
  const original = prototype.query;
  prototype.query = function (this: unknown, ...args: unknown[]) {
    const first = args[0];
    const text = typeof first === "string" ? first : (first as { text?: string } | null)?.text;
    if (text && !CONTROL.test(text) && counting.getStore() === statements) statements.push(text);
    return original.apply(this, args);
  };
  try {
    // Awaited inside: a request of `inject()` is not sent until it is.
    const result = await counting.run(statements, async () => await fn());
    return { result, queries: statements.length, statements };
  } finally {
    prototype.query = original;
  }
}
