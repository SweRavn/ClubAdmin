// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";

import { blocking, fixableFindings } from "./image-vulnerabilities.ts";

const entry = (
  ecosystem: string,
  name: string,
  id: string,
  severity: string,
  fixed?: string,
  fixedIn = ecosystem,
) => ({
  package: { name, version: "1.0", ecosystem },
  groups: [{ ids: [id], max_severity: severity }],
  vulnerabilities: [
    {
      id,
      affected: [
        { package: { name, ecosystem }, ranges: [{ events: [{ introduced: "0" }] }] },
        {
          package: { name, ecosystem: fixedIn },
          ranges: [{ events: [{ introduced: "0" }, ...(fixed ? [{ fixed }] : [])] }],
        },
      ],
    },
  ],
});
const report = (...packages: unknown[]) => ({ results: [{ packages }] });

describe("vulnerabilities in container images", () => {
  it("lists what has a fix, most severe first, each once", () => {
    const zlib = entry("Debian:13", "zlib", "DSA-1", "8.3", "1.1");
    const findings = fixableFindings(
      report(
        zlib,
        zlib,
        entry("Debian:13", "perl", "CVE-1", "9.8"),
        entry("Alpine:v3.24", "curl", "CVE-2", "9.1", "8.23"),
      ),
    );
    expect(findings.map((f) => f.id)).toEqual(["CVE-2", "DSA-1"]);
  });

  it("stops for serious ones in the distribution's packages only", () => {
    const findings = fixableFindings(
      report(
        entry("Debian:13", "zlib", "DSA-1", "7.0", "1.1"),
        entry("Debian:13", "tar", "DSA-2", "6.9", "1.1"),
        entry("Debian:13", "bash", "DSA-3", "", "1.1"),
        entry("Go", "github.com/rclone/rclone", "GO-1", "9.8", "1.75.1"),
      ),
    );
    expect(findings).toHaveLength(4);
    expect(blocking(findings).map((f) => f.id)).toEqual(["DSA-1"]);
  });

  it("leaves out what is only fixed in another release of the distribution", () => {
    const sqlite = entry("Debian:13", "sqlite3", "CVE-3", "8.5", "3.53", "Debian:14");
    expect(fixableFindings(report(sqlite))).toEqual([]);
  });

  it("reads an empty report", () => {
    expect(fixableFindings({ results: null })).toEqual([]);
  });
});
