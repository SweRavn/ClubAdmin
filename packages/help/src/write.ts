// SPDX-License-Identifier: AGPL-3.0-only
// The build step (P3.14): writes dist/help.json, which the web serves page
// by page. Its next.config.ts runs this before `next dev` and `next build`,
// so there is nothing to remember; while writing texts, `pnpm dev` (the
// package's `dev` script) runs it again on every change.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";

import { buildHelp, helpProblems, readHelp } from "./build.ts";

const OUTPUT = new URL("../dist/help.json", import.meta.url);

const current = (): string | null => {
  try {
    return readFileSync(OUTPUT, "utf8");
  } catch {
    return null;
  }
};

/** Returns the problems found; nothing is written then, except by `force`. */
export function writeHelp({ force = false }: { force?: boolean } = {}): string[] {
  const sources = readHelp();
  const problems = helpProblems(sources);
  if (problems.length > 0 && !force) return problems;
  const json = JSON.stringify(buildHelp(sources));
  // Only when something changed, and never half a file: a server may be reading it.
  if (json !== current()) {
    mkdirSync(new URL(".", OUTPUT), { recursive: true });
    const partial = new URL(`help.json.${process.pid}`, OUTPUT);
    writeFileSync(partial, json);
    renameSync(partial, OUTPUT);
  }
  return problems;
}
