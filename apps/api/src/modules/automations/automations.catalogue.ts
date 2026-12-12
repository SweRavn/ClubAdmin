// SPDX-License-Identifier: AGPL-3.0-only
// The official applets (P3.18, ADR 0066) live in the repository's
// applets/<name>/applet.json, reviewed in pull requests like code, and are
// loaded into the catalogue when the API starts, so self-hosted
// installations get them too. A version once written is never changed: a
// changed manifest needs a higher version, which is added beside the old
// ones (installations update when their club chooses).

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { type Database, sql } from "@clubadmin/db";
import { type AppletManifest, AppletManifestSchema } from "@clubadmin/shared";

import { manifestProblem } from "./automations.manifest.ts";
import * as repo from "./automations.repository.ts";
import { OFFICIAL_KEY_PREFIX } from "./automations.service.ts";

/** applets/ of the repository this file belongs to (source or dist); null when absent. */
export function appletsDir(): string | null {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    const candidate = join(dir, "applets");
    if (existsSync(join(candidate, "welcome-club", "applet.json"))) return candidate;
    const parent = resolve(dir, "..");
    if (parent === dir) return null;
    dir = parent;
  }
}

/** The official manifests, each checked; a broken one fails loudly (it is code). */
export function readOfficialApplets(dir: string): AppletManifest[] {
  const out: AppletManifest[] = [];
  for (const name of readdirSync(dir).sort()) {
    const file = join(dir, name, "applet.json");
    if (!existsSync(file)) continue;
    const parsed = AppletManifestSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
      throw new Error(`applets/${name}/applet.json is invalid:\n  ${issues.join("\n  ")}`);
    }
    const problem = manifestProblem(parsed.data);
    if (problem) throw new Error(`applets/${name}/applet.json: ${problem}`);
    if (parsed.data.key !== `${OFFICIAL_KEY_PREFIX}${name}`)
      throw new Error(`applets/${name}/applet.json: the key must be ${OFFICIAL_KEY_PREFIX}${name}`);
    out.push(parsed.data);
  }
  return out;
}

const checksum = (manifest: AppletManifest) =>
  createHash("sha256").update(JSON.stringify(manifest), "utf8").digest("hex");

/**
 * Adds the official applets and their new versions (the system's
 * transaction; one instance at a time). Returns the versions added.
 */
export async function loadOfficialApplets(
  db: Database,
  manifests: readonly AppletManifest[],
): Promise<number> {
  return db.withSystem("automations:catalogue", {}, async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('automations:catalogue'))`);
    let added = 0;
    for (const manifest of manifests) {
      const existing = await repo.findAppletByKey(tx, manifest.key);
      if (!existing) {
        const appletId = await repo.insertApplet(tx, {
          key: manifest.key,
          publisherClubId: null,
          status: "approved",
          triggerKey: manifest.trigger.key,
          by: null,
        });
        await repo.insertVersion(tx, {
          appletId,
          version: manifest.version,
          manifest,
          checksum: checksum(manifest),
          by: null,
        });
        added++;
        continue;
      }
      const known = (await repo.versions(tx, existing.id)).find(
        (v) => v.version === manifest.version,
      );
      if (known) {
        if (known.checksum !== checksum(manifest)) {
          throw new Error(`${manifest.key} ${manifest.version} changed: give it a new version`);
        }
        continue;
      }
      await repo.insertVersion(tx, {
        appletId: existing.id,
        version: manifest.version,
        manifest,
        checksum: checksum(manifest),
        by: null,
      });
      await repo.updateApplet(tx, existing.id, { triggerKey: manifest.trigger.key });
      added++;
    }
    return added;
  });
}
