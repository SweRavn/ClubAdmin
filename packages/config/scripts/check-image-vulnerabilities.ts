// SPDX-License-Identifier: AGPL-3.0-only
// Usage: node packages/config/scripts/check-image-vulnerabilities.ts [--report-only] <osv.json>...
// Lists the known vulnerabilities with a fix in container images scanned by
// OSV-Scanner, and fails for those a rebuild removes (image-vulnerabilities.ts).
// --report-only: images of others, whose fix is a newer version from them.

import { readFileSync } from "node:fs";
import { basename } from "node:path";

import { blocking, fixableFindings } from "./image-vulnerabilities.ts";

const args = process.argv.slice(2);
const reportOnly = args.includes("--report-only");
const files = args.filter((arg) => arg !== "--report-only");
if (files.length === 0) {
  console.error("Usage: check-image-vulnerabilities.ts [--report-only] <osv.json>...");
  process.exit(2);
}

let failed = false;
for (const file of files) {
  const findings = fixableFindings(JSON.parse(readFileSync(file, "utf8")));
  const stops = blocking(findings);
  console.log(
    `${basename(file, ".json")}: ${findings.length} with a fix, ${stops.length} serious in the distribution's packages`,
  );
  for (const f of stops) console.log(`  ${f.severity} ${f.name} ${f.version} ${f.id}`);
  if (stops.length > 0) {
    failed ||= !reportOnly;
    // Shown on the workflow run's page.
    if (process.env.GITHUB_ACTIONS === "true") {
      console.log(
        `::${reportOnly ? "warning" : "error"}::${basename(file, ".json")}: ${stops.length} serious vulnerabilities with a fix`,
      );
    }
  }
}
if (failed) {
  console.error("\nBuild the images again (the Images workflow) and deploy: docs/ncsc.md.");
  process.exit(1);
}
