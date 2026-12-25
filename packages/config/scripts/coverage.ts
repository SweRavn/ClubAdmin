// SPDX-License-Identifier: AGPL-3.0-only
// Usage: pnpm test:coverage [--unit] [--package <directory>]... [--out coverage]
// Line and branch coverage of the unit and integration tests, per package and
// in total (nightly workflow; docs/development.md). No threshold. Each
// package counts its own source files only, also those no test loads; what
// the API's tests run of packages/shared is not counted there. The passes
// that measure time and request budgets are left out: measuring coverage
// would change what they measure. Exits 1 if a test run failed, after having
// written the summary.
import { spawnSync } from "node:child_process";
import { existsSync, globSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";

import {
  countCoverage,
  type CoverageReport,
  type PackageResult,
  summaryMarkdown,
} from "./coverage-summary.ts";

const { values } = parseArgs({
  options: {
    unit: { type: "boolean", default: false },
    package: { type: "string", multiple: true, default: [] },
    out: { type: "string", default: "coverage" },
  },
});

const root = resolve(import.meta.dirname, "../../..");
const out = resolve(root, values.out);
const NOT_COUNTED = ["**/*.test.{ts,tsx}", "**/testing/**", "**/*.d.ts"];

/** The test runs of a package: name and arguments to `pnpm exec`. */
function runsOf(dir: string, scripts: Record<string, string>): [string, string[]][] {
  if (scripts.test?.startsWith("jest")) {
    return [["unit", ["jest", "--maxWorkers=2", "--coverage", "--coverageReporters=json"]]];
  }
  const vitest = [
    "vitest",
    "run",
    "--coverage.enabled",
    "--coverage.provider=v8",
    "--coverage.reporter=json",
    "--coverage.reportOnFailure",
    "--coverage.include=src/**/*.{ts,tsx}",
    ...NOT_COUNTED.map((pattern) => `--coverage.exclude=${pattern}`),
  ];
  const runs: [string, string[]][] = scripts.test ? [["unit", vitest]] : [];
  if (!values.unit && existsSync(join(dir, "vitest.integration.config.ts"))) {
    const integration = [...vitest, "--config", "vitest.integration.config.ts"];
    runs.push(["integration", integration]);
    if (scripts["test:integration:alone"]) {
      runs.push(["integration-alone", [...integration, "--mode", "alone"]]);
    }
  }
  return runs;
}

const results: PackageResult[] = [];
const manifests = globSync("{apps,packages,plugins}/*/package.json", { cwd: root }).sort();
for (const manifest of manifests) {
  const name = manifest.replace(/\/package\.json$/, "");
  if (values.package.length > 0 && !values.package.includes(name)) continue;
  const dir = join(root, name);
  const { scripts = {} } = JSON.parse(readFileSync(join(root, manifest), "utf8")) as {
    scripts?: Record<string, string>;
  };
  const reports: CoverageReport[] = [];
  const failed: string[] = [];
  for (const [run, args] of runsOf(dir, scripts)) {
    const target = join(out, name, run);
    rmSync(target, { recursive: true, force: true });
    mkdirSync(target, { recursive: true });
    console.log(`\n== ${name}: ${run}`);
    const directory =
      args[0] === "jest"
        ? `--coverageDirectory=${target}`
        : `--coverage.reportsDirectory=${target}`;
    const { status } = spawnSync("pnpm", ["exec", ...args, directory], {
      cwd: dir,
      stdio: "inherit",
    });
    const report = join(target, "coverage-final.json");
    if (existsSync(report))
      reports.push(JSON.parse(readFileSync(report, "utf8")) as CoverageReport);
    if (status !== 0 || !existsSync(report)) failed.push(run);
  }
  if (reports.length > 0 || failed.length > 0) {
    results.push({ name, counts: countCoverage(reports), failed });
  }
}

const markdown = summaryMarkdown(results);
mkdirSync(out, { recursive: true });
writeFileSync(join(out, "summary.md"), markdown);
writeFileSync(join(out, "summary.json"), `${JSON.stringify(results, null, 2)}\n`);
console.log(`\n${markdown}`);
if (results.length === 0 || results.some((r) => r.failed.length > 0)) process.exitCode = 1;
