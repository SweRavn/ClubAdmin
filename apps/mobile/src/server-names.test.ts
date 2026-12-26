// SPDX-License-Identifier: AGPL-3.0-only
// Everything the app keeps on the phone has its server in its name (S.4,
// ADR 0086 decision 4). This finds a store, a key or a directory made
// without `named`; and that production's names are what they have always been.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { LOGIN_KEY } from "./auth/tokens.ts";
import { cacheKeyName } from "./cache/account-cache.ts";
import { named } from "./server.ts";

const SRC = __dirname;
const files = readdirSync(SRC, { recursive: true, encoding: "utf8" })
  .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
  .map((f) => ({ name: f, code: readFileSync(join(SRC, f), "utf8") }));

/** Names that are not ours to choose (libraries' own), or go to both servers' data on purpose. */
const ALLOWED: Record<string, RegExp[]> = {
  // Production's settings, which hold the choice itself.
  "server.ts": [/createMMKV\(\{ id: "settings" \}\)/],
  // Deleting: each name goes through `named(…, "test")`, or is a library's.
  "cache/test-data.ts": [
    /new Directory\(Paths\.cache, name\)/,
    /createMMKV\(\{ id: settings \}\)/,
    /deleteMMKV\(settings\)/,
  ],
  "api/match-notes-outbox.ts": [
    /new Directory\(Paths\.cache, filesName\)/,
    /new Directory\(Paths\.cache, name\)/,
  ],
  "cache/account-cache.ts": [
    /createMMKV\(\{\s*id: instanceId\(personId/,
    /deleteMMKV\(instanceId\(personId\)\)/,
  ],
};

/** The call's own text, up to the bracket that closes it. */
function callAt(code: string, start: number): string {
  let depth = 0;
  for (let i = code.indexOf("(", start); i < code.length; i++) {
    if (code[i] === "(") depth++;
    if (code[i] === ")" && --depth === 0) return code.slice(start, i + 1);
  }
  return code.slice(start);
}

function unnamed(name: string, code: string): string[] {
  const calls = [
    ...code.matchAll(/new (?:Directory|File)\(\s*Paths\./g),
    ...code.matchAll(/\b(?:createMMKV|deleteMMKV|useMMKV)\w*\(/g),
  ].map((m) => callAt(code, m.index));
  // The document or cache path used in any other way has to be named on its line.
  const paths = code
    .split("\n")
    .filter(
      (line) => /Paths\.(cache|document)\b/.test(line) && !/new (Directory|File)\(/.test(line),
    )
    // A call that prettier has broken into lines is looked at above.
    .filter((line) => !/^\s*Paths\.\w+,$/.test(line));
  // Keys of the secure store: all begin with the app's name.
  const keys = code.split("\n").filter((line) => /["'`]laganda\.[a-z-]+/.test(line));
  return [...calls, ...paths, ...keys].filter(
    (text) => !/\bnamed\(/.test(text) && !(ALLOWED[name] ?? []).some((ok) => ok.test(text)),
  );
}

describe("names on the phone", () => {
  it("are all made with the server in them", () => {
    expect(files.length).toBeGreaterThan(100);
    expect(
      files.flatMap(({ name, code }) => unnamed(name, code).map((c) => `${name}: ${c}`)),
    ).toEqual([]);
  });

  it("are found when made without", () => {
    expect(unnamed("x.ts", 'new Directory(Paths.cache, "secrets")')).toHaveLength(1);
    expect(unnamed("x.ts", 'createMMKV({ id: "mine" })')).toHaveLength(1);
    expect(unnamed("x.ts", 'const KEY = "laganda.new-key";')).toHaveLength(1);
    expect(unnamed("x.ts", "`${Paths.cache.uri}mine`")).toHaveLength(1);
  });

  it("nothing else reaches the secure store or another store", () => {
    const direct = files
      .filter(({ code }) =>
        /from "(expo-secure-store|expo-sqlite|@react-native-async-storage)/.test(code),
      )
      .map(({ name }) => name);
    expect(direct).toEqual(["auth/secure-storage.ts"]);
  });

  it("nothing but the chosen server's settings has an address", () => {
    // extra is read in two places; production's address is used by the check alone.
    const reading = (pattern: RegExp) =>
      files
        .filter(({ code }) => pattern.test(code))
        .map(({ name }) => name)
        .sort();
    expect(reading(/expoConfig\?\.extra/)).toEqual(["config.ts", "server.ts", "state/push.ts"]);
    expect(reading(/\bproductionServer\b/)).toEqual(["server.ts", "state/production-check.ts"]);
    expect(reading(/\bPRODUCTION_LOGIN_KEY\b/)).toEqual([
      "auth/tokens.ts",
      "state/production-check.ts",
    ]);
  });

  it("are production's as they always were: another name logs everybody out", () => {
    expect(LOGIN_KEY).toBe("laganda.login");
    expect(cacheKeyName("p1")).toBe("laganda.cache-key.p1");
    for (const name of [
      "settings",
      "query-cache-p1",
      "mmkv",
      "sheet-music",
      "cash-desk-receipts",
    ]) {
      expect(named(name)).toBe(name);
      expect(named(name, "test")).toBe(`test.${name}`);
    }
  });
});
