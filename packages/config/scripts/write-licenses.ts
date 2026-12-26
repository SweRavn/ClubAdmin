// SPDX-License-Identifier: AGPL-3.0-only
// Usage (from an app's directory): node ../../packages/config/scripts/write-licenses.ts
//   <output file> <app>...
// Writes every third-party package in the apps' production dependency trees
// with its licence, for the About pages (web: the web, the API and the worker;
// the mobile app: its own). Read from the lockfile's installed packages; CI
// fails if a list is out of date. Some packages have a build per operating
// system, so make the lists on Linux (x64) as CI does.

import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { parsePnpmLicenses } from "./licenses.ts";

const root = dirname(dirname(dirname(dirname(fileURLToPath(import.meta.url)))));
const [output, ...apps] = process.argv.slice(2);
if (!output || apps.length === 0) throw new Error("write-licenses.ts <output file> <app>...");

const listed = execFileSync(
  "pnpm",
  [...apps.flatMap((app) => ["--filter", `${app}...`]), "--prod", "licenses", "list", "--json"],
  { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
);
/** Files of others that lie in the repository instead of coming with a package. */
const BUNDLED = [{ name: "Figtree (typeface)", version: "2.002", license: "OFL-1.1" }];
const packages = parsePnpmLicenses(JSON.parse(listed))
  .filter((p) => !p.name.startsWith("@laganda/"))
  .flatMap((p) => p.versions.map((version) => ({ name: p.name, version, license: p.license })))
  .concat(apps.some((app) => ["@laganda/web", "@laganda/mobile"].includes(app)) ? BUNDLED : [])
  .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));

// One [name, version, licence] per line: compact in the bundle, readable in diffs.
const file = resolve(output);
const lines = packages.map((p) => JSON.stringify([p.name, p.version, p.license]));
writeFileSync(file, `{"packages":[\n${lines.join(",\n")}\n]}\n`);
console.log(`${file}: ${packages.length} packages`);
