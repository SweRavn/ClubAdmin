// SPDX-License-Identifier: AGPL-3.0-only
import { type Database, sql } from "@laganda/db";

import type { CheckHeaders, ServedRelease } from "./protocol.ts";

export type FindRelease = (check: CheckHeaders) => Promise<ServedRelease | null>;

/** The newest update served for the app's native code: one row through releases_served_idx. */
export function releaseFinder(db: Database): FindRelease {
  return (check) =>
    db.withSystem("app-updates:check", {}, async (tx) => {
      const { rows } = await tx.execute<Record<keyof ServedRelease, string>>(sql`
        SELECT id, kind, body, signature FROM updates.releases
        WHERE status = 'active' AND channel = ${check["expo-channel-name"]}
          AND platform = ${check["expo-platform"]}
          AND runtime_version = ${check["expo-runtime-version"]}
        ORDER BY published_at DESC LIMIT 1`);
      return (rows[0] as ServedRelease | undefined) ?? null;
    });
}
