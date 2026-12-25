// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { withoutValues } from "./database-statistics.ts";

describe("a statement's text without values", () => {
  it("keeps an ordinary statement, without its comments", () => {
    expect(
      withoutValues(`SELECT "given_name", '$1' AS x -- Anna's note
        FROM people /* Anna */ WHERE id = $1 AND n < 10 LIMIT $2`),
    ).toEqual({
      text: `SELECT "given_name", '…' AS x FROM people WHERE id = $1 AND n < 10 LIMIT $2`,
      complete: false,
    });
    expect(withoutValues("WITH a AS (SELECT $1) SELECT * FROM a")).toEqual({
      text: "WITH a AS (SELECT $1) SELECT * FROM a",
      complete: true,
    });
  });

  // PostgreSQL leaves values in when an entry is evicted while its statement runs.
  it.each([
    ["a string", "SELECT 1 WHERE name = 'Anna Berg'"],
    ["a quote in a string", "SELECT 1 WHERE name = 'O''Anna -- Berg' AND x = 'Anna'"],
    ["an escaped string", String.raw`SELECT 1 WHERE name = E'x\'Anna' AND y = 'Berg'`],
    ["a dollar-quoted string", "SELECT 1 WHERE name = $q$Anna 'Berg$q$ AND y = $$Berg$$"],
    ["a comment in a string", "SELECT 1 WHERE name = '/* Anna' AND y = 'Berg */'"],
    ["a string in a comment", "SELECT 1 /* it's Anna */ WHERE y = 'Berg'"],
    ["a number", "SELECT 1 WHERE pin = 198001019876"],
  ])("removes %s", (_what, query) => {
    const result = withoutValues(query);
    expect(result?.complete).toBe(!/WHERE (name|pin|y)/.test(query));
    expect(result?.text).not.toMatch(/Anna|Berg|1980/);
  });

  it.each([
    "SET app.name = 'Anna'",
    "DO $$ BEGIN PERFORM 'Anna'; END $$",
    "COMMENT ON TABLE people IS 'Anna'",
    "EXPLAIN SELECT 'Anna'",
    "DECLARE c CURSOR FOR SELECT 'Anna'",
    "COPY people TO '/tmp/Anna'",
    "SELECT set_config($1, $2, true), set_config($3, $4, true)",
    "SELECT 'Anna",
    "SELECT 1 /* a /* b */ Anna */",
    "BEGIN",
  ])("does not store %s", (query) => {
    expect(withoutValues(query)).toBeNull();
  });
});
