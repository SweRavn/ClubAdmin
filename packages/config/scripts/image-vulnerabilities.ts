// SPDX-License-Identifier: AGPL-3.0-only
// Reads OSV-Scanner's JSON report of a container image (S.3): which known
// vulnerabilities have a fix we do not have yet, and which of those must stop
// us. What a rebuild fixes is judged: packages of the distribution (Debian,
// Alpine) with a fix and a CVSS score of 7 or more. Libraries compiled into
// someone else's program (Go modules in rclone or Caddy) are only listed:
// their fix is a new version of that program, and a binary that does not
// state its version is reported for every flaw it ever had.

export interface ImageFinding {
  ecosystem: string;
  name: string;
  version: string;
  id: string;
  severity: number | null;
}

interface Vulnerability {
  id: string;
  affected?: {
    package?: { name: string; ecosystem: string };
    ranges?: { events?: { fixed?: string }[] }[];
  }[];
}
interface Report {
  results?: {
    packages?: {
      package: { name: string; version: string; ecosystem: string };
      groups?: { ids: string[]; max_severity?: string }[];
      vulnerabilities?: Vulnerability[];
    }[];
  }[];
}

/**
 * Is it fixed for this package? One report covers every release of the
 * distribution (a fix in Debian 14 does not help an image on Debian 13) and
 * every major version of a library (a fix in v4 is another package than v3).
 */
const hasFix = (vulnerability: Vulnerability, pkg: { name: string; ecosystem: string }): boolean =>
  (vulnerability.affected ?? [])
    .filter(
      (affected) =>
        affected.package?.ecosystem === pkg.ecosystem && affected.package.name === pkg.name,
    )
    .some((affected) =>
      (affected.ranges ?? []).some((range) =>
        (range.events ?? []).some((event) => event.fixed !== undefined),
      ),
    );

/** Every vulnerability with a fix, most severe first, each once. */
export function fixableFindings(report: unknown): ImageFinding[] {
  const findings = new Map<string, ImageFinding>();
  for (const result of (report as Report).results ?? []) {
    for (const { package: pkg, groups, vulnerabilities } of result.packages ?? []) {
      for (const group of groups ?? []) {
        const members = (vulnerabilities ?? []).filter((v) => group.ids.includes(v.id));
        const id = group.ids[0];
        if (id === undefined || !members.some((v) => hasFix(v, pkg))) continue;
        const score = Number.parseFloat(group.max_severity ?? "");
        findings.set([pkg.ecosystem, pkg.name, pkg.version, id].join("|"), {
          ecosystem: pkg.ecosystem,
          name: pkg.name,
          version: pkg.version,
          id,
          severity: Number.isNaN(score) ? null : score,
        });
      }
    }
  }
  return [...findings.values()].sort((a, b) => (b.severity ?? 0) - (a.severity ?? 0));
}

const DISTRIBUTION = /^(Alpine|Debian|Ubuntu)(:|$)/;
export const BLOCKING_SEVERITY = 7;

/** What a rebuild with the distribution's updates would remove. */
export const blocking = (findings: readonly ImageFinding[]): ImageFinding[] =>
  findings.filter(
    (f) => DISTRIBUTION.test(f.ecosystem) && f.severity !== null && f.severity >= BLOCKING_SEVERITY,
  );
