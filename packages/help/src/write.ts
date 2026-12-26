// SPDX-License-Identifier: AGPL-3.0-only
// The build step (P3.14): writes dist/help.json, which the web serves page
// by page. Its next.config.ts runs this before `next dev` and `next build`,
// so there is nothing to remember; while writing texts, `pnpm dev` (the
// package's `dev` script) runs it again on every change.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";

import { buildHelp, helpProblems, readHelp } from "./build.ts";
import { readManifesto } from "./manifesto.ts";

const DIST = new URL("../dist/", import.meta.url);

/** Only when something changed, and never half a file: a server may be reading it. */
function write(name: string, value: unknown): void {
  const file = new URL(name, DIST);
  const json = JSON.stringify(value);
  try {
    if (readFileSync(file, "utf8") === json) return;
  } catch {
    // Not written yet.
  }
  mkdirSync(DIST, { recursive: true });
  const partial = new URL(`${name}.${process.pid}`, DIST);
  writeFileSync(partial, json);
  renameSync(partial, file);
}

/** Returns the problems found; no help is written then, except by `force`. */
export function writeHelp({ force = false }: { force?: boolean } = {}): string[] {
  // The About page's manifesto.
  write("manifesto.json", readManifesto());
  const sources = readHelp();
  const problems = helpProblems(sources);
  if (problems.length > 0 && !force) return problems;
  write("help.json", buildHelp(sources));
  return problems;
}
