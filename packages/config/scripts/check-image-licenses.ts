// SPDX-License-Identifier: AGPL-3.0-only
// Usage: node packages/config/scripts/check-image-licenses.ts <sbom.spdx.json>...
// The licence check of an image's contents (P3.16): the npm packages in the
// image's SBOM (BuildKit's SPDX attestation, written by CI's images workflow)
// against packages/config/licenses.json, as `pnpm licenses:check` does for
// the lockfile. Operating-system packages of the Node base image are separate
// programs (docs/licensing.md) and only counted. A package whose licence the
// SBOM does not state is listed, not failed: the lockfile check covers it.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  findViolations,
  formatViolations,
  type LicensePolicy,
  parseSpdxPackages,
} from "./licenses.ts";

const configDir = dirname(dirname(fileURLToPath(import.meta.url)));
const policy = JSON.parse(readFileSync(join(configDir, "licenses.json"), "utf8")) as LicensePolicy;
const isWorkspacePackage = (name: string) => name === "clubadmin" || name.startsWith("@clubadmin/");

const files = process.argv.slice(2);
if (files.length === 0) {
  console.error("Usage: check-image-licenses.ts <sbom.spdx.json>...");
  process.exit(2);
}

let failed = false;
for (const file of files) {
  const { npm, other } = parseSpdxPackages(JSON.parse(readFileSync(file, "utf8")));
  const stated = npm.filter((p) => p.license !== "");
  const unstated = npm.filter((p) => p.license === "" && !isWorkspacePackage(p.name));
  const violations = findViolations(stated, policy, "default", { ignore: isWorkspacePackage });
  console.log(
    `${file}: ${npm.length} npm packages, ${other} other packages (operating system, not judged)`,
  );
  if (unstated.length > 0) {
    console.log(
      `  without a licence in the SBOM (checked by pnpm licenses:check): ${unstated
        .map((p) => p.name)
        .sort()
        .join(", ")}`,
    );
  }
  if (violations.length > 0) {
    failed = true;
    console.error(`  Licence check failed: ${violations.length} problem(s)\n`);
    console.error(formatViolations(violations));
  }
}
if (failed) {
  console.error(
    "\nSee docs/licensing.md. Exceptions go in packages/config/licenses.json with an ADR.",
  );
  process.exit(1);
}
console.log("Image licence check passed.");
