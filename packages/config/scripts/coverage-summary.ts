// SPDX-License-Identifier: AGPL-3.0-only
// Adds up the coverage of several test runs of one package (unit and
// integration) and writes the table for the job summary. The reports are
// Istanbul's coverage-final.json, which both Vitest and Jest write.

interface Position {
  line: number;
  column: number | null;
}
interface Location {
  start: Position;
  end: Position;
}
export interface FileCoverage {
  path: string;
  statementMap: Record<string, Location>;
  s: Record<string, number>;
  branchMap: Record<string, { loc?: Location; type: string; locations: Partial<Location>[] }>;
  b: Record<string, number[]>;
}
export type CoverageReport = Record<string, FileCoverage>;

export interface Counts {
  lines: { covered: number; total: number };
  branches: { covered: number; total: number };
}

const at = (p: Partial<Position> | undefined) => `${p?.line ?? ""}:${p?.column ?? ""}`;

/**
 * Covered lines (by the statement that starts on them) and branches of all
 * the files, each counted once however many runs loaded it: covered when any
 * run covered it. Compared by place in the source, since the runs number
 * them separately.
 */
export function countCoverage(reports: readonly CoverageReport[]): Counts {
  const lines = new Map<string, boolean>();
  const branches = new Map<string, boolean>();
  const add = (map: Map<string, boolean>, key: string, hit: boolean) =>
    map.set(key, hit || (map.get(key) ?? false));
  for (const file of reports.flatMap((r) => Object.values(r))) {
    for (const [id, loc] of Object.entries(file.statementMap)) {
      add(lines, `${file.path}|${loc.start.line}`, (file.s[id] ?? 0) > 0);
    }
    for (const [id, branch] of Object.entries(file.branchMap)) {
      const place = at((branch.loc ?? branch.locations[0])?.start);
      branch.locations.forEach((_, arm) => {
        const key = `${file.path}|${branch.type}|${place}|${arm}`;
        add(branches, key, (file.b[id]?.[arm] ?? 0) > 0);
      });
    }
  }
  const count = (map: Map<string, boolean>) => ({
    covered: [...map.values()].filter(Boolean).length,
    total: map.size,
  });
  return { lines: count(lines), branches: count(branches) };
}

export function addCounts(all: readonly Counts[]): Counts {
  const sum = (kind: keyof Counts) => ({
    covered: all.reduce((n, c) => n + c[kind].covered, 0),
    total: all.reduce((n, c) => n + c[kind].total, 0),
  });
  return { lines: sum("lines"), branches: sum("branches") };
}

const percent = ({ covered, total }: { covered: number; total: number }) =>
  total === 0 ? "-" : `${((100 * covered) / total).toFixed(1)} % (${covered}/${total})`;

export interface PackageResult {
  name: string;
  counts: Counts;
  /** Test runs that failed: their coverage is missing or incomplete. */
  failed: string[];
}

export function summaryMarkdown(packages: readonly PackageResult[]): string {
  const row = (name: string, c: Counts, note = "") =>
    `| ${name} | ${percent(c.lines)} | ${percent(c.branches)} | ${note} |`;
  return [
    "## Test coverage (unit and integration tests)",
    "",
    "Measured, not a requirement: no threshold.",
    "",
    "| Package | Lines | Branches | |",
    "| --- | --- | --- | --- |",
    ...packages.map((p) =>
      row(p.name, p.counts, p.failed.length ? `incomplete: ${p.failed.join(", ")} failed` : ""),
    ),
    row("**Total**", addCounts(packages.map((p) => p.counts))),
    "",
  ].join("\n");
}
