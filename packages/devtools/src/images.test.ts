// SPDX-License-Identifier: AGPL-3.0-only
// The production images and compose files agree with the repository (P3.16):
// the Dockerfile's Node is the one in .nvmrc, it has the targets the
// compose file and the CI workflow use, and every new variable of the
// production files is documented in .env.example.

import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { parseEnv } from "./env.ts";
import { dockerDir, envExampleFile, repoRoot } from "./paths.ts";

const read = (path: string) => readFileSync(path, "utf8");
const dockerfile = read(join(repoRoot, "Dockerfile"));

describe("Dockerfile", () => {
  it("runs the Node version in .nvmrc", () => {
    const nvmrc = read(join(repoRoot, ".nvmrc")).trim();
    const image = /^ARG NODE_IMAGE=node:([0-9.]+)-[a-z]+-slim@sha256:[0-9a-f]{64}$/m.exec(
      dockerfile,
    );
    expect(image?.[1]).toBe(nvmrc);
  });

  it("has the targets api, worker, web, updates and tools, none of them as root", () => {
    const targets = [...dockerfile.matchAll(/^FROM \S+ AS (\S+)$/gm)].map((m) => m[1]);
    expect(targets).toEqual(expect.arrayContaining(["api", "worker", "web", "updates", "tools"]));
    for (const target of ["api", "worker", "web", "updates", "tools"]) {
      const stage = dockerfile.split(new RegExp(`^FROM runtime AS ${target}$`, "m"))[1] ?? "";
      const body = stage.split(/^FROM /m)[0] ?? "";
      expect(body, target).toMatch(/^USER node$/m);
    }
  });
});

describe("compose.prod.yml", () => {
  const compose = read(join(dockerDir, "compose.prod.yml"));

  it("uses the images", () => {
    for (const target of ["api", "worker", "web", "updates", "tools"]) {
      expect(compose).toContain(`-${target}:\${LAGANDA_VERSION`);
    }
  });

  it("runs Valkey, ClamAV and Grafana as built from services-image, the versions of development", () => {
    const targets = new Map(
      [
        ...read(join(dockerDir, "services-image/Dockerfile")).matchAll(
          /^FROM ((\S+?):([0-9.]+)\S*@sha256:[0-9a-f]{64}) AS (\S+)$/gm,
        ),
      ].map((m) => [m[4]!, { image: m[1]!, version: m[3]! }]),
    );
    expect([...targets.keys()].sort()).toEqual(["clamav", "grafana", "valkey"]);
    for (const [target, { version }] of targets) {
      expect(compose).toContain(`image: laganda/${target}:${version}\n`);
    }
    const development = read(join(dockerDir, "compose.yml"));
    for (const target of ["valkey", "clamav"]) {
      expect(development).toContain(`image: ${targets.get(target)!.image}\n`);
    }
  });

  it("keeps PostgreSQL's settings: a command of its own would replace them all", () => {
    const services = compose.split(/^ {2}(?=[a-z-]+:$)/m);
    expect(services.find((s) => s.startsWith("postgres:"))).not.toMatch(/^ {4}command:/m);
    const development = read(join(dockerDir, "compose.yml"));
    expect(development).toContain("- autovacuum_vacuum_scale_factor=0.05\n");
    expect(development).toContain("- shared_buffers=${POSTGRES_SHARED_BUFFERS:-512MB}\n");
  });

  it("publishes no ports but Caddy's (others on 127.0.0.1 only)", () => {
    const services = compose.split(/^ {2}(?=[a-z-]+:$)/m);
    const published = (s: string) =>
      (/^ {4}ports:\n((?: {6}- .*\n)+)/m.exec(s)?.[1] ?? "")
        .split("\n")
        .filter((line) => line.trim() && !line.includes("- 127.0.0.1:"));
    const withPorts = services.filter((s) => published(s).length > 0).map((s) => s.split(":")[0]);
    expect(withPorts).toEqual(["caddy"]);
  });

  it("documents its variables in .env.example", () => {
    const documented = parseEnv(read(envExampleFile));
    const commented = new Set(
      [...read(envExampleFile).matchAll(/^# ?([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1]),
    );
    const used = new Set([...compose.matchAll(/\$\{([A-Z][A-Z0-9_]*)/g)].map((m) => m[1]!));
    const missing = [...used].filter((key) => !documented.has(key) && !commented.has(key));
    expect(missing).toEqual([]);
  });
});
